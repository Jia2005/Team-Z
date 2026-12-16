import test from 'node:test';
import assert from 'node:assert/strict';
import * as journey from '../src/session.mjs';
import { HttpError } from '../src/errors.mjs';
import { CONSENT_TEXTS, NOTICE_VERSION } from '../src/consent.mjs';
import { CONSENT_BODY, demoVision, DEMO_OPTIONS, rateTable, sessionAtReconciliation } from './fixtures.mjs';

const consent = (session, overrides = {}) => journey.recordConsent(session, { ...CONSENT_BODY, ...overrides });

/** Review every line the way the UI does, then confirm. */
const affirmAll = session => journey.affirmLines(session, { ids: session.register.items.map(item => item.id), mode: 'bulk' });

const throwsHttp = (fn, status, pattern) => {
  assert.throws(fn, err => err instanceof HttpError && err.statusCode === status && pattern.test(err.message));
};

const approve = (session, written = []) => {
  journey.approveClaim(session, { by: 'Claims officer', note: 'Checked.' }, { writePack: (_, pack) => written.push(pack) });
  return written;
};

test('a new session is empty and already has its first audit entry', () => {
  const session = journey.newSession({ language: 'mr' });
  assert.equal(session.language, 'mr');
  assert.equal(session.consent, null);
  assert.equal(session.register, null);
  assert.equal(session.audit.length, 1);
  assert.equal(session.audit[0].action, 'session.created');
  assert.match(session.id, /^sess_[0-9a-f]{12}$/);
});

test('an unknown language is refused', () => {
  throwsHttp(() => journey.newSession({ language: 'fr' }), 400, /Language must be one of en, hi, mr/);
});

test('nothing can be captured before consent', async () => {
  const session = journey.newSession({});
  await assert.rejects(() => journey.captureWalkthrough(session, {}, { vision: demoVision }), err => err.statusCode === 409);
});

test('consent needs an explicit true, not a truthy value', () => {
  const session = journey.newSession({});
  throwsHttp(() => consent(session, { accepted: 'yes' }), 400, /Consent must be accepted/);
  throwsHttp(() => consent(session, { name: '   ' }), 400, /Name is required/);
  throwsHttp(() => consent(session, { name: 'x'.repeat(81) }), 400, /80 characters or fewer/);
});

test('consent is refused when the screen is showing a different notice version', () => {
  const session = journey.newSession({});
  throwsHttp(() => consent(session, { noticeVersion: 'notice-2025.01-v0' }), 400, /but this build serves/);
  throwsHttp(() => consent(session, { noticeVersion: undefined }), 400, /Reload the page/);
  assert.equal(session.consent, null);
});

test('the consent record carries the notice version, the statement version and both hashes', () => {
  const session = journey.newSession({});
  consent(session, { language: 'hi' });
  const record = session.consent;
  assert.equal(record.noticeVersion, NOTICE_VERSION);
  assert.equal(record.consentVersion, 'consent-2026.12-v1');
  assert.match(record.noticeHash, /^[0-9a-f]{64}$/);
  assert.match(record.textHash, /^[0-9a-f]{64}$/);
  assert.equal(record.language, 'hi');
  assert.equal(record.notice.points.length, 6);
  assert.match(record.method, /affirmative action/);
  const entry = session.audit.at(-1);
  assert.equal(entry.detail.noticeVersion, NOTICE_VERSION);
  assert.equal(entry.detail.noticeHash, record.noticeHash);
});

test('consent records the exact words of the language it was given', () => {
  const session = journey.newSession({});
  consent(session, { language: 'mr' });
  assert.equal(session.consent.text, CONSENT_TEXTS.mr.body);
  assert.equal(session.consent.notice.title, 'दुकानाचे फोटो घेण्यापूर्वी');
  assert.equal(session.consent.language, 'mr');
  assert.equal(session.language, 'mr');
  assert.equal(session.audit.at(-1).action, 'consent.recorded');
});

test('a walkthrough builds the register and names the provider in the audit trail', async () => {
  const session = journey.newSession({});
  consent(session);
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });

  assert.equal(session.register.items.length, 23);
  assert.equal(session.register.lockedAt, null);
  const entry = session.audit.at(-1);
  assert.equal(entry.action, 'register.extracted');
  assert.equal(entry.actor, 'vision(mock)');
  assert.equal(entry.detail.registerHash, session.register.hash);
});

test('the register cannot be edited before it exists', () => {
  const session = journey.newSession({});
  throwsHttp(() => journey.editRegister(session, { items: [] }), 409, /No asset register yet/);
});

test('cover cannot be priced before the register is confirmed', async () => {
  const session = journey.newSession({});
  consent(session);
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });
  throwsHttp(() => journey.priceCover(session, DEMO_OPTIONS, { rateTable }), 409, /Confirm the register/);
});

test('a claim cannot be read before the cover is priced', async () => {
  const session = journey.newSession({});
  consent(session);
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });
  affirmAll(session);
  journey.confirmRegister(session);
  await assert.rejects(() => journey.captureClaim(session, {}, { vision: demoVision }), err => err.statusCode === 409);
});

test('nothing can be reconciled before the damage has been read', () => {
  const session = journey.newSession({});
  consent(session);
  journey.confirmRegister(Object.assign(session, { register: { items: [], shop: {}, lockedAt: 'x' } }));
  session.quote = { sections: [] };
  throwsHttp(() => journey.reconcileClaim(session, { rateTable }), 409, /No claim evidence yet/);
});

test('nothing can be approved before it has been reconciled', () => {
  const session = journey.newSession({});
  throwsHttp(() => journey.approveClaim(session, { by: 'Officer' }, { writePack: () => {} }), 409, /reconcile the claim first/);
});

test('a non-numeric quantity is refused instead of being written as zero', async () => {
  const session = journey.newSession({});
  consent(session);
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });
  const item = session.register.items[0];
  const insurableBefore = session.register.insurableValuePaise;

  throwsHttp(
    () => journey.editRegister(session, { items: [{ id: item.id, quantity: 'abc' }] }),
    400,
    /Quantity for "Rice \(Indrayani\)" must be a number/
  );
  assert.equal(session.register.insurableValuePaise, insurableBefore);
  assert.equal(session.register.items[0].quantity, item.quantity);
});

test('an edit names every field it will not accept', async () => {
  const session = journey.newSession({});
  consent(session);
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });
  const id = session.register.items[0].id;

  throwsHttp(() => journey.editRegister(session, { items: [{ id, unitValuePaise: 4500 }] }), 400, /accept only id, quantity and unitValueInr/);
  throwsHttp(() => journey.editRegister(session, { items: [{ id: 'item_nope', quantity: 5 }] }), 400, /No register line with id "item_nope"/);
  throwsHttp(() => journey.editRegister(session, { items: [{ id }] }), 400, /nothing to change/);
  throwsHttp(() => journey.editRegister(session, { items: 'all of them' }), 400, /must be an array/);
  throwsHttp(() => journey.editRegister(session, { items: [{ id, quantity: -1 }] }), 400, /between 0 and 1000000/);
});

test('a valid correction moves the hash and is logged against the owner', async () => {
  const session = journey.newSession({});
  consent(session);
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });
  const before = session.register.hash;
  const item = session.register.items[0];

  journey.editRegister(session, { items: [{ id: item.id, quantity: 190, unitValueInr: 46.5 }] });

  assert.notEqual(session.register.hash, before);
  assert.equal(session.register.items[0].quantity, 190);
  assert.equal(session.register.items[0].unitValuePaise, 4650);
  assert.equal(session.register.items[0].valuePaise, 883_500);
  assert.equal(session.register.items[0].editedByOwner, true);
  assert.equal(session.audit.at(-1).action, 'register.corrected');
  assert.equal(session.audit.at(-1).actor, 'owner');
});

test('an edit that changes nothing writes nothing to the audit trail', async () => {
  const session = journey.newSession({});
  consent(session);
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });
  const item = session.register.items[0];
  const entries = session.audit.length;

  journey.editRegister(session, { items: [{ id: item.id, quantity: item.quantity, unitValueInr: item.unitValuePaise / 100 }] });
  assert.equal(session.audit.length, entries);
});

test('confirming the register records which lines the owner changed, and how sure the model was', async () => {
  const session = journey.newSession({});
  consent(session);
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });
  const item = session.register.items[0];
  journey.editRegister(session, { items: [{ id: item.id, quantity: 190 }] });
  affirmAll(session);
  journey.confirmRegister(session);

  const confirmation = session.register.confirmation;
  assert.equal(confirmation.by, 'Sunita Pawar');
  assert.equal(confirmation.lines.total, 23);
  assert.equal(confirmation.lines.edited, 1);
  assert.equal(confirmation.lines.bulkAffirmed, 22); // the edit affirmed one, the bulk call the rest
  assert.equal(confirmation.lines.untouched, 0);
  assert.deepEqual(confirmation.ownerChanged.map(entry => entry.id), [item.id]);
  assert.match(confirmation.lineDigest, /^[0-9a-f]{64}$/);

  const entry = session.audit.at(-1);
  assert.equal(entry.action, 'register.confirmed');
  assert.equal(entry.detail.confirmedBy, 'Sunita Pawar');
  assert.equal(entry.detail.noticeVersion, NOTICE_VERSION);
  assert.deepEqual(entry.detail.ownerChangedIds, [item.id]);
  assert.equal(entry.detail.lineDigest, confirmation.lineDigest);
});

test('a confirmed register is frozen', async () => {
  const session = journey.newSession({});
  consent(session);
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });
  affirmAll(session);
  journey.confirmRegister(session);
  const id = session.register.items[0].id;

  assert.ok(session.register.lockedAt);
  throwsHttp(() => journey.editRegister(session, { items: [{ id, quantity: 1 }] }), 409, /confirmed and frozen/);
});

test('confirming twice is harmless and logs once', async () => {
  const session = journey.newSession({});
  consent(session);
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });
  affirmAll(session);
  journey.confirmRegister(session);
  const entries = session.audit.length;
  journey.confirmRegister(session);
  assert.equal(session.audit.length, entries);
});

test('pricing the same cover twice records one quote', async () => {
  const session = journey.newSession({});
  consent(session);
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });
  affirmAll(session);
  journey.confirmRegister(session);
  journey.priceCover(session, DEMO_OPTIONS, { rateTable });
  const entries = session.audit.length;
  journey.priceCover(session, DEMO_OPTIONS, { rateTable });
  assert.equal(session.audit.length, entries);
  assert.equal(session.quote.grossPremiumPaise, 123_330);
});

test('re-pricing the cover clears a reconciliation computed against the old one', async () => {
  const session = await sessionAtReconciliation(journey);
  assert.ok(session.claim.reconciliation);

  journey.priceCover(session, { ...DEMO_OPTIONS, sumInsuredPct: 80 }, { rateTable });

  assert.equal(session.claim.reconciliation, null);
  assert.ok(session.claim.reconciliationCleared);
  assert.ok(session.audit.some(entry => entry.action === 'claim.reconciliation.cleared'));
  assert.equal(session.quote.options.sumInsuredPct, 80);
});

test('re-reading a walkthrough replaces the register and voids the quote and the claim', async () => {
  const session = await sessionAtReconciliation(journey);
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });

  assert.equal(session.register.lockedAt, null);
  assert.equal(session.quote, null);
  assert.equal(session.claim, null);
  assert.ok(session.audit.some(entry => entry.action === 'register.replaced'));
});

test('approval needs a named officer and a pack it can write', async () => {
  const session = await sessionAtReconciliation(journey);
  throwsHttp(() => journey.approveClaim(session, { by: '  ' }, { writePack: () => {} }), 400, /Approving officer is required/);

  const written = [];
  journey.approveClaim(session, { by: 'Claims officer' }, { writePack: (_, pack) => written.push(pack) });
  assert.equal(written.length, 1);
  assert.match(written[0], /Net payable: ₹53,606\.60/);
});

test('an approval that cannot write its pack is not recorded', async () => {
  const session = await sessionAtReconciliation(journey);
  assert.throws(() => journey.approveClaim(session, { by: 'Officer' }, { writePack: () => { throw new Error('disk full'); } }));
  assert.equal(session.approval, null);
});

test('the approval stores the number it approved and the settlement it belongs to', async () => {
  const session = await sessionAtReconciliation(journey);
  approve(session);
  assert.equal(session.approval.netPayablePaise, 5_360_660);
  assert.equal(session.approval.settlementDigest, session.claim.reconciliation.digest);
  assert.equal(session.approval.quoteFingerprint, session.quote.fingerprint);
  assert.equal(session.audit.at(-1).action, 'claim.approved');
});

test('a claim can only be approved once', async () => {
  const session = await sessionAtReconciliation(journey);
  approve(session);
  throwsHttp(() => approve(session), 409, /already approved/);
});

test('nothing behind an approved claim can change afterwards', async () => {
  const session = await sessionAtReconciliation(journey);
  approve(session);

  await assert.rejects(() => journey.captureClaim(session, {}, { vision: demoVision }), err => err.statusCode === 409);
  assert.throws(() => journey.reconcileClaim(session, { rateTable }), err => err.statusCode === 409);
  assert.throws(() => journey.priceCover(session, { ...DEMO_OPTIONS, sumInsuredPct: 80 }, { rateTable }), err => err.statusCode === 409);
  await assert.rejects(() => journey.captureWalkthrough(session, {}, { vision: demoVision }), err => err.statusCode === 409);
});

test('the pack refuses to look approved when the settlement has moved', async () => {
  const session = await sessionAtReconciliation(journey);
  approve(session);
  session.claim.reconciliation.summary.netPayablePaise = 9_999_999;
  throwsHttp(() => journey.claimPack(session), 409, /changed after it was approved/);
});

test('the pack cannot be built before the claim is reconciled', async () => {
  const session = journey.newSession({});
  throwsHttp(() => journey.claimPack(session), 409, /reconcile the claim first/);
});

test('a full journey leaves a valid audit chain of eight entries', async () => {
  const session = await sessionAtReconciliation(journey);
  approve(session);
  const trail = journey.auditTrail(session);
  assert.equal(trail.verification.valid, true);
  assert.equal(trail.entries.length, 9);
  assert.deepEqual(
    trail.entries.map(entry => entry.action),
    [
      'session.created',
      'consent.recorded',
      'register.extracted',
      'register.lines.affirmed',
      'register.confirmed',
      'quote.priced',
      'claim.extracted',
      'claim.reconciled',
      'claim.approved',
    ]
  );
});

test('a name with a newline cannot forge a section in the claim pack', async () => {
  const session = journey.newSession({});
  journey.recordConsent(session, { ...CONSENT_BODY, name: 'Bad\n## Injected heading' });
  assert.equal(session.consent.name, 'Bad ## Injected heading');
  assert.equal(/^## Injected/m.test(session.consent.name), false);
});

test('a pipe or a newline in a claim label cannot break the pack table', async () => {
  const session = await sessionAtReconciliation(journey);
  session.claim.lines = [
    { label: 'Rice | injected\nnewline', category: 'stock', quantity: 1, unit: 'kg', confidence: 0.9, salvagePct: 0 },
  ];
  journey.reconcileClaim(session, { rateTable });
  const pack = journey.claimPack(session);
  const row = pack.split('\n').find(line => line.includes('injected'));
  assert.match(row, /Rice \\\| injected newline/);
  // Count only the unescaped separators: ten columns means eleven of them.
  assert.equal(row.replace(/\\\|/g, '').split('|').length, 12);
});

test('a claim with no lines settles to zero and can still be packed', async () => {
  const session = await sessionAtReconciliation(journey);
  session.claim.lines = [];
  journey.reconcileClaim(session, { rateTable });
  assert.equal(session.claim.reconciliation.summary.netPayablePaise, 0);
  assert.match(journey.claimPack(session), /Net payable: ₹0\.00/);
});


test('the register cannot be confirmed while any line is untouched', async () => {
  const session = journey.newSession({});
  consent(session);
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });
  throwsHttp(() => journey.confirmRegister(session), 409, /23 of 23 lines have not been reviewed/);
  assert.equal(session.register.lockedAt, null);

  journey.affirmLines(session, { ids: [session.register.items[0].id], mode: 'line' });
  throwsHttp(() => journey.confirmRegister(session), 409, /22 of 23 lines have not been reviewed/);
});

test('an edited line counts as reviewed, because changing it is affirming it', async () => {
  const session = journey.newSession({});
  consent(session);
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });
  journey.editRegister(session, { items: [{ id: session.register.items[0].id, quantity: 200 }] });
  const item = session.register.items[0];
  assert.equal(item.affirmedBy, 'edit');
  assert.ok(item.affirmedAt);
});

test('ticked and bulk-affirmed lines are counted separately in the record', async () => {
  const session = journey.newSession({});
  consent(session);
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });
  const [first, second] = session.register.items;
  journey.affirmLines(session, { ids: [first.id, second.id], mode: 'line' });
  journey.affirmLines(session, { ids: session.register.items.slice(2).map(item => item.id), mode: 'bulk' });
  journey.confirmRegister(session);

  assert.deepEqual(session.register.confirmation.lines, { total: 23, edited: 0, ticked: 2, bulkAffirmed: 21, untouched: 0 });
  assert.ok(session.audit.some(entry => entry.action === 'register.lines.affirmed' && entry.detail.mode === 'line'));
});

test('affirming rejects an unknown id and changes nothing', async () => {
  const session = journey.newSession({});
  consent(session);
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });
  const id = session.register.items[0].id;
  throwsHttp(() => journey.affirmLines(session, { ids: [id, 'item_nope'], mode: 'line' }), 400, /No register line with id "item_nope"/);
  assert.equal(session.register.items[0].affirmedAt, null);
  throwsHttp(() => journey.affirmLines(session, { ids: [] }), 400, /non-empty array/);
  throwsHttp(() => journey.affirmLines(session, { ids: [id], mode: 'vibes' }), 400, /must be "line" or "bulk"/);
});

test('withdrawal needs an explicit confirmation and returns a receipt naming what it keeps', async () => {
  const session = await sessionAtReconciliation(journey);
  throwsHttp(() => journey.withdrawConsent(session, {}), 400, /deletes the record/);

  const receipt = journey.withdrawConsent(session, { confirm: true });
  assert.equal(receipt.sessionId, session.id);
  assert.equal(receipt.kept, null);
  assert.match(receipt.chainHead, /^[0-9a-f]{64}$/);
  assert.equal(receipt.chainEntries, session.audit.length);
  assert.match(receipt.keptReason, /No claim was approved/);
});

test('after an approval, withdrawal keeps the claim pack and says why', async () => {
  const session = await sessionAtReconciliation(journey);
  approve(session);
  const receipt = journey.withdrawConsent(session, { confirm: true });
  assert.equal(receipt.kept, `claim-pack-${session.id}.md`);
  assert.match(receipt.keptReason, /insurer record/);
});

test('withdrawal needs a consent record to withdraw', () => {
  const session = journey.newSession({});
  throwsHttp(() => journey.withdrawConsent(session, { confirm: true }), 409, /Consent must be recorded/);
});
