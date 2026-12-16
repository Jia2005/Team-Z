import { mulDivRound, fmtInr, clamp, sha256, canonical, finiteOrNull } from './util.mjs';
import { CATEGORIES, depreciationBp, GROUP_TO_SECTION } from './register.mjs';

/**
 * Claim reconciliation: the damage photos described by the vision step, turned into
 * money by code, line by line against the frozen register.
 *
 * Four rules govern every rupee here, and each is a separate step so a reader can
 * check them one at a time:
 *
 *   1. Match    a claim line is matched to a register line by label tokens. No match,
 *               no payment: the line is referred to a surveyor.
 *   2. Cap      you cannot claim more than the register holds.
 *   3. Value    gross loss, then depreciation by asset class and age, then salvage.
 *   4. Indemnify  the average clause per section if underinsured, capped at the sum
 *               insured, then the policy excess.
 *
 * The register line decides the asset class and therefore the section and the
 * depreciation band. The photo's own category is kept for the record and never
 * overrides the contract.
 */

const STOPWORDS = new Set(['and', 'the', 'with', 'of', 'in', 'for', 'a', 'an']);

function tokens(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(token => token.length > 1 && !STOPWORDS.has(token));
}

/**
 * Deterministic matcher. The model describes what it sees; this decides which
 * register line that maps to. Token overlap plus the register's own aliases, so a
 * claim for "chawal" finds "Rice (Indrayani)". No embeddings, no model call.
 */
export function matchItem(claimLabel, registerItems) {
  const claimTokens = tokens(claimLabel);
  if (!claimTokens.length) return { item: null, score: 0 };

  const wanted = String(claimLabel).toLowerCase();
  let best = { item: null, score: 0 };

  for (const item of registerItems) {
    if (item.category === 'other') continue; // not insurable, so never a match
    if (String(item.label).toLowerCase() === wanted) return { item, score: 1 };

    const itemTokens = new Set([...tokens(item.label), ...item.aliases.flatMap(tokens)]);
    let hits = 0;
    for (const token of claimTokens) if (itemTokens.has(token)) hits += 1;
    const score = hits / claimTokens.length;
    if (score > best.score) best = { item, score };
  }
  return best.score >= 0.5 ? best : { item: null, score: best.score };
}

/**
 * Split an integer total into integer shares that add back to exactly that total,
 * in proportion to `weights`. The last share absorbs the rounding remainder.
 */
export function apportion(total, weights) {
  const shares = new Array(weights.length).fill(0);
  if (weights.length === 0 || total === 0) return shares;

  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  if (weightSum <= 0) {
    shares[0] = total;
    return shares;
  }

  let assigned = 0;
  for (let i = 0; i < weights.length - 1; i += 1) {
    shares[i] = mulDivRound(total, weights[i], weightSum);
    assigned += shares[i];
  }
  const last = shares.length - 1;
  shares[last] = total - assigned;

  if (shares[last] < 0) {
    // Rounding overshot the total. Take it back from the largest earlier share,
    // which is always at least as large as the overshoot.
    let largest = 0;
    for (let i = 1; i < last; i += 1) if (shares[i] > shares[largest]) largest = i;
    shares[largest] += shares[last];
    shares[last] = 0;
  }
  return shares;
}

function readClaimLine(raw, index, { register, rateTable, confidenceFloorBp }) {
  const reasons = [];
  const claimedCategory = CATEGORIES.includes(raw.category) ? raw.category : 'other';

  const quantity = finiteOrNull(raw.quantity);
  if (quantity == null || quantity < 0) reasons.push('Claimed quantity was missing or negative, so it was read as 0.');
  const claimedQty = quantity == null ? 0 : clamp(Math.round(quantity), 0, 1_000_000);

  const confidence = finiteOrNull(raw.confidence);
  const confidenceBp = confidence == null ? null : clamp(Math.round(confidence * 10_000), 0, 10_000);

  const salvage = finiteOrNull(raw.salvagePct);
  const salvagePctBp = salvage == null ? 0 : clamp(Math.round(salvage * 100), 0, 10_000);
  if (salvage != null && (salvage < 0 || salvage > 100)) {
    reasons.push(`Salvage of ${salvage}% is outside 0-100%, so it was held at ${salvagePctBp / 100}%.`);
  }

  const estimate = finiteOrNull(raw.estimatedValueInr);
  const estimatedValuePaise = estimate != null && estimate >= 0 ? Math.round(estimate * 100) : null;

  const match = matchItem(raw.label, register.items);
  const category = match.item ? match.item.category : claimedCategory;
  if (match.item && claimedCategory !== match.item.category) {
    reasons.push(
      `The photos described this as ${claimedCategory}; the register holds it as ${match.item.category}, so the register's section and depreciation apply.`
    );
  }

  return {
    line: {
      id: raw.id || `cl_${index + 1}`,
      claimLabel: raw.label,
      category,
      claimedCategory,
      claimedQty,
      unit: raw.unit || (match.item ? match.item.unit : 'unit'),
      confidenceBp,
      photo: raw.photo || null,
      matchedItemId: match.item ? match.item.id : null,
      matchedLabel: match.item ? match.item.label : null,
      matchScore: Number(match.score.toFixed(3)),
      registeredQty: match.item ? match.item.quantity : null,
      allowedQty: 0,
      unitValuePaise: match.item ? match.item.unitValuePaise : 0,
      grossLossPaise: 0,
      ageMonths: match.item ? match.item.ageMonths : null,
      depreciationBp: 0,
      depreciationPaise: 0,
      salvagePctBp,
      salvagePaise: 0,
      admissiblePaise: 0,
      section: null,
      sumInsuredPaise: null,
      registerSectionValuePaise: null,
      averageFactorBp: null,
      indemnityPaise: 0,
      status: 'payable',
      reasons,
      estimatedValuePaise,
      invalid: Boolean(raw.invalid),
      invalidReason: raw.invalidReason || null,
    },
    match,
    confidenceFloorBp,
  };
}

function valueAndPlace(line, match, { register, quote, rateTable, confidenceFloorBp, peril }) {
  if (line.invalid) {
    // The provider broke its contract on this line. It is referred, never repaired.
    line.status = 'referred';
    line.reasons.push(line.invalidReason || 'The vision provider returned a line that does not fit the contract.');
    return;
  }

  if (!match.item) {
    line.status = 'referred';
    line.reasons.push(
      `No line in the pre-loss register matches "${line.claimLabel}" (best match ${line.matchScore}). Referred to a surveyor instead of paid.`
    );
    return;
  }

  if (line.confidenceBp != null && line.confidenceBp < confidenceFloorBp) {
    line.status = 'referred';
    line.reasons.push(
      `Photo evidence confidence ${(line.confidenceBp / 100).toFixed(0)}% is below the ${(confidenceFloorBp / 100).toFixed(0)}% floor. Referred to a surveyor.`
    );
  }

  line.allowedQty = Math.min(line.claimedQty, match.item.quantity);
  if (line.claimedQty > match.item.quantity) {
    if (line.status === 'payable') line.status = 'capped';
    line.reasons.push(
      `Claimed ${line.claimedQty} ${line.unit}, the register holds ${match.item.quantity} ${match.item.unit}. Capped to the register.`
    );
  }

  line.grossLossPaise = line.allowedQty * line.unitValuePaise;
  line.depreciationBp = depreciationBp(line.category, line.ageMonths, rateTable);
  line.depreciationPaise = mulDivRound(line.grossLossPaise, line.depreciationBp, 10_000);
  line.salvagePaise = mulDivRound(line.grossLossPaise, line.salvagePctBp, 10_000);
  line.admissiblePaise = Math.max(0, line.grossLossPaise - line.depreciationPaise - line.salvagePaise);

  if (line.depreciationBp) {
    line.reasons.push(`Depreciation ${(line.depreciationBp / 100).toFixed(1)}% for ${line.ageMonths} months of age.`);
  }
  if (line.salvagePaise) {
    line.reasons.push(`Salvage of ${(line.salvagePctBp / 100).toFixed(0)}% deducted, because the stock is still partly usable.`);
  }

  const sectionKey = GROUP_TO_SECTION[line.category];
  if (!sectionKey) {
    line.status = 'referred';
    line.reasons.push('This category is not covered by the shop package.');
    return;
  }

  const quoteSection = quote.sections.find(section => section.key === sectionKey);
  if (!quoteSection) {
    line.status = 'referred';
    line.reasons.push('That section is not in force on this policy.');
    return;
  }

  line.section = sectionKey;
  line.sumInsuredPaise = quoteSection.sumInsuredPaise;
  line.registerSectionValuePaise = register.sections[line.category] || 0;

  // A product exclusion is a coverage question, not a valuation one: the machine that
  // caused the fire is not covered for the fire it caused. This is referred, not
  // deducted, because only a surveyor can decide whether the loss sits under the
  // exclusion or under a covered peril.
  const exclusion = rateTable.claimRules.machineryExclusion;
  if (exclusion && exclusion.perils.includes(peril) && exclusion.categories.includes(line.category)) {
    line.status = 'referred';
    line.reasons.push(exclusion.reason);
  }
}

/** Sum the admitted lines into sections, apply the average clause, cap at the sum insured. */
function settleSections(lines, { register, quote, rateTable }) {
  const rules = rateTable.claimRules;
  const keys = [...new Set(lines.filter(line => line.section).map(line => line.section))];

  return keys.map(key => {
    const definition = rateTable.sections.find(section => section.key === key);
    const group = definition.group;
    const quoteSection = quote.sections.find(section => section.key === key);
    const sectionLines = lines.filter(line => line.section === key);
    const admissiblePaise = sectionLines.reduce((sum, line) => sum + line.admissiblePaise, 0);
    const registerValuePaise = register.sections[group] || 0;
    const sumInsuredPaise = quoteSection ? quoteSection.sumInsuredPaise : 0;
    const factorBp = registerValuePaise > 0 ? mulDivRound(sumInsuredPaise, 10_000, registerValuePaise) : 10_000;

    let indemnityPaise = rules.averageClause ? mulDivRound(admissiblePaise, factorBp, 10_000) : admissiblePaise;
    const beforeCapPaise = indemnityPaise;
    const cappedAtSumInsured = indemnityPaise > sumInsuredPaise;
    if (cappedAtSumInsured) indemnityPaise = sumInsuredPaise;

    const reasons = [];
    if (factorBp < 10_000) {
      reasons.push(
        `Average clause: ${fmtInr(sumInsuredPaise)} insured against ${fmtInr(registerValuePaise)} at risk, so ${(factorBp / 100).toFixed(0)}% of the admissible loss is paid.`
      );
    }
    if (cappedAtSumInsured) {
      reasons.push(`Capped at the section sum insured of ${fmtInr(sumInsuredPaise)} (the loss before the cap was ${fmtInr(beforeCapPaise)}).`);
    }

    return {
      key, label: definition.label, group,
      registerValuePaise, sumInsuredPaise, factorBp,
      admissiblePaise, indemnityPaise, cappedAtSumInsured, reasons,
      lineCount: sectionLines.length,
    };
  });
}

/** Hand each section's indemnity back to its lines, pro rata to their admissible loss. */
function apportionToLines(lines, sections) {
  for (const section of sections) {
    // Only admitted lines share the indemnity. A line referred to a surveyor keeps
    // its section for display but is never paid, so it must not take a share.
    const sectionLines = lines.filter(line => line.section === section.key && line.status !== 'referred');
    const shares = apportion(section.indemnityPaise, sectionLines.map(line => line.admissiblePaise));
    sectionLines.forEach((line, index) => {
      line.indemnityPaise = shares[index];
      line.averageFactorBp = section.factorBp;
      line.sumInsuredPaise = section.sumInsuredPaise;
      line.registerSectionValuePaise = section.registerValuePaise;
    });
    if (section.factorBp < 10_000 && sectionLines.length) {
      sectionLines[0].reasons.push(section.reasons[0]);
    }
  }
}

export function reconcile({ register, quote, claimLines, rateTable, peril = 'other' }) {
  const confidenceFloorBp = rateTable.claimRules.surveyorReferralConfidenceBp;
  const context = { register, quote, rateTable, confidenceFloorBp, peril };

  const lines = claimLines.map((raw, index) => {
    const { line, match } = readClaimLine(raw, index, context);
    valueAndPlace(line, match, context);
    if (line.status === 'referred') {
      line.admissiblePaise = 0;
      line.indemnityPaise = 0;
    }
    return line;
  });

  const admitted = lines.filter(line => line.status !== 'referred');
  const referred = lines.filter(line => line.status === 'referred');
  const sections = settleSections(admitted, context);
  apportionToLines(lines, sections);

  const indemnityBeforeExcessPaise = sections.reduce((sum, section) => sum + section.indemnityPaise, 0);
  const pctExcessPaise = mulDivRound(indemnityBeforeExcessPaise, rateTable.claimRules.excessPctBp, 10_000);
  const excessPaise = Math.max(quote.excess.paise, pctExcessPaise);
  const netPayablePaise = Math.max(0, indemnityBeforeExcessPaise - excessPaise);

  const summary = {
    claimedLines: lines.length,
    paidLines: admitted.length,
    referredLines: referred.length,
    grossLossPaise: admitted.reduce((sum, line) => sum + line.grossLossPaise, 0),
    depreciationPaise: admitted.reduce((sum, line) => sum + line.depreciationPaise, 0),
    salvagePaise: admitted.reduce((sum, line) => sum + line.salvagePaise, 0),
    admissiblePaise: admitted.reduce((sum, line) => sum + line.admissiblePaise, 0),
    indemnityBeforeExcessPaise,
    excessPaise,
    excessBasis:
      pctExcessPaise > quote.excess.paise
        ? `${(rateTable.claimRules.excessPctBp / 100).toFixed(0)}% of the indemnity before excess (${fmtInr(pctExcessPaise)}) beats the ${quote.excess.label} policy excess`
        : `Policy excess ${quote.excess.label}`,
    netPayablePaise,
    referredEstimatedPaise: referred.reduce(
      (sum, line) => sum + (line.estimatedValuePaise != null ? line.estimatedValuePaise : line.claimedQty * line.unitValuePaise),
      0
    ),
    averageClauseApplied: sections.some(section => section.factorBp < 10_000),
  };

  return {
    at: new Date().toISOString(),
    lines,
    sections,
    summary,
    digest: settlementDigest({ quote, register, summary, lines }),
  };
}

/**
 * A fingerprint of the settlement an approver is looking at. The approval record
 * stores it, and the claim pack refuses to describe itself as approved if the
 * settlement has moved since.
 */
export function settlementDigest({ quote, register, summary, lines }) {
  return sha256(
    canonical({
      quote: quote.fingerprint,
      register: register.hash,
      net: summary.netPayablePaise,
      indemnity: summary.indemnityBeforeExcessPaise,
      excess: summary.excessPaise,
      lines: lines.map(line => [line.claimLabel, line.allowedQty, line.admissiblePaise, line.indemnityPaise, line.status]),
    })
  );
}
