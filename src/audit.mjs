import { sha256, canonical } from './util.mjs';

/**
 * Append-only, hash-chained audit trail.
 * Each entry commits to the previous entry's hash, so any later edit breaks the chain.
 */
export function appendAudit(session, { actor, action, detail = null }) {
  const prevHash = session.audit.length ? session.audit[session.audit.length - 1].hash : 'GENESIS';
  const body = {
    seq: session.audit.length + 1,
    at: new Date().toISOString(),
    actor,
    action,
    detail,
    prevHash,
  };
  const hash = sha256(prevHash + canonical(body));
  const entry = { ...body, hash };
  session.audit.push(entry);
  return entry;
}

export function verifyAudit(entries) {
  let prev = 'GENESIS';
  for (const e of entries) {
    const body = { seq: e.seq, at: e.at, actor: e.actor, action: e.action, detail: e.detail ?? null, prevHash: prev };
    const expect = sha256(prev + canonical(body));
    if (e.prevHash !== prev || e.hash !== expect) return { valid: false, brokenAt: e.seq };
    prev = e.hash;
  }
  return { valid: true, brokenAt: null, entries: entries.length };
}
