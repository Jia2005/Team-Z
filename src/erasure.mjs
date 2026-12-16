import fs from 'node:fs';
import { canonical, sha256 } from './util.mjs';

/**
 * The erasure log.
 *
 * A session's own audit chain cannot record its deletion, because the deletion
 * destroys the chain. So the deletion is written here instead: an append-only,
 * hash-chained file holding a receipt and nothing personal. The receipt names the
 * session, the time, the hash of the chain that was erased, and what was kept and why,
 * which is enough to prove a record was destroyed deliberately and to what extent.
 */
export function readErasureLog(file) {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line));
}

export function appendErasure(file, receipt) {
  const entries = readErasureLog(file);
  const prevHash = entries.length ? entries[entries.length - 1].hash : 'GENESIS';
  const body = { seq: entries.length + 1, at: receipt.at, receipt, prevHash };
  const entry = { ...body, hash: sha256(prevHash + canonical(body)) };
  fs.appendFileSync(file, JSON.stringify(entry) + '\n');
  return entry;
}

export function verifyErasureLog(file) {
  let prev = 'GENESIS';
  for (const entry of readErasureLog(file)) {
    const body = { seq: entry.seq, at: entry.at, receipt: entry.receipt, prevHash: prev };
    if (entry.prevHash !== prev || entry.hash !== sha256(prev + canonical(body))) {
      return { valid: false, brokenAt: entry.seq, entries: null };
    }
    prev = entry.hash;
  }
  return { valid: true, brokenAt: null, entries: readErasureLog(file).length };
}
