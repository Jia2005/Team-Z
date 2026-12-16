import test from 'node:test';
import assert from 'node:assert/strict';
import { apportion, matchItem, reconcile } from '../src/claim.mjs';
import { demoClaim, demoQuote, demoRegister, rateTable } from './fixtures.mjs';

const settle = (claimLines = demoClaim.lines, options = {}, peril = demoClaim.event.peril) => {
  const register = demoRegister();
  return reconcile({ register, quote: demoQuote(options), claimLines, rateTable, peril });
};

const lineNamed = (settlement, fragment) => settlement.lines.find(line => line.claimLabel.includes(fragment));

test('the demo claim settles at ₹53,606.60', () => {
  const { summary } = settle();
  assert.equal(summary.grossLossPaise, 6_212_000); // ₹62,120
  assert.equal(summary.depreciationPaise, 350_000); // ₹3,500
  assert.equal(summary.salvagePaise, 219_200); // ₹2,192
  assert.equal(summary.admissiblePaise, 5_642_800); // ₹56,428
  assert.equal(summary.excessPaise, 282_140); // ₹2,821.40
  assert.equal(summary.netPayablePaise, 5_360_660); // ₹53,606.60
});

test('the settlement arithmetic holds line by line', () => {
  const settlement = settle();
  const admitted = settlement.lines.filter(line => line.status !== 'referred');
  const sum = key => admitted.reduce((total, line) => total + line[key], 0);

  assert.equal(sum('grossLossPaise'), settlement.summary.grossLossPaise);
  assert.equal(sum('depreciationPaise'), settlement.summary.depreciationPaise);
  assert.equal(sum('salvagePaise'), settlement.summary.salvagePaise);
  assert.equal(sum('admissiblePaise'), settlement.summary.admissiblePaise);
  assert.equal(sum('indemnityPaise'), settlement.summary.indemnityBeforeExcessPaise);
  assert.equal(settlement.summary.admissiblePaise, settlement.summary.grossLossPaise - settlement.summary.depreciationPaise - settlement.summary.salvagePaise);
});

test('a claim larger than the register is capped at the register quantity', () => {
  const oil = lineNamed(settle(), 'Sunflower');
  assert.equal(oil.claimedQty, 150);
  assert.equal(oil.registeredQty, 120);
  assert.equal(oil.allowedQty, 120);
  assert.equal(oil.grossLossPaise, 1_680_000); // 120 L × ₹140
  assert.equal(oil.status, 'capped');
});

test('depreciation is applied by asset class and age', () => {
  const settlement = settle();
  const racks = lineNamed(settlement, 'shelving');
  assert.equal(racks.ageMonths, 40);
  assert.equal(racks.depreciationBp, 2500); // fixtures, 36-60 months
  assert.equal(racks.depreciationPaise, 350_000); // 25% of ₹14,000

  const freezer = lineNamed(settlement, 'Deep freezer');
  assert.equal(freezer.depreciationBp, 2000); // equipment, 12-36 months
  assert.equal(freezer.depreciationPaise, 440_000); // 20% of ₹22,000

  assert.equal(lineNamed(settlement, 'Rice').depreciationPaise, 0); // stock never depreciates
});

test('salvage is deducted from the gross loss', () => {
  const sugar = lineNamed(settle(), 'Sugar');
  assert.equal(sugar.grossLossPaise, 264_000); // 60 kg × ₹44
  assert.equal(sugar.salvagePaise, 79_200); // 30% still usable
  assert.equal(sugar.admissiblePaise, 184_800);
});

test('a line with no register match is referred, never paid', () => {
  const gold = lineNamed(settle(), 'Gold');
  assert.equal(gold.matchedItemId, null);
  assert.equal(gold.status, 'referred');
  assert.equal(gold.indemnityPaise, 0);
  assert.equal(gold.estimatedValuePaise, 14_000_000);
  assert.match(gold.reasons[0], /No line in the pre-loss register matches/);
});

test('a line below the photo-confidence floor is referred, never paid', () => {
  const cigarettes = lineNamed(settle(), 'Cigarettes');
  assert.equal(cigarettes.confidenceBp, 4400);
  assert.equal(cigarettes.status, 'referred');
  assert.equal(cigarettes.indemnityPaise, 0);
  assert.match(cigarettes.reasons[0], /below the 60% floor/);
});

test('the three referred lines add up to ₹1,84,000 estimated', () => {
  const { summary, lines } = settle();
  assert.equal(summary.referredLines, 3);
  assert.equal(summary.paidLines, 7);
  assert.equal(summary.referredEstimatedPaise, 18_400_000); // ₹1,84,000
  assert.deepEqual(
    lines.filter(line => line.status === 'referred').map(line => line.claimLabel),
    ['Deep freezer', 'Cigarettes & tobacco', 'Gold ornaments kept in counter drawer']
  );
});

test('a machine that caused the fire is not paid for the fire it caused', () => {
  const freezer = lineNamed(settle(), 'Deep freezer');
  assert.equal(freezer.category, 'equipment');
  assert.equal(freezer.status, 'referred');
  assert.equal(freezer.indemnityPaise, 0);
  assert.match(freezer.reasons.join(' '), /excludes damage to electrical and electronic equipment from its own short circuit/);
});

test('the same machine under a covered peril is paid', () => {
  const freezer = lineNamed(settle(demoClaim.lines, {}, 'fire'), 'Deep freezer');
  assert.equal(freezer.status, 'payable');
  assert.equal(freezer.indemnityPaise, 1_760_000);
});

test('a peril the table does not name leaves the exclusion alone', () => {
  const freezer = lineNamed(settle(demoClaim.lines, {}, 'other'), 'Deep freezer');
  assert.equal(freezer.status, 'payable');
});

test('the exclusion only reaches the categories the table names', () => {
  const rice = lineNamed(settle(), 'Rice');
  assert.equal(rice.status, 'payable');
});

test('the policy excess is the higher of the fixed amount and 5% of the loss', () => {
  const { summary } = settle();
  assert.equal(summary.excessPaise, 282_140);
  assert.match(summary.excessBasis, /5% of the indemnity before excess/);
  assert.equal(summary.netPayablePaise, summary.indemnityBeforeExcessPaise - summary.excessPaise);
});

test('a small claim pays the fixed excess, not 5% of the loss', () => {
  const settlement = settle([{ label: 'Rice (Indrayani)', category: 'stock', quantity: 10, unit: 'kg', confidence: 0.95, salvagePct: 0 }]);
  assert.equal(settlement.summary.admissiblePaise, 45_000); // 10 kg × ₹45
  assert.equal(settlement.summary.excessPaise, 250_000); // the ₹2,500 policy excess
  assert.match(settlement.summary.excessBasis, /Policy excess/);
  assert.equal(settlement.summary.netPayablePaise, 0); // nothing left after the excess
});

test('the average clause scales the loss by section when the cover is short', () => {
  const settlement = settle(demoClaim.lines, { sumInsuredPct: 80 });
  const { summary } = settlement;

  assert.equal(summary.averageClauseApplied, true);
  assert.equal(summary.admissiblePaise, 5_642_800); // the loss itself does not change
  assert.equal(summary.indemnityBeforeExcessPaise, 4_514_240); // 80% of the admitted loss
  assert.equal(summary.excessPaise, 250_000); // at 80% the fixed excess is the larger one
  assert.equal(summary.netPayablePaise, 4_264_240); // ₹42,642.40

  for (const section of settlement.sections) {
    assert.equal(section.factorBp, 8000);
    assert.equal(section.sumInsuredPaise, Math.round(section.registerValuePaise * 0.8));
  }
});

test('the average clause is reported once per section, in words', () => {
  const settlement = settle(demoClaim.lines, { sumInsuredPct: 80 });
  const stock = settlement.sections.find(section => section.key === 'stock_fire');
  assert.match(stock.reasons[0], /Average clause: ₹1,54,472\.00 insured against ₹1,93,090\.00 at risk, so 80%/);
});

test('at 100% cover the average clause does not bite', () => {
  const settlement = settle();
  assert.equal(settlement.summary.averageClauseApplied, false);
  for (const section of settlement.sections) assert.equal(section.factorBp, 10_000);
});

test('section indemnity is split across its lines and adds back to the section total', () => {
  const settlement = settle(demoClaim.lines, { sumInsuredPct: 80 });
  for (const section of settlement.sections) {
    const lines = settlement.lines.filter(line => line.section === section.key && line.status !== 'referred');
    const lineSum = lines.reduce((total, line) => total + line.indemnityPaise, 0);
    assert.equal(lineSum, section.indemnityPaise, `section ${section.key}`);
  }
});

test('no line is paid more than its admissible loss, and none is negative', () => {
  for (const line of settle().lines) {
    assert.ok(line.indemnityPaise >= 0);
    assert.ok(line.indemnityPaise <= line.admissiblePaise);
  }
});

test('the register decides the section and the depreciation band, not the photo category', () => {
  const settlement = settle([
    { label: 'Steel shelving racks', category: 'equipment', quantity: 2, unit: 'unit', confidence: 0.95, salvagePct: 0 },
  ]);
  const line = settlement.lines[0];
  assert.equal(line.claimedCategory, 'equipment');
  assert.equal(line.category, 'fixture');
  assert.equal(line.section, 'fixture_fire');
  assert.equal(line.depreciationBp, 2500); // fixture band, not the equipment band
  assert.match(line.reasons.join(' '), /the register holds it as fixture/);
});

test('a negative salvage percentage cannot increase a payout', () => {
  const settlement = settle([
    { label: 'Rice (Indrayani)', category: 'stock', quantity: 10, unit: 'kg', confidence: 0.95, salvagePct: -100 },
  ]);
  const line = settlement.lines[0];
  assert.equal(line.salvagePctBp, 0);
  assert.equal(line.salvagePaise, 0);
  assert.equal(line.admissiblePaise, 45_000); // not ₹90,000
});

test('salvage above 100% cannot drive a payout below zero', () => {
  const settlement = settle([
    { label: 'Rice (Indrayani)', category: 'stock', quantity: 10, unit: 'kg', confidence: 0.95, salvagePct: 400 },
  ]);
  assert.equal(settlement.lines[0].salvagePctBp, 10_000);
  assert.equal(settlement.lines[0].admissiblePaise, 0);
});

test('a negative or missing quantity reads as zero and says so', () => {
  const settlement = settle([
    { label: 'Rice (Indrayani)', category: 'stock', quantity: -50, unit: 'kg', confidence: 0.95, salvagePct: 0 },
  ]);
  assert.equal(settlement.lines[0].claimedQty, 0);
  assert.equal(settlement.lines[0].grossLossPaise, 0);
  assert.match(settlement.lines[0].reasons.join(' '), /missing or negative/);
});

test('a confidence outside 0-1 is clamped before it decides anything', () => {
  const settlement = settle([{ label: 'Sugar', category: 'stock', quantity: 10, unit: 'kg', confidence: 5, salvagePct: 0 }]);
  assert.equal(settlement.lines[0].confidenceBp, 10_000);
  assert.equal(settlement.lines[0].status, 'payable');
});

test('a non-numeric estimate is treated as absent, never as zero rupees of evidence', () => {
  const settlement = settle([
    { label: 'Unlisted thing', category: 'other', quantity: 1, unit: 'lot', confidence: 0.9, estimatedValueInr: 'lots' },
  ]);
  assert.equal(settlement.lines[0].estimatedValuePaise, null);
  assert.equal(settlement.summary.referredEstimatedPaise, 0);
});

test('the settlement digest changes when a rupee changes', () => {
  const first = settle();
  const changed = settle([...demoClaim.lines.slice(0, 9), demoClaim.lines[9]]);
  assert.equal(first.digest, changed.digest); // same input, same digest
  const altered = settle(demoClaim.lines.map((line, index) => (index === 0 ? { ...line, quantity: 89 } : line)));
  assert.notEqual(first.digest, altered.digest);
});

test('the matcher finds a line by exact label, by alias, and refuses nonsense', () => {
  const register = demoRegister();
  assert.equal(matchItem('Deep freezer', register.items).item.label, 'Deep freezer');
  assert.equal(matchItem('chawal', register.items).item.label, 'Rice (Indrayani)');
  assert.equal(matchItem('tandul', register.items).item.label, 'Rice (Indrayani)');
  assert.equal(matchItem('gold ornaments in drawer', register.items).item, null);
  assert.equal(matchItem('', register.items).item, null);
});

test('an empty claim settles to zero rather than failing', () => {
  const settlement = settle([]);
  assert.equal(settlement.summary.netPayablePaise, 0);
  assert.equal(settlement.lines.length, 0);
});

test('apportion splits a total exactly, without losing or inventing a paisa', () => {
  assert.deepEqual(apportion(100, [1, 1, 1]), [33, 33, 34]);
  assert.deepEqual(apportion(7, [1, 2, 4]), [1, 2, 4]);
  assert.deepEqual(apportion(0, [5, 5]), [0, 0]);
  assert.deepEqual(apportion(1000, []), []);
  assert.equal(apportion(999_999, [3, 5, 7, 11]).reduce((a, b) => a + b, 0), 999_999);
});
