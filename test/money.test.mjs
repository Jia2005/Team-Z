import test from 'node:test';
import assert from 'node:assert/strict';
import { roundDiv, mulDivRound, fmtInr, paiseFromInr } from '../src/util.mjs';
import { apportion, reconcile } from '../src/claim.mjs';
import { rate } from '../src/pricing.mjs';
import { assertRateTable } from '../src/rate-table.mjs';
import { demoRegister, demoQuote, demoClaim, DEMO_OPTIONS, rateTable } from './fixtures.mjs';

/** The money arithmetic, attacked directly: rounding, overflow, boundaries and zero. */

test('rounding is half up, in both directions', () => {
  assert.equal(roundDiv(5, 10), 1);
  assert.equal(roundDiv(4, 10), 0);
  assert.equal(roundDiv(15, 10), 2);
  assert.equal(roundDiv(-5, 10), -1);
  assert.equal(roundDiv(-4, 10), 0);
  assert.ok(Object.is(roundDiv(-4, 10), 0), 'no negative zero');
  assert.equal(roundDiv(1, 3), 0);
  assert.equal(roundDiv(2, 3), 1);
});

test('rounding refuses a non-finite number instead of returning NaN rupees', () => {
  assert.throws(() => roundDiv(Number.NaN, 10), /non-finite/);
  assert.throws(() => roundDiv(1, 0), /division by zero/);
  assert.throws(() => mulDivRound(1, Number.POSITIVE_INFINITY, 2), /non-finite/);
});

test('a product beyond 2^53 is still exact', () => {
  const cases = [
    [9_007_199_254_740_993, 3, 3],
    [1_000_000_000_000_000, 7, 10_000],
    [123_456_789_012_345_678, 37, 100],
    [999_999_999_999, 999_999_999, 7],
  ];
  for (const [a, b, d] of cases) {
    const exact = (() => {
      const p = BigInt(a) * BigInt(b);
      const q = BigInt(d);
      const negative = p < 0n !== q < 0n;
      const absP = p < 0n ? -p : p;
      const absQ = q < 0n ? -q : q;
      const rounded = (absP + absQ / 2n) / absQ;
      return Number(negative ? -rounded : rounded);
    })();
    assert.equal(mulDivRound(a, b, d), exact, `${a} x ${b} / ${d}`);
  }
});

test('mulDivRound agrees with roundDiv wherever the double path is safe', () => {
  for (let i = 0; i < 500; i += 1) {
    const a = Math.floor(Math.random() * 1_000_000_000);
    const b = Math.floor(Math.random() * 10_000);
    const d = 1 + Math.floor(Math.random() * 10_000);
    assert.equal(mulDivRound(a, b, d), roundDiv(a * b, d));
  }
});

test('apportion splits a total larger than 2^53 exactly', () => {
  const total = 9_007_199_254_740_993;
  const shares = apportion(total, [1, 2]);
  assert.equal(shares.reduce((a, b) => a + b, 0), total);
  assert.equal(shares[0], 3_002_399_751_580_331);
});

test('the average clause bites at exactly 80% of an odd register value', () => {
  const register = demoRegister();
  register.sections.stock = 19_309_001; // not divisible by 100
  const quote = rate({ register, options: { ...DEMO_OPTIONS, sumInsuredPct: 80 }, rateTable });
  const stock = quote.sections.find(section => section.key === 'stock_fire');
  assert.equal(stock.sumInsuredPaise, Math.round(19_309_001 * 0.8));
  assert.equal(stock.sumInsuredPaise, 15_447_201);
});

test('the excess is applied after the average clause, not before it', () => {
  const settlement = reconcile({ register: demoRegister(), quote: demoQuote({ sumInsuredPct: 80 }), claimLines: demoClaim.lines, rateTable, peril: demoClaim.event.peril });
  const summary = settlement.summary;
  // Average clause first: 5,642,800 × 80% = 4,514,240. Excess applied to that: the
  // fixed ₹2,500 beats 5% of it. If the order were reversed the answer would be 4,314,240.
  assert.equal(summary.indemnityBeforeExcessPaise, 4_514_240);
  assert.equal(summary.excessPaise, 250_000);
  assert.equal(summary.netPayablePaise, 4_264_240);
  assert.notEqual(summary.netPayablePaise, 4_314_240);
});

test('a claim line with zero quantity pays nothing and breaks nothing', () => {
  const settlement = reconcile({
    register: demoRegister(),
    quote: demoQuote(),
    claimLines: [{ label: 'Rice (Indrayani)', category: 'stock', quantity: 0, unit: 'kg', confidence: 0.9, salvagePct: 0 }],
    rateTable,
    peril: 'fire',
  });
  assert.equal(settlement.lines[0].grossLossPaise, 0);
  assert.equal(settlement.lines[0].indemnityPaise, 0);
  assert.equal(settlement.summary.netPayablePaise, 0);
});

test('a register with nothing in a section leaves that section out of the policy', () => {
  const register = demoRegister();
  for (const item of register.items) if (item.category === 'stock') item.quantity = 0;
  const rebuilt = { ...register, sections: { ...register.sections, stock: 0 }, items: register.items };
  const quote = rate({ register: rebuilt, options: DEMO_OPTIONS, rateTable });
  assert.equal(quote.sections.some(section => section.key === 'stock_fire'), false);
  assert.equal(quote.sections.some(section => section.key === 'stock_burglary'), false);
});

test('a negative value cannot become a positive payout anywhere in the chain', () => {
  const settlement = reconcile({
    register: demoRegister(),
    quote: demoQuote(),
    claimLines: [
      { label: 'Rice (Indrayani)', category: 'stock', quantity: -5, unit: 'kg', confidence: 0.9, salvagePct: -50, estimatedValueInr: -1000 },
    ],
    rateTable,
    peril: 'fire',
  });
  const line = settlement.lines[0];
  assert.ok(line.grossLossPaise >= 0);
  assert.ok(line.admissiblePaise >= 0);
  assert.ok(line.indemnityPaise >= 0);
  assert.equal(line.estimatedValuePaise, null);
});

test('rupees to paise never silently becomes zero for a real number', () => {
  assert.equal(paiseFromInr(45), 4500);
  assert.equal(paiseFromInr('45.5'), 4550);
  assert.equal(paiseFromInr(0.01), 1);
  assert.equal(paiseFromInr('nonsense'), 0);
  assert.equal(paiseFromInr(Number.NaN), 0);
});

test('formatting never loses a paisa', () => {
  assert.equal(fmtInr(0), '₹0.00');
  assert.equal(fmtInr(1), '₹0.01');
  assert.equal(fmtInr(41_673_000), '₹4,16,730.00');
  assert.equal(fmtInr(-150), '-₹1.50');
});

test('a rate table with no version, or a broken one, is refused before the server starts', () => {
  const base = JSON.parse(JSON.stringify(rateTable));
  const broken = mutate => {
    const copy = JSON.parse(JSON.stringify(base));
    mutate(copy);
    return copy;
  };
  assert.throws(() => assertRateTable(broken(table => delete table.version)), /non-empty "version"/);
  assert.throws(() => assertRateTable(broken(table => { table.version = ''; })), /non-empty "version"/);
  assert.throws(() => assertRateTable(broken(table => { table.gstBp = 18.5; })), /"gstBp" must be an integer/);
  assert.throws(() => assertRateTable(broken(table => { table.gstBp = 99_999; })), /"gstBp" must be an integer/);
  assert.throws(() => assertRateTable(broken(table => { table.sections[0].group = 'livestock'; })), /needs a "group"/);
  assert.throws(() => assertRateTable(broken(table => { table.loadings[0].appliesTo = ['nope']; })), /unknown section "nope"/);
  assert.throws(() => assertRateTable(broken(table => { table.excessOptions.reverse(); })), /ordered by increasing paise/);
  assert.throws(() => assertRateTable(broken(table => { table.depreciation.stock[0].maxAgeMonths = 12; })), /must have "maxAgeMonths": null/);
  assert.throws(() => assertRateTable(broken(table => { table.claimRules.machineryExclusion.perils = ['meteor']; })), /unknown peril/);
});

test('the quote, the claim and the pack all cite the same rate table version', () => {
  const quote = demoQuote();
  assert.equal(quote.rateTableVersion, rateTable.version);
  const settlement = reconcile({ register: demoRegister(), quote, claimLines: demoClaim.lines, rateTable, peril: demoClaim.event.peril });
  assert.match(settlement.digest, /^[0-9a-f]{64}$/);
  // The digest is computed from the quote fingerprint, which commits to the version.
  const other = reconcile({
    register: demoRegister(),
    quote: { ...quote, fingerprint: 'f'.repeat(64) },
    claimLines: demoClaim.lines,
    rateTable,
    peril: demoClaim.event.peril,
  });
  assert.notEqual(other.digest, settlement.digest);
});

test('every rupee in the settlement is an integer number of paise', () => {
  const settlement = reconcile({ register: demoRegister(), quote: demoQuote(), claimLines: demoClaim.lines, rateTable, peril: demoClaim.event.peril });
  const money = [
    ...settlement.lines.flatMap(line => [line.grossLossPaise, line.depreciationPaise, line.salvagePaise, line.admissiblePaise, line.indemnityPaise]),
    ...settlement.sections.flatMap(section => [section.admissiblePaise, section.indemnityPaise]),
    ...Object.values(settlement.summary).filter(value => typeof value === 'number'),
  ];
  for (const value of money) assert.ok(Number.isInteger(value), `not an integer: ${value}`);
});
