import fs from 'node:fs';
import { CATEGORIES } from './register.mjs';

/** The perils a claim can name. Anything else is `other` and decides nothing. */
export const PERILS = ['fire', 'electrical_short_circuit', 'burglary', 'flood', 'storm', 'other'];

/**
 * Load and validate the rate table before the server starts listening.
 *
 * The table is data, so a typo in it is silent: a missing `group` would quietly
 * drop a section, a bad band would quietly overpay a claim. Validating once at
 * startup turns that into a sentence on the console instead of a wrong number on
 * a claim.
 */
export function loadRateTable(file) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Rate table ${file} could not be read: ${err.message}`);
  }
  return assertRateTable(raw);
}

export function assertRateTable(table) {
  const label = `Rate table ${table && table.version ? table.version : '(no version)'}`;
  const fail = message => {
    throw new Error(`${label}: ${message}`);
  };
  const isInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;

  if (!table || typeof table !== 'object') fail('is not an object.');
  if (typeof table.version !== 'string' || !table.version.trim()) fail('needs a non-empty "version" string.');
  if (!isInt(table.gstBp, 0, 10_000)) fail(`"gstBp" must be an integer between 0 and 10000, got ${JSON.stringify(table.gstBp)}.`);
  if (table.minimumPremiumPaise != null && !isInt(table.minimumPremiumPaise, 0, 1_000_000_000)) {
    fail('"minimumPremiumPaise" must be a non-negative integer number of paise.');
  }

  if (!Array.isArray(table.sections) || table.sections.length === 0) fail('needs a non-empty "sections" array.');
  const sectionKeys = new Set();
  for (const section of table.sections) {
    if (!section || typeof section.key !== 'string' || !section.key) fail('every section needs a string "key".');
    if (sectionKeys.has(section.key)) fail(`section key "${section.key}" appears twice.`);
    sectionKeys.add(section.key);
    if (typeof section.label !== 'string' || !section.label) fail(`section "${section.key}" needs a "label".`);
    if (typeof section.required !== 'boolean') fail(`section "${section.key}" must declare "required": true or false.`);

    const bases = ['rateBp', 'flatPerLakhPaise', 'perHeadPaise'].filter(k => section[k] != null);
    if (bases.length !== 1) {
      fail(`section "${section.key}" must declare exactly one of rateBp, flatPerLakhPaise or perHeadPaise (found ${bases.join(', ') || 'none'}).`);
    }
    if (bases[0] === 'rateBp') {
      if (!isInt(section.rateBp, 0, 10_000)) fail(`section "${section.key}" rateBp must be an integer 0-10000.`);
      if (!(section.group in { stock: 1, fixture: 1, equipment: 1, glass: 1 })) {
        fail(`rated section "${section.key}" needs a "group" of stock, fixture, equipment or glass.`);
      }
    } else {
      if (section.group != null) fail(`flat section "${section.key}" must not declare a "group".`);
      if (!isInt(section[bases[0]], 0, 100_000_000)) fail(`section "${section.key}" ${bases[0]} must be a non-negative integer.`);
    }
    if (!section.required && typeof section.defaultOn !== 'boolean') {
      fail(`optional section "${section.key}" must declare "defaultOn": true or false.`);
    }
    if (section.required && section.defaultOn) fail(`section "${section.key}" is required, so "defaultOn" does not apply.`);
  }

  if (!Array.isArray(table.loadings)) fail('needs a "loadings" array.');
  for (const loading of table.loadings) {
    if (typeof loading.key !== 'string' || !loading.key) fail('every loading needs a string "key".');
    if (typeof loading.label !== 'string' || !loading.label) fail(`loading "${loading.key}" needs a "label".`);
    if (!isInt(loading.factorBp, 1, 100_000)) fail(`loading "${loading.key}" factorBp must be a positive integer.`);
    if (!Array.isArray(loading.appliesTo) || loading.appliesTo.length === 0) {
      fail(`loading "${loading.key}" needs a non-empty "appliesTo" array.`);
    }
    for (const key of loading.appliesTo) {
      if (!sectionKeys.has(key)) fail(`loading "${loading.key}" applies to unknown section "${key}".`);
    }
  }

  if (!Array.isArray(table.excessOptions) || table.excessOptions.length === 0) fail('needs a non-empty "excessOptions" array.');
  let previousPaise = -1;
  for (const option of table.excessOptions) {
    if (!isInt(option.paise, 0, 1_000_000_000)) fail(`excess option ${JSON.stringify(option.label)} needs integer paise.`);
    if (option.paise <= previousPaise) fail('excessOptions must be ordered by increasing paise.');
    previousPaise = option.paise;
    if (typeof option.label !== 'string' || !option.label) fail(`excess option at ${option.paise} paise needs a "label".`);
    if (!isInt(option.factorBp, 1, 100_000)) fail(`excess option "${option.label}" factorBp must be a positive integer.`);
  }

  if (!table.depreciation || typeof table.depreciation !== 'object') fail('needs a "depreciation" object.');
  for (const category of CATEGORIES) {
    const bands = table.depreciation[category];
    if (!Array.isArray(bands) || bands.length === 0) fail(`needs depreciation bands for category "${category}".`);
    let previousAge = -1;
    bands.forEach((band, index) => {
      if (!isInt(band.bp, 0, 10_000)) fail(`depreciation band ${index} for "${category}" needs bp 0-10000.`);
      const last = index === bands.length - 1;
      if (last && band.maxAgeMonths != null) fail(`the last depreciation band for "${category}" must have "maxAgeMonths": null.`);
      if (!last && !isInt(band.maxAgeMonths, 0, 100_000)) fail(`depreciation band ${index} for "${category}" needs an integer maxAgeMonths.`);
      if (!last && band.maxAgeMonths <= previousAge) fail(`depreciation bands for "${category}" must be ordered by increasing maxAgeMonths.`);
      previousAge = band.maxAgeMonths ?? previousAge;
    });
  }

  const rules = table.claimRules;
  if (!rules || typeof rules !== 'object') fail('needs a "claimRules" object.');
  if (!isInt(rules.excessPctBp, 0, 10_000)) fail('"claimRules.excessPctBp" must be an integer 0-10000.');
  if (!isInt(rules.surveyorReferralConfidenceBp, 0, 10_000)) fail('"claimRules.surveyorReferralConfidenceBp" must be an integer 0-10000.');
  if (typeof rules.averageClause !== 'boolean') fail('"claimRules.averageClause" must be true or false.');

  const exclusion = rules.machineryExclusion;
  if (exclusion != null) {
    if (!Array.isArray(exclusion.perils) || exclusion.perils.length === 0) fail('"claimRules.machineryExclusion.perils" must be a non-empty array.');
    if (!Array.isArray(exclusion.categories) || exclusion.categories.length === 0) fail('"claimRules.machineryExclusion.categories" must be a non-empty array.');
    for (const peril of exclusion.perils) {
      if (!PERILS.includes(peril)) fail(`"claimRules.machineryExclusion" names an unknown peril "${peril}".`);
    }
    for (const category of exclusion.categories) {
      if (!CATEGORIES.includes(category)) fail(`"claimRules.machineryExclusion" names an unknown category "${category}".`);
    }
    if (typeof exclusion.reason !== 'string' || !exclusion.reason) fail('"claimRules.machineryExclusion.reason" must explain the exclusion in words.');
  }

  return table;
}
