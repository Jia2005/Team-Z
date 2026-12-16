import { fmtInr } from './util.mjs';
import { conflict } from './errors.mjs';
import { settlementDigest } from './claim.mjs';

/**
 * The claim pack: the document a claims officer, a surveyor or an ombudsman reads.
 *
 * Everything in it is read from the session, which was written by deterministic
 * code. The one thing it refuses to do is describe a claim as approved when the
 * settlement has moved since it was approved.
 */

export function assertApprovalMatchesSettlement(session) {
  const approval = session.approval;
  const settlement = session.claim?.reconciliation;
  if (!approval) return;
  if (!settlement) {
    throw conflict('The claim was approved, but its reconciliation is gone. Start a new session.');
  }
  // Recomputed from the settlement as it stands now, not trusted from the record.
  const current = settlementDigest({
    quote: session.quote,
    register: session.register,
    summary: settlement.summary,
    lines: settlement.lines,
  });
  if (current !== settlement.digest || current !== approval.settlementDigest) {
    throw conflict(
      'This settlement changed after it was approved, so the approval no longer applies. Reconcile and approve again.'
    );
  }
}

/** A markdown table cell or bullet that a label cannot break out of. */
const cell = value =>
  String(value == null ? '' : value)
    .replace(/\s+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();

export function buildPack(session) {
  assertApprovalMatchesSettlement(session);

  const { shop } = session.register;
  const quote = session.quote;
  const settlement = session.claim.reconciliation;
  const summary = settlement.summary;
  const money = fmtInr;
  const lines = [];

  lines.push(`# Claim pack — ${shop.name}`);
  lines.push('');
  lines.push(`Policy: shop package ${quote.rateTableVersion} · quote fingerprint \`${quote.fingerprint.slice(0, 16)}\``);
  lines.push(
    `Pre-loss register: ${session.register.items.length} lines, ${money(session.register.insurableValuePaise)} insured value, register hash \`${session.register.hash.slice(0, 16)}\``
  );
  lines.push(
    `Sum insured in force: ${money(quote.totals.propertySumInsuredPaise)} on shop property, plus ${money(quote.totals.liabilitySumInsuredPaise)} public liability`
  );
  lines.push('');

  lines.push('## Loss');
  const event = session.claim.event;
  lines.push(`${cell(event.type)} on ${cell(event.date) || 'an unrecorded date'} at ${cell(event.time) || 'an unrecorded time'}. ${cell(event.description)}`.trim());
  lines.push('');

  lines.push('## Line-by-line reconciliation');
  lines.push('');
  lines.push('| # | Claimed | In register | Allowed | Gross | Dep. | Salvage | Admissible | Indemnity | Status |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|');
  settlement.lines.forEach((line, index) => {
    const inRegister = line.matchedLabel ? `${cell(line.matchedLabel)} — ${line.registeredQty} ${cell(line.unit)}` : 'not found';
    lines.push(
      `| ${index + 1} | ${cell(line.claimLabel)} — ${line.claimedQty} ${cell(line.unit)} | ${inRegister} | ${line.allowedQty} | ${money(line.grossLossPaise)} | ${money(line.depreciationPaise)} | ${money(line.salvagePaise)} | ${money(line.admissiblePaise)} | ${money(line.indemnityPaise)} | ${line.status} |`
    );
  });
  lines.push('');

  lines.push('## Settlement');
  lines.push('');
  lines.push(`- Gross loss on admitted lines: ${money(summary.grossLossPaise)}`);
  lines.push(`- Depreciation: −${money(summary.depreciationPaise)}`);
  lines.push(`- Salvage: −${money(summary.salvagePaise)}`);
  lines.push(`- Admissible loss: ${money(summary.admissiblePaise)}`);
  for (const section of settlement.sections) {
    for (const reason of section.reasons) lines.push(`- ${section.label}: ${reason}`);
  }
  lines.push(`- Indemnity before excess: ${money(summary.indemnityBeforeExcessPaise)}`);
  lines.push(`- Less policy excess: −${money(summary.excessPaise)} (${summary.excessBasis})`);
  lines.push(`- **Net payable: ${money(summary.netPayablePaise)}**`);
  lines.push('');
  lines.push(
    `Admitted lines: ${summary.paidLines} of ${summary.claimedLines}. Referred: ${summary.referredLines} (${money(summary.referredEstimatedPaise)} estimated, not paid here).`
  );
  lines.push('');

  if (summary.referredLines) {
    lines.push('## Referred to a surveyor (not paid by this pack)');
    lines.push('');
    for (const line of settlement.lines.filter(item => item.status === 'referred')) {
      const estimate = line.estimatedValuePaise != null ? line.estimatedValuePaise : line.claimedQty * line.unitValuePaise;
      lines.push(`- ${cell(line.claimLabel)} (${line.claimedQty} ${cell(line.unit)}), estimated ${money(estimate)} — ${cell(line.reasons.join(' '))}`);
    }
    lines.push('');
  }

  lines.push('## Evidence and trail');
  lines.push('');
  const consent = session.consent;
  lines.push(`- Consent: ${cell(consent.name)}, ${consent.language.toUpperCase()}, ${consent.at} (notice ${cell(consent.noticeVersion)}, text hash \`${consent.textHash.slice(0, 16)}\`)`);
  const walkthrough = session.walkthrough;
  lines.push(
    `- Walkthrough evidence: ${walkthrough.photos.length} photos, extracted by ${walkthrough.provider}${walkthrough.model ? `/${walkthrough.model}` : ''}`
  );
  lines.push(`- Claim evidence: ${session.claim.photos.length} photos`);
  lines.push(`- Audit entries: ${session.audit.length}, chain head \`${session.audit[session.audit.length - 1].hash.slice(0, 16)}\``);
  lines.push(`- Settlement digest: \`${settlement.digest.slice(0, 16)}\``);
  if (session.approval) {
    const note = session.approval.note ? ` — "${session.approval.note}"` : '';
    lines.push(`- Approved by ${cell(session.approval.by)} at ${session.approval.at}${note}, against settlement \`${session.approval.settlementDigest.slice(0, 16)}\``);
  } else {
    lines.push('- Not yet approved.');
  }

  const warnings = [...(walkthrough.warnings || []), ...(session.claim.warnings || [])];
  if (warnings.length) {
    lines.push('');
    lines.push('## Warnings carried from the extraction step');
    lines.push('');
    for (const warning of warnings) lines.push(`- ${cell(warning)}`);
  }

  lines.push('');
  lines.push(
    '_Money in this pack is computed by deterministic code from the pre-loss register and the rate table. The model never set a price, a rate or a payout formula._'
  );
  return lines.join('\n');
}
