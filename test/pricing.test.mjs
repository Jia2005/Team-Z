import test from 'node:test';
import assert from 'node:assert/strict';
import { rate } from '../src/pricing.mjs';
import { HttpError } from '../src/errors.mjs';
import { demoRegister, demoQuote, DEMO_OPTIONS, rateTable } from './fixtures.mjs';

const rejects = (overrides, expected) => {
  assert.throws(
    () => rate({ register: demoRegister(), options: { ...DEMO_OPTIONS, ...overrides }, rateTable }),
    err => err instanceof HttpError && err.statusCode === 400 && expected.test(err.message)
  );
};

test('the demo cover rates to ₹1,233.30 a year, ₹102.78 a month', () => {
  const quote = demoQuote();
  assert.equal(quote.netPremiumPaise, 104_517); // ₹1,045.17, above the ₹1,000 floor
  assert.equal(quote.gstPaise, 18_813); // ₹188.13
  assert.equal(quote.grossPremiumPaise, 123_330); // ₹1,233.30
  assert.equal(quote.monthlyPaise, 10_278); // ₹102.78
  assert.equal(quote.minimum.applied, false);
});

test('gross premium is net plus GST, and monthly is gross over twelve', () => {
  const quote = demoQuote();
  assert.equal(quote.grossPremiumPaise, quote.netPremiumPaise + quote.gstPaise);
  assert.equal(quote.gstPaise, Math.round((quote.netPremiumPaise * 18) / 100));
  assert.equal(quote.monthlyPaise, Math.round(quote.grossPremiumPaise / 12));
});

test('each section premium is the hand-computable rate on its sum insured', () => {
  const quote = demoQuote();
  const byKey = Object.fromEntries(quote.sections.map(section => [section.key, section.premiumPaise]));
  // stock 1,93,090 × 0.07% = 135.16, +10% for no extinguisher = 148.68
  assert.equal(byKey.stock_fire, 14_868);
  // stock 1,93,090 × 0.15% = 289.64, −5% for CCTV = 275.16
  assert.equal(byKey.stock_burglary, 27_516);
  // fixtures 70,000 × 0.04% = 28.00, +10% = 30.80
  assert.equal(byKey.fixture_fire, 3_080);
  // equipment 1,40,200 × 0.06% = 84.12, +10% = 92.53
  assert.equal(byKey.equipment_fire, 9_253);
  // glass 18,000 × 0.10% = 18.00, no loading applies
  assert.equal(byKey.glass, 1_800);
  // liability is flat: ₹60 per lakh × 5 lakh
  assert.equal(byKey.public_liability, 30_000);
  // employee cover is flat: ₹90 × 2 employees
  assert.equal(byKey.employee_cover, 18_000);
});

test('the sections add up to the net premium before GST', () => {
  const quote = demoQuote();
  const sectionSum = quote.sections.reduce((sum, section) => sum + section.premiumPaise, 0);
  assert.equal(sectionSum, quote.netPremiumPaise);
});

test('the rating trace is a complete, numbered record of the premium', () => {
  const quote = demoQuote();
  assert.equal(quote.trace[0].step, 1);
  assert.equal(quote.trace.at(-1).kind, 'gross');
  assert.equal(quote.trace.at(-1).amountPaise, quote.grossPremiumPaise);
  assert.deepEqual(quote.trace.map(step => step.step), quote.trace.map((_, index) => index + 1));
  assert.ok(quote.trace.some(step => step.kind === 'gst'));
  assert.ok(quote.trace.some(step => step.kind === 'net' && step.amountPaise === quote.netPremiumPaise));
});

test('the same inputs always produce the same fingerprint and premium', () => {
  const first = demoQuote();
  const second = demoQuote();
  assert.equal(first.fingerprint, second.fingerprint);
  assert.equal(first.grossPremiumPaise, second.grossPremiumPaise);
  assert.equal(first.fingerprint.length, 64);
});

test('a different cover produces a different fingerprint', () => {
  assert.notEqual(demoQuote({ sumInsuredPct: 80 }).fingerprint, demoQuote().fingerprint);
  assert.notEqual(demoQuote({ excessPaise: 500_000 }).fingerprint, demoQuote().fingerprint);
  assert.notEqual(demoQuote({ liabilityLimitLakh: 10 }).fingerprint, demoQuote().fingerprint);
});

test('sum insured at 90% and 80% scales each rated section, and the flat sections do not move', () => {
  const at100 = demoQuote();
  const at90 = demoQuote({ sumInsuredPct: 90 });
  const at80 = demoQuote({ sumInsuredPct: 80 });

  // Below 100% the rated premium falls under the insurer's floor, so both land on the
  // minimum: ₹1,000 net plus GST.
  assert.equal(at90.grossPremiumPaise, 118_000);
  assert.equal(at80.grossPremiumPaise, 118_000);
  assert.equal(at90.minimum.applied, true);
  assert.equal(at80.minimum.applied, true);

  const flat = quote => quote.sections.filter(section => section.flat).map(section => section.premiumPaise);
  assert.deepEqual(flat(at90), flat(at100));
  assert.deepEqual(flat(at80), flat(at100));
});

test('the sum insured per section is the register section times the chosen percentage', () => {
  const register = demoRegister();
  const quote = demoQuote({ sumInsuredPct: 80 });
  const stock = quote.sections.find(section => section.key === 'stock_fire');
  assert.equal(stock.registerValuePaise, register.sections.stock);
  assert.equal(stock.sumInsuredPaise, Math.round(register.sections.stock * 0.8));
  assert.equal(quote.siByGroup.stock, stock.sumInsuredPaise);
});

test('a higher policy excess discounts the rated sections and leaves the flat ones alone', () => {
  const at2500 = demoQuote({ excessPaise: 250_000 });
  const at5000 = demoQuote({ excessPaise: 500_000 });

  assert.equal(at5000.grossPremiumPaise, 121_329);
  // The factor is a policy-level adjustment, so section premiums are untouched and
  // the discount is reported separately (the UI prints it as its own row).
  assert.deepEqual(
    at5000.sections.map(section => section.premiumPaise),
    at2500.sections.map(section => section.premiumPaise)
  );
  assert.equal(at2500.excess.discountPaise, 0);
  assert.equal(at5000.excess.ratedSubtotalPaise, 56_517);
  assert.equal(at5000.excess.discountPaise, 1_696);
  assert.equal(at5000.netPremiumPaise, 56_517 - 1_696 + 48_000);
});

test('the liability limit is charged per lakh on top of the rated sections', () => {
  const at5 = demoQuote({ liabilityLimitLakh: 5 });
  const at10 = demoQuote({ liabilityLimitLakh: 10 });
  assert.equal(at10.grossPremiumPaise - at5.grossPremiumPaise, Math.round(30_000 * 1.18));
  assert.equal(at10.totals.liabilitySumInsuredPaise, 100_000_000);
});

test('add-ons are priced only when switched on, and absent means the table default', () => {
  const withoutBurglary = demoQuote({ addons: [] });
  const withBreakdown = demoQuote({ addons: ['stock_burglary', 'equipment_breakdown'] });
  const defaulted = rate({ register: demoRegister(), options: { sumInsuredPct: 100, excessPaise: 250_000, liabilityLimitLakh: 5 }, rateTable });

  assert.equal(withoutBurglary.sections.some(section => section.key === 'stock_burglary'), false);
  // Without burglary the rated premium is ₹770.01, under the floor, so the minimum applies.
  assert.equal(withoutBurglary.grossPremiumPaise, 118_000);
  assert.equal(withoutBurglary.minimum.applied, true);
  assert.equal(withBreakdown.sections.find(section => section.key === 'equipment_breakdown').premiumPaise, 25_236);
  assert.deepEqual(defaulted.options.addons, ['stock_burglary']);
  assert.equal(defaulted.grossPremiumPaise, demoQuote().grossPremiumPaise);
});

test('employee cover is charged per head and carries no sum insured', () => {
  const quote = demoQuote();
  const employee = quote.sections.find(section => section.key === 'employee_cover');
  assert.equal(employee.heads, 2);
  assert.equal(employee.premiumPaise, 18_000);
  assert.equal(employee.sumInsuredPaise, null);
  assert.equal(employee.flat, true);
});

test('the quote totals separate property from liability', () => {
  const quote = demoQuote();
  assert.equal(quote.totals.propertySumInsuredPaise, 61_438_000); // ₹6,14,380
  assert.equal(quote.totals.liabilitySumInsuredPaise, 50_000_000); // ₹5,00,000
});

test('a section with nothing in the register is left out of the policy', () => {
  const register = demoRegister();
  register.sections.glass = 0;
  const quote = rate({ register, options: { ...DEMO_OPTIONS }, rateTable });
  assert.equal(quote.sections.some(section => section.key === 'glass'), false);
});

test('a sum insured that is not 80, 90 or 100 is refused, not rounded', () => {
  rejects({ sumInsuredPct: 75 }, /Sum insured percentage must be one of 80, 90, 100/);
  rejects({ sumInsuredPct: 'lots' }, /Sum insured percentage must be one of/);
});

test('an excess that is not on the table is refused', () => {
  rejects({ excessPaise: 123_456 }, /Policy excess must be one of/);
});

test('an unknown add-on is refused and the message lists the real ones', () => {
  rejects({ addons: ['flood'] }, /Unknown add-on "flood"\. Available add-ons: stock_burglary, equipment_breakdown/);
});

test('add-ons that are not an array are refused', () => {
  rejects({ addons: 'stock_burglary' }, /must be an array/);
});

test('a liability limit outside the table bounds is refused', () => {
  rejects({ liabilityLimitLakh: -5 }, /between ₹1 lakh and ₹100 lakh/);
  rejects({ liabilityLimitLakh: 100_000 }, /between ₹1 lakh and ₹100 lakh/);
  rejects({ liabilityLimitLakh: 'plenty' }, /between ₹1 lakh and ₹100 lakh/);
});

test('a limit inside the bounds is accepted', () => {
  assert.equal(demoQuote({ liabilityLimitLakh: 1 }).totals.liabilitySumInsuredPaise, 10_000_000);
  assert.equal(demoQuote({ liabilityLimitLakh: 100 }).totals.liabilitySumInsuredPaise, 1_000_000_000);
});


test('a premium under the insurer floor is lifted to the floor, and the trace says so', () => {
  const at80 = demoQuote({ sumInsuredPct: 80 });
  assert.equal(at80.minimum.applied, true);
  assert.equal(at80.ratedTotalPaise, 93_213); // ₹932.13, what the rates alone produce
  assert.equal(at80.minimum.premiumPaise, 100_000); // the ₹1,000 floor
  assert.equal(at80.minimum.shortfallPaise, 6_787);
  assert.equal(at80.netPremiumPaise, 100_000);

  const step = at80.trace.find(entry => entry.kind === 'minimum');
  assert.ok(step, 'the trace has a minimum premium step');
  assert.match(step.text, /below the insurer's ₹1,000\.00 floor/);

  const at100 = demoQuote();
  assert.equal(at100.trace.some(entry => entry.kind === 'minimum'), false);
});

test('the sections plus the excess discount plus the floor add up to the net premium', () => {
  for (const options of [{}, { sumInsuredPct: 80 }, { excessPaise: 500_000 }, { liabilityLimitLakh: 10 }]) {
    const quote = demoQuote(options);
    const sectionSum = quote.sections.reduce((sum, section) => sum + section.premiumPaise, 0);
    const expected = sectionSum - quote.excess.discountPaise + (quote.minimum.applied ? quote.minimum.shortfallPaise : 0);
    assert.equal(quote.netPremiumPaise, expected, JSON.stringify(options));
  }
});
