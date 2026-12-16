import test from 'node:test';
import assert from 'node:assert/strict';
import { appendAudit, verifyAudit } from '../src/audit.mjs';

const chain = () => {
  const session = { audit: [] };
  appendAudit(session, { actor: 'system', action: 'session.created', detail: { language: 'en' } });
  appendAudit(session, { actor: 'owner', action: 'consent.recorded', detail: { name: 'Sunita Pawar' } });
  appendAudit(session, { actor: 'pricing-engine', action: 'quote.priced', detail: { gross: 416_730 } });
  return session;
};

test('a fresh chain verifies and counts its entries', () => {
  const { audit } = chain();
  assert.deepEqual(verifyAudit(audit), { valid: true, brokenAt: null, entries: 3 });
});

test('each entry commits to the hash before it, starting from GENESIS', () => {
  const { audit } = chain();
  assert.equal(audit[0].prevHash, 'GENESIS');
  assert.equal(audit[1].prevHash, audit[0].hash);
  assert.equal(audit[2].prevHash, audit[1].hash);
});

test('editing an entry breaks the chain at that entry', () => {
  const { audit } = chain();
  const tampered = structuredClone(audit);
  tampered[1].detail.name = 'Someone else';
  assert.deepEqual(verifyAudit(tampered), { valid: false, brokenAt: 2 });
});

test('removing an entry breaks the chain', () => {
  const { audit } = chain();
  const tampered = structuredClone(audit);
  tampered.splice(1, 1);
  assert.equal(verifyAudit(tampered).valid, false);
});

test('reordering two entries breaks the chain', () => {
  const { audit } = chain();
  const tampered = structuredClone(audit);
  [tampered[1], tampered[2]] = [tampered[2], tampered[1]];
  assert.equal(verifyAudit(tampered).valid, false);
});

test('rewriting a hash without rewriting the next prevHash is caught', () => {
  const { audit } = chain();
  const tampered = structuredClone(audit);
  tampered[1].hash = 'f'.repeat(64);
  assert.deepEqual(verifyAudit(tampered), { valid: false, brokenAt: 2 });
});

test('an empty trail is valid, so a new session does not read as tampered', () => {
  assert.deepEqual(verifyAudit([]), { valid: true, brokenAt: null, entries: 0 });
});
