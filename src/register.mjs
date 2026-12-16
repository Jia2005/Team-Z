import { canonical, newId, paiseFromInr, sha256, clamp, finiteOrNull } from './util.mjs';

/** The five buckets a register line can fall into. Only four of them are insurable. */
export const CATEGORIES = ['stock', 'fixture', 'equipment', 'glass', 'other'];

/** Register category -> rate-table section key. `other` has no section and is never insured. */
export const GROUP_TO_SECTION = {
  stock: 'stock_fire',
  fixture: 'fixture_fire',
  equipment: 'equipment_fire',
  glass: 'glass',
};

const UNIT_DEFAULT = { stock: 'kg', fixture: 'unit', equipment: 'unit', glass: 'unit', other: 'lot' };

const MAX_QUANTITY = 1_000_000;
const MAX_UNIT_VALUE_PAISE = 1_000_000_000; // ₹1 crore for one unit

/** Normalise one vision or owner item into the canonical register line. */
export function normaliseItem(raw, { source = 'vision' } = {}) {
  const category = CATEGORIES.includes(raw.category) ? raw.category : 'other';
  const quantity = clamp(Math.round(finiteOrNull(raw.quantity) ?? 0), 0, MAX_QUANTITY);
  const unitValuePaise = clamp(
    raw.unitValuePaise != null ? Math.round(finiteOrNull(raw.unitValuePaise) ?? 0) : paiseFromInr(raw.unitValueInr),
    0,
    MAX_UNIT_VALUE_PAISE
  );
  const ageMonths = raw.ageMonths == null ? null : clamp(Math.round(finiteOrNull(raw.ageMonths) ?? 0), 0, 600);
  const aliases = Array.isArray(raw.aliases)
    ? raw.aliases.map(a => String(a).toLowerCase().trim()).filter(Boolean).slice(0, 12)
    : [];
  return {
    id: raw.id || newId('item'),
    label: String(raw.label || 'Unlabelled item').trim().slice(0, 90),
    category,
    quantity,
    unit: String(raw.unit || UNIT_DEFAULT[category]).slice(0, 12),
    unitValuePaise,
    valuePaise: quantity * unitValuePaise,
    confidence: raw.confidence == null ? null : clamp(finiteOrNull(raw.confidence) ?? 0, 0, 1),
    ageMonths,
    aliases,
    source: raw.source || source,
    editedByOwner: Boolean(raw.editedByOwner),
    // Affirmation is per line and separate from editing: a line the merchant ticked is
    // not the same as a line he changed, and neither is the same as one he never saw.
    affirmedAt: raw.affirmedAt || null,
    affirmedBy: raw.affirmedBy || null,
  };
}

/**
 * Build the register from raw items and hash it.
 *
 * The hash commits to exactly the fields that decide money: the shop facts that
 * drive loadings, and each line's label, category, quantity, unit, unit value and
 * age. Editing anything else (a confidence, an alias, the owner's display order)
 * does not move the hash, because nothing about the price or the payout changes.
 */
export function buildRegister(shop, rawItems) {
  const items = rawItems.map(raw => normaliseItem(raw));

  const sections = { stock: 0, fixture: 0, equipment: 0, glass: 0, other: 0 };
  const counts = { stock: 0, fixture: 0, equipment: 0, glass: 0, other: 0 };
  for (const item of items) {
    sections[item.category] += item.valuePaise;
    counts[item.category] += 1;
  }

  const totalValuePaise = items.reduce((sum, item) => sum + item.valuePaise, 0);
  const insurableValuePaise = totalValuePaise - sections.other;

  const hash = sha256(
    canonical({
      shop: {
        name: shop.name,
        address: shop.address,
        hasShutter: shop.hasShutter,
        hasCCTV: shop.hasCCTV,
        hasFireExtinguisher: shop.hasFireExtinguisher,
        buildingAgeYears: shop.buildingAgeYears,
        employees: shop.employees,
      },
      items: items.map(item => ({
        label: item.label,
        category: item.category,
        quantity: item.quantity,
        unit: item.unit,
        unitValuePaise: item.unitValuePaise,
        ageMonths: item.ageMonths,
      })),
    })
  );

  return { shop, items, sections, counts, totalValuePaise, insurableValuePaise, hash, lockedAt: null };
}

/**
 * Which loadings and discounts the shop facts trigger. Pure table lookup: the rules
 * live in data/rate-table.json, not in this file.
 */
export function applyShopFactors(shop, rateTable) {
  const out = [];
  for (const loading of rateTable.loadings) {
    const hit =
      (loading.key === 'no_fire_extinguisher' && !shop.hasFireExtinguisher) ||
      (loading.key === 'building_age_over_20' && Number(shop.buildingAgeYears) > 20) ||
      (loading.key === 'no_shutter' && !shop.hasShutter) ||
      (loading.key === 'cctv_installed' && Boolean(shop.hasCCTV));
    if (hit) {
      out.push({ key: loading.key, label: loading.label, factorBp: loading.factorBp, appliesTo: loading.appliesTo });
    }
  }
  return out;
}

/** Depreciation in basis points for an asset class and age, from the rate table's bands. */
export function depreciationBp(category, ageMonths, rateTable) {
  const bands = rateTable.depreciation[category] || rateTable.depreciation.other;
  const age = Number(ageMonths) || 0;
  for (const band of bands) {
    if (band.maxAgeMonths == null || age <= band.maxAgeMonths) return band.bp;
  }
  return bands[bands.length - 1].bp;
}
