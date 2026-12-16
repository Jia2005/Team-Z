import { canonical, newId, sha256 } from './util.mjs';
import { appendAudit, verifyAudit } from './audit.mjs';
import { buildRegister } from './register.mjs';
import { rate } from './pricing.mjs';
import { reconcile } from './claim.mjs';
import { buildPack } from './pack.mjs';
import { CONSENT_TEXTS, CONSENT_VERSION, NOTICES, NOTICE_VERSION } from './consent.mjs';
import { badRequest, conflict, notFound } from './errors.mjs';

/**
 * The journey: one shop, six steps, in order.
 *
 * Every rule about what may happen when lives in this file, not in the HTTP routes,
 * so it can be read and tested without a server. The rules are:
 *
 *   consent  ->  walkthrough  ->  register  ->  lock  ->  quote  ->  claim  ->  reconcile  ->  approve
 *
 * and each step refuses to run until the one before it has happened. Two of them
 * also refuse to run *after* something: nothing may change the register or the
 * settlement once a claim has been approved against it.
 *
 * Functions here mutate the session they are given and return it. Persistence and
 * HTTP are the caller's business.
 */

export const LANGUAGES = ['en', 'hi', 'mr'];
const MAX_NAME = 80;
const MAX_NOTE = 400;
const MAX_QUANTITY = 1_000_000;
const MAX_UNIT_VALUE_INR = 10_000_000; // ₹1 crore for one unit

/* ---------- guards ---------- */

const requireConsent = session => {
  if (!session.consent) throw conflict('Consent must be recorded before anything is captured.');
};
const requireRegister = session => {
  if (!session.register) throw conflict('No asset register yet. Run the walkthrough first.');
};
const requireLocked = session => {
  requireRegister(session);
  if (!session.register.lockedAt) throw conflict('Confirm the register before pricing cover.');
};
const requireQuote = session => {
  if (!session.quote) throw conflict('No quote yet. Price the cover first.');
};
const requireNotApproved = session => {
  if (session.approval) {
    throw conflict('This claim is already approved. Start a new session to change anything behind it.');
  }
};

/* ---------- input readers ---------- */

function readText(value, { field, max, required = true }) {
  if (value == null || value === '') {
    if (required) throw badRequest(`${field} is required.`);
    return '';
  }
  if (typeof value !== 'string') throw badRequest(`${field} must be text. Got ${JSON.stringify(value)}.`);
  // One line, no runs of space: this text ends up in a markdown pack, where a newline
  // would start a new section and a heading could be forged.
  const text = value.replace(/\s+/g, ' ').trim();
  if (required && !text) throw badRequest(`${field} is required.`);
  if (text.length > max) throw badRequest(`${field} must be ${max} characters or fewer.`);
  return text;
}

function readLanguage(value, fallback) {
  if (value == null || value === '') return fallback;
  if (!LANGUAGES.includes(value)) throw badRequest(`Language must be one of ${LANGUAGES.join(', ')}. Got ${JSON.stringify(value)}.`);
  return value;
}

function readNumber(value, { field, min, max, integer = false }) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw badRequest(`${field} must be a number. Got ${JSON.stringify(value)}.`);
  if (n < min || n > max) throw badRequest(`${field} must be between ${min} and ${max}. Got ${n}.`);
  return integer ? Math.round(n) : n;
}

/* ---------- the journey ---------- */

export function newSession({ language } = {}) {
  const session = {
    id: newId('sess'),
    createdAt: new Date().toISOString(),
    language: readLanguage(language, 'en'),
    consent: null,
    walkthrough: null,
    register: null,
    quote: null,
    claim: null,
    approval: null,
    audit: [],
  };
  appendAudit(session, { actor: 'system', action: 'session.created', detail: { language: session.language } });
  return session;
}

/**
 * Record the merchant's consent.
 *
 * Three things make this a record rather than a checkbox: the request must name the
 * notice version the screen actually showed, consent must be an explicit `true`, and
 * the row that is written carries the notice version, the statement version, a hash
 * of both, the language and the time. A stale screen cannot consent to new wording.
 */
export function recordConsent(session, body = {}) {
  if (body.noticeVersion !== NOTICE_VERSION) {
    throw badRequest(
      `The notice on screen is version ${JSON.stringify(body.noticeVersion)}, but this build serves ${NOTICE_VERSION}. Reload the page and read the current notice.`
    );
  }
  if (body.accepted !== true) throw badRequest('Consent must be accepted to continue. Send {"accepted": true} after the merchant ticks the box.');

  const name = readText(body.name, { field: 'Name', max: MAX_NAME });
  const language = readLanguage(body.language, session.language);

  session.language = language;
  session.consent = {
    name,
    language,
    at: new Date().toISOString(),
    noticeVersion: NOTICE_VERSION,
    noticeHash: sha256(canonical(NOTICES[language])),
    notice: NOTICES[language],
    consentVersion: CONSENT_VERSION,
    textHash: sha256(CONSENT_TEXTS[language].body),
    text: CONSENT_TEXTS[language].body,
    method: 'explicit affirmative action: an unticked box, ticked by the merchant, then recorded',
  };

  appendAudit(session, {
    actor: 'owner',
    action: 'consent.recorded',
    detail: {
      name,
      language,
      noticeVersion: NOTICE_VERSION,
      noticeHash: session.consent.noticeHash,
      consentVersion: CONSENT_VERSION,
      textHash: session.consent.textHash,
    },
  });
  return session;
}

export async function captureWalkthrough(session, body = {}, { vision }) {
  requireConsent(session);
  requireNotApproved(session);

  const evidence = await vision.extractAssets({ images: body.images, language: session.language });
  const replacing = Boolean(session.register);

  session.walkthrough = {
    at: new Date().toISOString(),
    provider: evidence.provider,
    model: evidence.model,
    live: evidence.live,
    photos: evidence.photos,
    warnings: evidence.warnings,
    shop: evidence.shop,
  };
  session.register = buildRegister(evidence.shop, evidence.items);

  if (replacing) {
    // A new register is a new contract. Anything priced or claimed against the old
    // one is void, so it is cleared here rather than left to be misread later.
    session.quote = null;
    session.claim = null;
    appendAudit(session, {
      actor: 'system',
      action: 'register.replaced',
      detail: { reason: 'A new walkthrough replaced the register.', quoteCleared: true, claimCleared: true },
    });
  }

  appendAudit(session, {
    actor: evidence.live ? 'vision' : 'vision(mock)',
    action: 'register.extracted',
    detail: {
      provider: evidence.provider,
      model: evidence.model,
      photos: evidence.photos.length,
      items: session.register.items.length,
      insurableValuePaise: session.register.insurableValuePaise,
      registerHash: session.register.hash,
    },
  });
  return session;
}

const EDITABLE_FIELDS = new Set(['id', 'quantity', 'unitValueInr']);

export function editRegister(session, body = {}) {
  requireRegister(session);
  requireNotApproved(session);
  if (session.register.lockedAt) throw conflict('The register is confirmed and frozen. Start a new session to redo it.');
  if (!Array.isArray(body.items)) throw badRequest('"items" must be an array of { id, quantity, unitValueInr } objects.');

  // Validate the whole batch before touching anything, so a bad line cannot leave
  // the register half-edited.
  const changes = [];
  for (const edit of body.items) {
    if (!edit || typeof edit !== 'object') throw badRequest('Every item edit must be an object with an "id".');
    const unknown = Object.keys(edit).filter(key => !EDITABLE_FIELDS.has(key));
    if (unknown.length) {
      throw badRequest(`Item edits accept only id, quantity and unitValueInr. Got ${unknown.map(key => `"${key}"`).join(', ')}.`);
    }
    const item = session.register.items.find(candidate => candidate.id === edit.id);
    if (!item) throw badRequest(`No register line with id ${JSON.stringify(edit.id)}.`);
    if (edit.quantity == null && edit.unitValueInr == null) {
      throw badRequest(`Item "${item.label}" was sent with nothing to change. Send quantity, unitValueInr, or both.`);
    }
    if (edit.quantity != null) {
      readNumber(edit.quantity, { field: `Quantity for "${item.label}"`, min: 0, max: MAX_QUANTITY, integer: true });
    }
    if (edit.unitValueInr != null) {
      readNumber(edit.unitValueInr, { field: `Replacement value for "${item.label}"`, min: 0, max: MAX_UNIT_VALUE_INR });
    }
    changes.push({ item, edit });
  }

  const applied = [];
  for (const { item, edit } of changes) {
    const before = { quantity: item.quantity, unitValuePaise: item.unitValuePaise };
    const quantity = edit.quantity == null ? item.quantity : Math.round(Number(edit.quantity));
    const unitValuePaise = edit.unitValueInr == null ? item.unitValuePaise : Math.round(Number(edit.unitValueInr) * 100);
    if (quantity === before.quantity && unitValuePaise === before.unitValuePaise) continue;

    item.quantity = quantity;
    item.unitValuePaise = unitValuePaise;
    item.valuePaise = quantity * unitValuePaise;
    item.source = 'owner';
    item.editedByOwner = true;
    // Changing a line is itself an affirmation of that line's final value.
    item.affirmedAt = new Date().toISOString();
    item.affirmedBy = 'edit';
    applied.push({ label: item.label, before, after: { quantity, unitValuePaise } });
  }

  if (!applied.length) return session;

  const rebuilt = buildRegister(session.register.shop, session.register.items);
  rebuilt.lockedAt = null;
  session.register = rebuilt;
  appendAudit(session, {
    actor: 'owner',
    action: 'register.corrected',
    detail: { changes: applied, registerHash: session.register.hash },
  });
  return session;
}

/**
 * Freeze the register as the merchant's own statement.
 *
 * The record has to answer a question a bare hash cannot: which lines did the merchant
 * change, which did he accept as the model proposed them, and how sure was the model of
 * each one. So the confirmation stores that per-line provenance and a digest over it,
 * inside the hash-chained trail.
 */
/**
 * Affirm register lines the merchant has reviewed.
 *
 * `mode` records how: `line` for a line he ticked himself, `bulk` for one he affirmed
 * with the rest in a single action. The distinction is kept because "reviewed line by
 * line" should be a fact a reader can check, not a phrase on a slide.
 */
export function affirmLines(session, body = {}) {
  requireRegister(session);
  requireNotApproved(session);
  if (session.register.lockedAt) throw conflict('The register is confirmed and frozen.');
  if (!Array.isArray(body.ids) || body.ids.length === 0) throw badRequest('"ids" must be a non-empty array of register line ids.');
  if (body.mode != null && !['line', 'bulk'].includes(body.mode)) throw badRequest('"mode" must be "line" or "bulk".');

  const unknown = body.ids.filter(id => !session.register.items.some(item => item.id === id));
  if (unknown.length) {
    throw badRequest(`No register line with id ${unknown.slice(0, 5).map(id => JSON.stringify(id)).join(', ')}.`);
  }

  const mode = body.mode === 'bulk' ? 'bulk' : 'line';
  const at = new Date().toISOString();
  const newlyAffirmed = [];
  for (const id of body.ids) {
    const item = session.register.items.find(candidate => candidate.id === id);
    if (item.affirmedAt) continue; // already affirmed; the first record stands
    item.affirmedAt = at;
    item.affirmedBy = mode;
    newlyAffirmed.push(id);
  }

  if (newlyAffirmed.length) {
    appendAudit(session, {
      actor: 'owner',
      action: 'register.lines.affirmed',
      detail: { mode, count: newlyAffirmed.length, ids: newlyAffirmed },
    });
  }
  return session;
}

export function confirmRegister(session) {
  requireRegister(session);
  requireNotApproved(session);
  if (session.register.lockedAt) return session; // already confirmed; confirming again changes nothing
  requireConsent(session);

  const items = session.register.items;
  const untouched = items.filter(item => !item.affirmedAt);
  if (untouched.length) {
    throw conflict(
      `${untouched.length} of ${items.length} lines have not been reviewed. Tick each line, or affirm the rest, before confirming the register.`
    );
  }

  const ownerChanged = items
    .filter(item => item.editedByOwner)
    .map(item => ({ id: item.id, label: item.label, quantity: item.quantity, unitValuePaise: item.unitValuePaise }));

  session.register.lockedAt = new Date().toISOString();
  session.register.confirmation = {
    at: session.register.lockedAt,
    by: session.consent.name,
    language: session.consent.language,
    noticeVersion: session.consent.noticeVersion,
    consentVersion: session.consent.consentVersion,
    registerHash: session.register.hash,
    lines: {
      total: items.length,
      edited: ownerChanged.length,
      ticked: items.filter(item => item.affirmedBy === 'line').length,
      bulkAffirmed: items.filter(item => item.affirmedBy === 'bulk').length,
      untouched: 0,
    },
    ownerChanged,
    lineDigest: sha256(
      canonical(
        items.map(item => ({
          id: item.id,
          label: item.label,
          category: item.category,
          quantity: item.quantity,
          unit: item.unit,
          unitValuePaise: item.unitValuePaise,
          ageMonths: item.ageMonths,
          confidence: item.confidence,
          source: item.source,
          editedByOwner: item.editedByOwner,
        }))
      )
    ),
  };

  appendAudit(session, {
    actor: 'owner',
    action: 'register.confirmed',
    detail: {
      registerHash: session.register.hash,
      insurableValuePaise: session.register.insurableValuePaise,
      confirmedBy: session.consent.name,
      language: session.consent.language,
      noticeVersion: session.consent.noticeVersion,
      lines: session.register.confirmation.lines,
      ownerChangedIds: ownerChanged.map(item => item.id),
      lineDigest: session.register.confirmation.lineDigest,
    },
  });
  return session;
}

export function priceCover(session, body = {}, { rateTable }) {
  requireLocked(session);

  const next = rate({
    register: session.register,
    options: {
      sumInsuredPct: body.sumInsuredPct,
      addons: body.addons,
      excessPaise: body.excessPaise,
      liabilityLimitLakh: body.liabilityLimitLakh,
    },
    rateTable,
  });

  const changed = !session.quote || session.quote.fingerprint !== next.fingerprint;
  if (!changed) return session; // same cover, same price: nothing to record

  requireNotApproved(session);

  if (session.claim?.reconciliation) {
    // A payout computed against the old cover must never be shown next to the new one.
    session.claim.reconciliation = null;
    session.claim.reconciliationCleared = {
      at: new Date().toISOString(),
      reason: 'Cover was re-priced after this claim was reconciled.',
    };
    appendAudit(session, { actor: 'pricing-engine', action: 'claim.reconciliation.cleared', detail: session.claim.reconciliationCleared });
  }

  session.quote = next;
  appendAudit(session, {
    actor: 'pricing-engine',
    action: 'quote.priced',
    detail: {
      rateTableVersion: rateTable.version,
      options: session.quote.options,
      grossPremiumPaise: session.quote.grossPremiumPaise,
      fingerprint: session.quote.fingerprint,
      registerHash: session.register.hash,
    },
  });
  return session;
}

export async function captureClaim(session, body = {}, { vision }) {
  requireQuote(session);
  requireNotApproved(session);

  const evidence = await vision.extractDamage({ images: body.images, register: session.register, language: session.language });
  const replacing = Boolean(session.claim);

  session.claim = {
    at: new Date().toISOString(),
    provider: evidence.provider,
    model: evidence.model,
    live: evidence.live,
    photos: evidence.photos,
    warnings: evidence.warnings,
    event: evidence.event,
    lines: evidence.lines,
    reconciliation: null,
  };

  appendAudit(session, {
    actor: evidence.live ? 'vision' : 'vision(mock)',
    action: replacing ? 'claim.reextracted' : 'claim.extracted',
    detail: { provider: evidence.provider, photos: evidence.photos.length, lines: evidence.lines.length },
  });
  return session;
}

export function reconcileClaim(session, { rateTable }) {
  requireQuote(session);
  requireNotApproved(session);
  if (!session.claim) throw conflict('No claim evidence yet. Read the damage photos first.');

  session.claim.reconciliation = reconcile({
    register: session.register,
    quote: session.quote,
    claimLines: session.claim.lines,
    rateTable,
    peril: session.claim.event?.peril || 'other',
  });
  session.claim.reconciliationCleared = null;

  const summary = session.claim.reconciliation.summary;
  appendAudit(session, {
    actor: 'claims-engine',
    action: 'claim.reconciled',
    detail: {
      lines: session.claim.reconciliation.lines.length,
      referred: summary.referredLines,
      netPayablePaise: summary.netPayablePaise,
      settlementDigest: session.claim.reconciliation.digest,
    },
  });
  return session;
}

export function approveClaim(session, body = {}, { writePack }) {
  if (!session.claim?.reconciliation) throw conflict('Nothing to approve: reconcile the claim first.');
  if (session.approval) throw conflict('This claim is already approved.');

  const by = readText(body.by, { field: 'Approving officer', max: MAX_NAME });
  const note = readText(body.note, { field: 'Note', max: MAX_NOTE, required: false });
  const settlement = session.claim.reconciliation;

  session.approval = {
    by,
    note,
    at: new Date().toISOString(),
    netPayablePaise: settlement.summary.netPayablePaise,
    settlementDigest: settlement.digest,
    quoteFingerprint: session.quote.fingerprint,
  };

  try {
    writePack(session, buildPack(session));
  } catch (err) {
    session.approval = null; // no approval without a pack to back it
    throw err;
  }

  appendAudit(session, {
    actor: 'officer',
    action: 'claim.approved',
    detail: {
      by,
      netPayablePaise: session.approval.netPayablePaise,
      settlementDigest: session.approval.settlementDigest,
      packFile: `claim-pack-${session.id}.md`,
    },
  });
  return session;
}

/**
 * Withdraw consent.
 *
 * Returns the receipt and lets the caller do the deleting, because the session file,
 * the claim pack and the store all belong to the server. What is kept is decided by
 * the insurer-retention carve-out: once a claim is approved, the pack is the policy
 * record the insurer must be able to produce, so the pack survives and everything
 * personal around it goes. Before an approval there is no such record, so everything
 * goes.
 */
export function withdrawConsent(session, body = {}) {
  requireConsent(session);
  if (body.confirm !== true) {
    throw badRequest('Withdrawing consent deletes the record. Send {"confirm": true} once the merchant has agreed.');
  }

  const approved = Boolean(session.approval);
  return {
    sessionId: session.id,
    at: new Date().toISOString(),
    chainHead: session.audit[session.audit.length - 1].hash,
    chainEntries: session.audit.length,
    kept: approved ? `claim-pack-${session.id}.md` : null,
    keptReason: approved
      ? 'A claim was approved against this policy, so the claim pack is kept as the insurer record. Everything else is deleted.'
      : 'No claim was approved, so nothing needs to be kept.',
    erased: ['consent record', 'walkthrough photos', 'claim photos', 'register', 'quote', 'session file'],
  };
}

export function claimPack(session) {
  if (!session.claim?.reconciliation) throw conflict('No claim pack yet: reconcile the claim first.');
  return buildPack(session);
}

export function auditTrail(session) {
  return { entries: session.audit, verification: verifyAudit(session.audit) };
}

/**
 * What the vision step actually did, which is not the same as what it was asked to do.
 * "live" is only true once a real call returned; a fallback reads as unavailable.
 */
export function visionStatus(session, config) {
  const last = session.claim || session.walkthrough;
  if (!last) return config.live ? (config.hasKey ? 'live' : 'unavailable') : 'mock';
  const provider = String(last.provider || 'mock');
  if (provider.startsWith('live')) return 'live';
  if (provider.startsWith('fallback')) return 'unavailable';
  if (provider.startsWith('dry-run')) return 'dry-run';
  return 'mock';
}

/** The session as the browser sees it. No secrets, and the rate table so the UI can render it. */
export function view(session, { rateTable, vision }) {
  const last = session.claim || session.walkthrough;
  return {
    id: session.id,
    createdAt: session.createdAt,
    language: session.language,
    consent: session.consent,
    walkthrough: session.walkthrough,
    register: session.register,
    quote: session.quote,
    claim: session.claim,
    approval: session.approval,
    audit: session.audit,
    rateTableVersion: rateTable.version,
    rateTable,
    vision: { ...vision, status: visionStatus(session, vision), lastProvider: last ? last.provider : null },
  };
}

export function getSession(sessions, id) {
  const session = sessions.get(id);
  if (!session) throw notFound(`No session with id ${JSON.stringify(id)}.`);
  return session;
}

