import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegister, normaliseItem, applyShopFactors, depreciationBp, GROUP_TO_SECTION } from '../src/register.mjs';
import { demoWalkthrough, demoRegister, rateTable } from './fixtures.mjs';

test('the seeded shop produces 23 register lines worth ₹4,21,290', () => {
  const register = demoRegister();
  assert.equal(register.items.length, 23);
  assert.equal(register.insurableValuePaise, 42_129_000);
});

test('each section total is the sum of its lines', () => {
  const register = demoRegister();
  assert.deepEqual(register.sections, {
    stock: 19_309_000,
    fixture: 7_000_000,
    equipment: 14_020_000,
    glass: 1_800_000,
    other: 0,
  });
  assert.equal(register.sections.stock + register.sections.fixture + register.sections.equipment + register.sections.glass, register.insurableValuePaise);
});

test('a line is worth quantity times unit value', () => {
  const register = demoRegister();
  for (const item of register.items) assert.equal(item.valuePaise, item.quantity * item.unitValuePaise);
});

test('the register hash is a 64-character hex digest, stable across rebuilds', () => {
  const first = demoRegister();
  const second = buildRegister(demoWalkthrough.shop, demoWalkthrough.items);
  assert.match(first.hash, /^[0-9a-f]{64}$/);
  assert.equal(first.hash, second.hash);
});

test('changing a quantity moves the register hash', () => {
  const items = demoWalkthrough.items.map(item => ({ ...item }));
  const before = buildRegister(demoWalkthrough.shop, items).hash;
  items[0].quantity += 1;
  assert.notEqual(buildRegister(demoWalkthrough.shop, items).hash, before);
});

test('changing a confidence or an alias does not move the register hash', () => {
  const base = buildRegister(demoWalkthrough.shop, demoWalkthrough.items).hash;
  const touched = demoWalkthrough.items.map((item, index) =>
    index === 0 ? { ...item, confidence: 0.1, aliases: ['something else'] } : item
  );
  assert.equal(buildRegister(demoWalkthrough.shop, touched).hash, base);
});

test('an unknown category becomes other, which is not insurable', () => {
  const item = normaliseItem({ label: 'Mystery box', category: 'livestock', quantity: 2, unitValueInr: 500 });
  assert.equal(item.category, 'other');
  const register = buildRegister({}, [item]);
  assert.equal(register.sections.other, 100_000);
  assert.equal(register.insurableValuePaise, 0);
});

test('a negative quantity is clamped to zero rather than producing a negative value', () => {
  const item = normaliseItem({ label: 'Rice', category: 'stock', quantity: -50, unitValueInr: 45 });
  assert.equal(item.quantity, 0);
  assert.equal(item.valuePaise, 0);
});

test('shop facts trigger exactly the loadings the rate table lists for them', () => {
  const shop = { hasFireExtinguisher: false, buildingAgeYears: 18, hasShutter: true, hasCCTV: true };
  const factors = applyShopFactors(shop, rateTable);
  assert.deepEqual(factors.map(f => f.key).sort(), ['cctv_installed', 'no_fire_extinguisher']);
  assert.equal(factors.find(f => f.key === 'no_fire_extinguisher').factorBp, 11000);
  assert.equal(factors.find(f => f.key === 'cctv_installed').factorBp, 9500);
});

test('a shop over 20 years old and without a shutter picks up both extra loadings', () => {
  const shop = { hasFireExtinguisher: true, buildingAgeYears: 25, hasShutter: false, hasCCTV: false };
  assert.deepEqual(applyShopFactors(shop, rateTable).map(f => f.key).sort(), ['building_age_over_20', 'no_shutter']);
});

test('depreciation follows the band the age falls in', () => {
  assert.equal(depreciationBp('stock', 40, rateTable), 0);
  assert.equal(depreciationBp('fixture', 12, rateTable), 0);
  assert.equal(depreciationBp('fixture', 13, rateTable), 1500);
  assert.equal(depreciationBp('fixture', 40, rateTable), 2500);
  assert.equal(depreciationBp('equipment', 30, rateTable), 2000);
  assert.equal(depreciationBp('equipment', 60, rateTable), 3500);
  assert.equal(depreciationBp('glass', 40, rateTable), 0);
});

test('every register category that is insurable maps to a rate-table section', () => {
  for (const [category, section] of Object.entries(GROUP_TO_SECTION)) {
    assert.ok(rateTable.sections.some(candidate => candidate.key === section), `${category} -> ${section}`);
  }
  assert.equal(GROUP_TO_SECTION.other, undefined);
});
