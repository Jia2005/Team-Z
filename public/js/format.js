/**
 * Display helpers for the UI.
 *
 * Money in this project is integer paise. `fmtInr` here is the compact form used on
 * screen: it drops a trailing ".00" so the shopkeeper-facing line reads ₹1,180 and
 * not ₹1,180.00. The claim pack uses src/util.mjs, which always prints both decimals
 * because a legal document should not round by eye.
 */

export const esc = value =>
  String(value == null ? '' : value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));

export function fmtInr(paise) {
  const n = Math.round(Number(paise) || 0);
  const negative = n < 0;
  const abs = Math.abs(n);
  const rupees = String(Math.floor(abs / 100));
  const fraction = abs % 100;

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
  return (negative ? '−' : '') + '₹' + grouped + (fraction ? '.' + String(fraction).padStart(2, '0') : '');
}

/** Basis points to a percentage, one decimal only when it is not a whole number. */
export const pct = basisPoints => (basisPoints / 100).toFixed(basisPoints % 100 === 0 ? 0 : 1) + '%';

/** Basis points to a rate with two decimals, for the rating table column. */
export const ratePct = basisPoints => (basisPoints / 100).toFixed(2) + '%';
