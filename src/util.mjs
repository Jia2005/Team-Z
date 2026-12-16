import crypto from 'node:crypto';

/** Half-up integer division. Every rupee in this project passes through here. */
export function roundDiv(n, d) {
  if (!Number.isFinite(n) || !Number.isFinite(d)) {
    throw new Error(`roundDiv: refusing to compute with a non-finite number (${n} / ${d})`);
  }
  if (!d) throw new Error('roundDiv: division by zero');
  const sign = n < 0 ? -1 : 1;
  // `|| 0` turns a negative zero into a plain zero: -0 serialises as 0 but compares as
  // a different value, and money should have exactly one zero.
  return sign * Math.floor((Math.abs(n) + d / 2) / d) || 0;
}

/**
 * round(a × b / d) with no intermediate precision loss.
 *
 * `roundDiv(a * b, d)` is exact only while a × b stays inside 2^53. A register line
 * can be worth more than that, and a rounded payout is a wrong payout, so the product
 * is done in BigInt whenever the double path would be unsafe. Results are identical to
 * roundDiv for every value that fits, which is why this replaced it at the money call
 * sites rather than sitting beside it.
 */
export function mulDivRound(a, b, d) {
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(d)) {
    throw new Error(`mulDivRound: refusing to compute with a non-finite number (${a} × ${b} / ${d})`);
  }
  if (!d) throw new Error('mulDivRound: division by zero');
  const product = a * b;
  if (Number.isSafeInteger(product)) return roundDiv(product, d);

  const p = BigInt(Math.trunc(a)) * BigInt(Math.trunc(b));
  const q = BigInt(Math.trunc(d));
  const negative = p < 0n !== q < 0n;
  const absP = p < 0n ? -p : p;
  const absQ = q < 0n ? -q : q;
  const rounded = (absP + absQ / 2n) / absQ;
  return Number(negative ? -rounded : rounded);
}

export function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/** Key-sorted JSON, so a hash depends on the values and never on key order. */
export function canonical(value) {
  if (value === undefined || value === null) return 'null';
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export function newId(prefix) {
  return prefix + '_' + crypto.randomBytes(6).toString('hex');
}

/** Rupees to integer paise. Non-finite input is 0; callers validate before this. */
export function paiseFromInr(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/** Indian digit grouping, always two decimals. Input is paise. */
export function fmtInr(paise) {
  const n = Math.round(Number(paise) || 0);
  const negative = n < 0;
  const abs = Math.abs(n);
  const rupees = String(Math.floor(abs / 100));
  const fraction = String(abs % 100).padStart(2, '0');

  let grouped = rupees;
  if (rupees.length > 3) {
    const last3 = rupees.slice(-3);
    let rest = rupees.slice(0, -3);
    const parts = [];
    while (rest.length > 2) {
      parts.unshift(rest.slice(-2));
      rest = rest.slice(0, -2);
    }
    if (rest) parts.unshift(rest);
    grouped = parts.join(',') + ',' + last3;
  }
  return (negative ? '-' : '') + '\u20b9' + grouped + '.' + fraction;
}

export function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

/** A finite number from untrusted input, or null. Never NaN, never a string. */
export function finiteOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
