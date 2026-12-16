import { roundDiv, mulDivRound, canonical, sha256, fmtInr } from './util.mjs';
import { applyShopFactors } from './register.mjs';
import { badRequest } from './errors.mjs';

/**
 * Deterministic rating engine.
 *
 * No model call, no randomness, no floating-point money. Every amount is integer
 * paise, every rate is basis points, and `trace` records each step so the premium
 * on screen can be re-derived by hand.
 *
 * The engine reads three things: the register (values and shop facts), the cover
 * options (sum insured percentage, add-ons, excess, liability limit), and the
 * versioned rate table. It never reads the vision output.
 */

/** Absent means "use the documented default". Present but out of range is rejected, never substituted. */
function pickOneOf(name, raw, allowed, fallback) {
  if (raw == null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || !allowed.includes(n)) {
    throw badRequest(`${name} must be one of ${allowed.join(', ')}. Got ${JSON.stringify(raw)}.`);
  }
  return n;
}

function pickAddons(rateTable, raw) {
  if (raw != null && !Array.isArray(raw)) {
    throw badRequest('"addons" must be an array of add-on keys, for example ["stock_burglary"].');
  }
  const optional = rateTable.sections.filter(section => !section.required);
  if (raw == null) {
    // Nothing was asked for, so apply the table's own defaults.
    return new Set(optional.filter(section => section.defaultOn).map(section => section.key));
  }
  const addons = new Set(raw);
  for (const key of addons) {
    if (!optional.some(section => section.key === key)) {
      const available = optional.map(section => section.key);
      throw badRequest(`Unknown add-on "${key}". Available add-ons: ${available.join(', ') || 'none'}.`);
    }
  }
  return addons;
}

function pickExcess(rateTable, raw) {
  if (raw == null || raw === '') return rateTable.excessOptions[0];
  const wanted = Number(raw);
  const found = Number.isFinite(wanted) ? rateTable.excessOptions.find(option => option.paise === wanted) : undefined;
  if (!found) {
    const options = rateTable.excessOptions.map(option => `${option.label} (${option.paise} paise)`).join(', ');
    throw badRequest(`Policy excess must be one of ${options}. Got ${JSON.stringify(raw)}.`);
  }
  return found;
}

function pickLiabilityLimitLakh(rateTable, raw) {
  const definition = rateTable.sections.find(section => section.key === 'public_liability');
  const min = Number(definition?.minLimitLakh ?? 1);
  const max = Number(definition?.maxLimitLakh ?? 100);
  if (raw == null || raw === '') return Number(definition?.defaultLimitLakh ?? min);

  const lakh = Number(raw);
  if (!Number.isFinite(lakh) || lakh < min || lakh > max) {
    throw badRequest(`Public liability limit must be a number between ₹${min} lakh and ₹${max} lakh. Got ${JSON.stringify(raw)}.`);
  }
  return lakh;
}

function flatSection(def, liabilityLimitLakh) {
  const premiumPaise = def.flatPerLakhPaise * liabilityLimitLakh;
  return {
    section: {
      key: def.key, label: def.label, group: def.group, flat: true,
      registerValuePaise: null, sumInsuredPaise: liabilityLimitLakh * 10_000_000, rateBp: null,
      basePremiumPaise: premiumPaise, factors: [], premiumPaise,
    },
    traceText: `${def.label}: ₹${liabilityLimitLakh} lakh limit × ${fmtInr(def.flatPerLakhPaise)} per lakh`,
  };
}

function perHeadSection(def, employees) {
  const heads = Number(employees) || 0;
  const premiumPaise = def.perHeadPaise * heads;
  return {
    section: {
      key: def.key, label: def.label, group: def.group, flat: true, heads,
      registerValuePaise: null, sumInsuredPaise: null, rateBp: null,
      basePremiumPaise: premiumPaise, factors: [], premiumPaise,
    },
    traceText: `${def.label}: ${heads} employee${heads === 1 ? '' : 's'} × ${fmtInr(def.perHeadPaise)}`,
  };
}

export function rate({ register, options = {}, rateTable }) {
  const sumInsuredPct = pickOneOf('Sum insured percentage', options.sumInsuredPct, [80, 90, 100], 100);
  const addons = pickAddons(rateTable, options.addons);
  const excess = pickExcess(rateTable, options.excessPaise);
  const liabilityLimitLakh = pickLiabilityLimitLakh(rateTable, options.liabilityLimitLakh);
  const factors = applyShopFactors(register.shop, rateTable);

  const sections = [];
  const trace = [];
  const step = (kind, text, amountPaise) => trace.push({ step: trace.length + 1, kind, text, amountPaise });

  for (const def of rateTable.sections) {
    const inForce = def.required || addons.has(def.key);
    if (!inForce) continue;

    if (def.flatPerLakhPaise) {
      const { section, traceText } = flatSection(def, liabilityLimitLakh);
      sections.push(section);
      step('flat', traceText, section.premiumPaise);
      continue;
    }

    if (def.perHeadPaise) {
      const { section, traceText } = perHeadSection(def, register.shop.employees);
      sections.push(section);
      step('flat', traceText, section.premiumPaise);
      continue;
    }

    const registerValuePaise = register.sections[def.group] || 0;
    if (registerValuePaise <= 0) continue; // nothing in this group to insure

    const sumInsuredPaise = mulDivRound(registerValuePaise, sumInsuredPct, 100);
    const basePremiumPaise = mulDivRound(sumInsuredPaise, def.rateBp, 10_000);
    let premiumPaise = basePremiumPaise;
    step('rate', `${def.label}: sum insured ${fmtInr(sumInsuredPaise)} × ${(def.rateBp / 100).toFixed(2)}%`, premiumPaise);

    const sectionFactors = [];
    for (const factor of factors) {
      if (!factor.appliesTo.includes(def.key)) continue;
      premiumPaise = mulDivRound(premiumPaise, factor.factorBp, 10_000);
      sectionFactors.push({ key: factor.key, label: factor.label, factorBp: factor.factorBp });
      const sign = factor.factorBp >= 10_000 ? '+' : '';
      step('factor', `${def.label} — ${factor.label} (${sign}${((factor.factorBp - 10_000) / 100).toFixed(2)}%)`, premiumPaise);
    }

    sections.push({
      key: def.key, label: def.label, group: def.group, flat: false,
      registerValuePaise, sumInsuredPaise, rateBp: def.rateBp,
      basePremiumPaise, factors: sectionFactors, premiumPaise,
    });
  }

  const rateBasedSubtotal = sections.filter(section => !section.flat).reduce((sum, section) => sum + section.premiumPaise, 0);
  const afterExcess = mulDivRound(rateBasedSubtotal, excess.factorBp, 10_000);
  const flatSubtotal = sections.filter(section => section.flat).reduce((sum, section) => sum + section.premiumPaise, 0);
  const ratedTotalPaise = afterExcess + flatSubtotal;

  if (excess.factorBp !== 10_000) {
    step('excess', `Policy excess ${excess.label} (${((excess.factorBp - 10_000) / 100).toFixed(2)}% on rated sections)`, afterExcess);
  }

  // A shop this small is quoted at the insurer's minimum premium, not at a straight
  // percentage of sum insured: the rated premium is a few hundred rupees and no insurer
  // writes a policy for that. The floor is in the rate table, and the trace says when
  // it applies, because a table of sections that does not add up to the net premium is
  // a table nobody can check.
  const minimumPremiumPaise = Number(rateTable.minimumPremiumPaise) || 0;
  const minimumApplied = ratedTotalPaise < minimumPremiumPaise;
  const netPremiumPaise = minimumApplied ? minimumPremiumPaise : ratedTotalPaise;
  if (minimumApplied) {
    step(
      'minimum',
      `Minimum premium: the rated premium of ${fmtInr(ratedTotalPaise)} is below the insurer's ${fmtInr(minimumPremiumPaise)} floor`,
      netPremiumPaise
    );
  }
  step('net', 'Net premium', netPremiumPaise);

  const gstPaise = mulDivRound(netPremiumPaise, rateTable.gstBp, 10_000);
  step('gst', `GST at ${(rateTable.gstBp / 100).toFixed(0)}%`, gstPaise);

  const grossPremiumPaise = netPremiumPaise + gstPaise;
  step('gross', 'Gross premium payable', grossPremiumPaise);

  const monthlyPaise = roundDiv(grossPremiumPaise, 12);

  const siByGroup = {};
  for (const section of sections) {
    if (section.flat || !section.group) continue;
    siByGroup[section.group] = section.sumInsuredPaise;
  }

  const totals = {
    propertySumInsuredPaise: sections.filter(section => section.group).reduce((sum, section) => sum + (section.sumInsuredPaise || 0), 0),
    liabilitySumInsuredPaise: sections.filter(section => section.key === 'public_liability').reduce((sum, section) => sum + (section.sumInsuredPaise || 0), 0),
  };

  const quote = {
    at: new Date().toISOString(),
    rateTableVersion: rateTable.version,
    options: {
      sumInsuredPct,
      addons: [...addons],
      excessPaise: excess.paise,
      excessLabel: excess.label,
      liabilityLimitLakh,
    },
    registerHash: register.hash,
    sections,
    siByGroup,
    totals,
    // The excess factor applies to the rated sections as a whole, not to each section,
    // so the UI and the pack can show the discount as its own line instead of leaving
    // the section column that does not add up to the net premium.
    excess: {
      paise: excess.paise,
      label: excess.label,
      factorBp: excess.factorBp,
      ratedSubtotalPaise: rateBasedSubtotal,
      discountPaise: rateBasedSubtotal - afterExcess,
    },
    netPremiumPaise,
    ratedTotalPaise,
    minimum: { applied: minimumApplied, premiumPaise: minimumPremiumPaise, shortfallPaise: Math.max(0, minimumPremiumPaise - ratedTotalPaise) },
    gstPaise,
    grossPremiumPaise,
    monthlyPaise,
    trace,
  };

  quote.fingerprint = sha256(
    canonical({
      v: rateTable.version,
      registerHash: register.hash,
      options: quote.options,
      sections: sections.map(section => ({ key: section.key, si: section.sumInsuredPaise, premium: section.premiumPaise })),
      gross: quote.grossPremiumPaise,
    })
  );

  return quote;
}
