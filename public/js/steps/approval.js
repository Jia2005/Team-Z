import { esc, fmtInr, pct } from '../format.js';
import { btn, errBanner } from '../ui.js';

export function render(state) {
  const session = state.session;

  if (!session.claim || !session.claim.reconciliation) {
    return `
  ${errBanner(state)}
  <div class="card">
    <div class="eyebrow">Step 6 of 6 · Human approval</div>
    <h1>Reconcile this claim against the cover in force.</h1>
    <p class="lede">There is no current reconciliation to approve. If the cover was re-priced after the claim was reconciled, the old payout was cleared with it.</p>
    <div class="row" style="margin-top:14px">${btn(state, 'Reconcile against the register →', 'reconcile', 'btn teal', 'reconcile')}</div>
  </div>`;
  }

  const settlement = session.claim.reconciliation;
  const summary = settlement.summary;
  const statusPill = status => `<span class="pill ${status}">${status}</span>`;
  const averageSections = settlement.sections.filter(section => section.factorBp < 10_000);

  return `
  ${errBanner(state)}
  <div class="card hero">
    <div class="eyebrow">Step 6 of 6 · Human approval</div>
    <div class="split">
      <div>
        <h1>One screen. One decision.</h1>
        <p class="lede">Everything below is computed from the frozen register. ${summary.referredLines} line${summary.referredLines === 1 ? '' : 's'} could not be settled this way and went to a surveyor instead of being paid quietly.</p>
        <div class="stats" style="margin-top:16px">
          <div class="stat"><div class="k">Admissible loss</div><div class="v">${fmtInr(summary.admissiblePaise)}</div><div class="s">after depreciation and salvage</div></div>
          <div class="stat"><div class="k">Policy excess</div><div class="v">${fmtInr(summary.excessPaise)}</div><div class="s">${esc(summary.excessBasis)}</div></div>
          <div class="stat"><div class="k">Referred out</div><div class="v">${summary.referredLines}</div><div class="s">${fmtInr(summary.referredEstimatedPaise)} estimated</div></div>
          <div class="stat"><div class="k">Property insured</div><div class="v">${fmtInr(session.quote.totals.propertySumInsuredPaise)}</div><div class="s">${session.quote.options.sumInsuredPct}% of the register</div></div>
        </div>
      </div>
      <div style="text-align:right">
        <div class="eyebrow" style="color:#8fc0b6">Net payable</div>
        <div class="netpay">${fmtInr(summary.netPayablePaise)}</div>
        <div class="small" style="color:#a9c6be;margin-top:6px">${summary.paidLines} of ${summary.claimedLines} lines settled</div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-head"><div><div class="eyebrow">Line by line</div><h2>Every rupee has a reason</h2></div>
      <span class="tiny muted">register ${esc(session.register.hash.slice(0, 12))} · quote ${esc(session.quote.fingerprint.slice(0, 12))} · settlement ${esc(settlement.digest.slice(0, 12))}</span></div>
    <div class="tablewrap"><table class="data">
      <thead><tr><th>Claimed</th><th class="r">In register</th><th class="r">Allowed</th><th class="r">Gross</th><th class="r">Dep.</th><th class="r">Salvage</th><th class="r">Indemnity</th><th>Status</th></tr></thead>
      <tbody>
        ${settlement.lines
          .map(
            line => `<tr class="${line.status === 'referred' ? 'referred-row' : ''}">
          <td><b>${esc(line.claimLabel)}</b><div class="tiny muted">${line.claimedQty} ${esc(line.unit)}${line.confidenceBp != null ? ` · photo ${Math.round(line.confidenceBp / 100)}%` : ''}</div>
            ${line.reasons.length ? `<div class="tiny" style="color:var(--ink-2);margin-top:3px">${line.reasons.map(esc).join('<br />')}</div>` : ''}</td>
          <td class="r">${line.matchedLabel ? `${line.registeredQty} ${esc(line.unit)}` : '—'}</td>
          <td class="r">${line.allowedQty || '—'}</td>
          <td class="r">${fmtInr(line.grossLossPaise)}</td>
          <td class="r">${line.depreciationPaise ? '−' + fmtInr(line.depreciationPaise) : '—'}</td>
          <td class="r">${line.salvagePaise ? '−' + fmtInr(line.salvagePaise) : '—'}</td>
          <td class="r"><b>${fmtInr(line.indemnityPaise)}</b></td>
          <td>${statusPill(line.status)}</td>
        </tr>`
          )
          .join('')}
      </tbody>
    </table></div>
  </div>

  <div class="split">
    <div class="card">
      <div class="eyebrow">Settlement</div>
      <dl class="kv" style="margin-top:8px">
        <dt>Gross loss admitted</dt><dd class="money">${fmtInr(summary.grossLossPaise)}</dd>
        <dt>Depreciation</dt><dd class="money">−${fmtInr(summary.depreciationPaise)}</dd>
        <dt>Salvage</dt><dd class="money">−${fmtInr(summary.salvagePaise)}</dd>
        <dt>Admissible loss</dt><dd class="money">${fmtInr(summary.admissiblePaise)}</dd>
        ${averageSections.map(section => `<dt>Average clause</dt><dd>${esc(section.label)}: ${fmtInr(section.sumInsuredPaise)} insured against ${fmtInr(section.registerValuePaise)} at risk → ${pct(section.factorBp)}</dd>`).join('')}
        <dt>Indemnity</dt><dd class="money">${fmtInr(summary.indemnityBeforeExcessPaise)}</dd>
        <dt>Policy excess</dt><dd class="money">−${fmtInr(summary.excessPaise)}</dd>
        <dt><b>Net payable</b></dt><dd class="money"><b>${fmtInr(summary.netPayablePaise)}</b></dd>
      </dl>
      ${
        summary.referredLines
          ? `<div class="note danger" style="margin-top:14px"><b>${summary.referredLines} line${summary.referredLines === 1 ? '' : 's'} not paid here.</b> ${settlement.lines
              .filter(line => line.status === 'referred')
              .map(line => `${esc(line.claimLabel)} (${fmtInr(line.estimatedValuePaise != null ? line.estimatedValuePaise : line.claimedQty * line.unitValuePaise)})`)
              .join(', ')} — referred to a surveyor, with the reason recorded against each line.</div>`
          : ''
      }
      ${
        session.approval
          ? `<div class="note ok" style="margin-top:14px"><b>Approved</b> by ${esc(session.approval.by)} at ${new Date(session.approval.at).toLocaleString('en-IN')}${session.approval.note ? ` — “${esc(session.approval.note)}”` : ''}, against settlement <span class="mono">${esc(session.approval.settlementDigest.slice(0, 12))}</span>. <a href="/api/session/${session.id}/pack.md" download="claim-pack.md">Download the claim pack</a></div>`
          : `<div class="hr"></div>
           <div class="stack">
             <label class="field">Approving officer
               <input type="text" id="approver" value="Demo claims officer" />
             </label>
             <label class="field">Note (optional)
               <input type="text" id="approve-note" placeholder="Checked against register; surveyor for the two referred lines." />
             </label>
             ${btn(state, `Approve ${fmtInr(summary.netPayablePaise)}`, 'approve', 'btn teal', 'approve')}
           </div>`
      }
    </div>
    <div class="card">
      <div class="row between"><div class="eyebrow">Audit trail</div><span class="tiny muted">hash-chained</span></div>
      <p class="tiny muted" style="margin:6px 0 0">Approving writes the claim pack and binds this settlement to its digest. It does not pay: no payment is made, no insurer is called, and the approval is a human gate in this build.</p>
      <div class="audit-list" style="margin-top:10px">
        ${session.audit
          .map(
            entry => `<div class="audit-row">
          <span class="h">${entry.seq}</span>
          <span><span class="actor ${esc((entry.actor || '').split('(')[0].split('-')[0])}">${esc(entry.actor)}</span><br /><span class="tiny muted">${new Date(entry.at).toLocaleTimeString('en-IN')}</span></span>
          <span><span class="a">${esc(entry.action)}</span><div class="d">${esc(JSON.stringify(entry.detail || {}))}</div></span>
          <span class="h">${esc(entry.hash.slice(0, 10))}</span>
        </div>`
          )
          .join('')}
      </div>
      <div class="row" style="margin-top:12px">
        ${btn(state, 'Verify the chain', 'verify-audit', 'btn ghost small', 'verify-audit')}
        ${state.auditCheck ? `<span class="small" style="color:${state.auditCheck.valid ? 'var(--teal)' : 'var(--red)'}">${state.auditCheck.valid ? `Chain intact across ${state.auditCheck.entries} entries` : `Broken at entry ${state.auditCheck.brokenAt}`}</span>` : ''}
      </div>
      ${state.packText ? `<div class="hr"></div><div class="eyebrow">Claim pack</div><pre class="mono" style="white-space:pre-wrap;max-height:260px;overflow:auto;background:#fbfaf6;border:1px solid var(--line);border-radius:10px;padding:10px">${esc(state.packText)}</pre>` : ''}
    </div>
  </div>`;
}
