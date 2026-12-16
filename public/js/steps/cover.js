import { esc, fmtInr, ratePct } from '../format.js';
import { btn, errBanner } from '../ui.js';

export function render(state) {
  const session = state.session;
  const quote = session.quote;
  const options = quote.options;

  const segments = [100, 90, 80]
    .map(value => `<button data-action="opt" data-key="sumInsuredPct" data-value="${value}" class="${options.sumInsuredPct === value ? 'on' : ''}">${value}%</button>`)
    .join('');

  const addon = (key, label, hint) => `
    <label class="check" style="align-items:center">
      <input type="checkbox" data-action="opt-toggle" data-key="${key}" ${options.addons.includes(key) ? 'checked' : ''} />
      <span>${label} <span class="tiny muted">${hint}</span></span>
    </label>`;

  // The excess factor applies to the rated sections as a whole, so it is shown as its
  // own line. Without it the section column would not add up to the net premium.
  const excessRow =
    quote.excess.discountPaise > 0
      ? `<tr><td>Policy excess ${esc(quote.excess.label)} <span class="tiny muted">${((quote.excess.factorBp - 10_000) / 100).toFixed(2)}% on rated sections</span></td><td class="r"></td><td class="r"></td><td class="r">−${fmtInr(quote.excess.discountPaise)}</td></tr>`
      : '';

  // A minimum premium makes the sections not add up to the net premium, so it gets its
  // own row, exactly like the excess discount above it.
  const minimumRow = quote.minimum.applied
    ? `<tr><td>Minimum premium <span class="tiny muted">rated ${fmtInr(quote.ratedTotalPaise)} is below the insurer's floor</span></td><td class="r"></td><td class="r"></td><td class="r">+${fmtInr(quote.minimum.shortfallPaise)}</td></tr>`
    : '';

  return `
  ${errBanner(state)}
  <div class="card">
    <div class="card-head">
      <div>
        <div class="eyebrow">Step 4 of 6 · Cover &amp; price</div>
        <h1>The price comes from the register, not the model.</h1>
        <p class="lede">A filed shop package rated on the register value, in integer paise, from a versioned rate table. Change a sum insured and the premium moves in the open, on the screen, line by line.</p>
        <div class="badge-row"><span class="badge code">Deterministic code</span><span class="badge plain">No model call</span></div>
      </div>
    </div>
    <div class="split">
      <div class="stack">
        <div class="card tight" style="margin:0">
          <div class="row between" style="margin-bottom:6px"><h2>Sum insured</h2><span class="tiny muted">${fmtInr(session.register.insurableValuePaise)} at risk</span></div>
          <div class="seg" style="margin-bottom:6px">${segments}</div>
          <p class="tiny muted" style="margin-bottom:12px">Below 100% the average clause applies at claim time. Pick 80% and watch the claim step bite.</p>
          <h2 style="margin-bottom:8px">Sections</h2>
          <div class="stack" style="gap:8px">
            ${addon('stock_burglary', 'Burglary on stock', `${ratePct(30)} of stock cover`)}
            ${addon('equipment_breakdown', 'Equipment breakdown', `${ratePct(40)} of equipment cover, fridge and freezer motors`)}
          </div>
          <div class="row" style="margin-top:12px;gap:12px">
            <label class="field" style="flex:1">Policy excess
              <select data-action="opt-select" data-key="excessPaise">
                ${session.rateTable.excessOptions.map(option => `<option value="${option.paise}" ${options.excessPaise === option.paise ? 'selected' : ''}>${option.label}</option>`).join('')}
              </select>
            </label>
            <label class="field" style="flex:1">Public liability limit
              <select data-action="opt-select" data-key="liabilityLimitLakh">
                ${[5, 10, 25].map(lakh => `<option value="${lakh}" ${options.liabilityLimitLakh === lakh ? 'selected' : ''}>₹${lakh} lakh</option>`).join('')}
              </select>
            </label>
          </div>
        </div>
        <div class="tablewrap"><table class="data">
          <thead><tr><th>Section</th><th class="r">Sum insured</th><th class="r">Rate</th><th class="r">Premium</th></tr></thead>
          <tbody>
            ${quote.sections
              .map(
                section => `<tr>
              <td>${esc(section.label)}${section.factors.length ? `<div class="tiny muted">${section.factors.map(factor => esc(factor.label)).join(' · ')}</div>` : ''}</td>
              <td class="r">${section.sumInsuredPaise == null ? '—' : fmtInr(section.sumInsuredPaise)}</td>
              <td class="r">${section.rateBp == null ? 'flat' : ratePct(section.rateBp)}</td>
              <td class="r">${fmtInr(section.premiumPaise)}</td></tr>`
              )
              .join('')}
            ${excessRow}
            ${minimumRow}
            <tr><td><b>Net premium</b></td><td class="r"></td><td class="r"></td><td class="r"><b>${fmtInr(quote.netPremiumPaise)}</b></td></tr>
            <tr><td>GST 18%</td><td class="r"></td><td class="r"></td><td class="r">${fmtInr(quote.gstPaise)}</td></tr>
            <tr><td><b>Total a year</b></td><td class="r"></td><td class="r"></td><td class="r"><b>${fmtInr(quote.grossPremiumPaise)}</b></td></tr>
          </tbody>
        </table></div>
      </div>
      <div class="stack">
        <div class="card tight" style="margin:0;background:#12302b;color:#eef5f2;border:0">
          <div class="eyebrow" style="color:#8fc0b6">The line the shopkeeper hears</div>
          <div style="font-family:Georgia,serif;font-size:38px;line-height:1.05;margin:6px 0 2px">${fmtInr(quote.monthlyPaise)}<span style="font-size:16px;font-family:inherit;color:#a9c6be"> / month</span></div>
          <div class="small" style="color:#c6d9d3">${fmtInr(quote.grossPremiumPaise)} a year, ${options.sumInsuredPct}% of a ${fmtInr(session.register.insurableValuePaise)} register.</div>
        </div>
        <details class="trace" ${state.showTrace ? 'open' : ''}>
          <summary>Rating trace — ${quote.trace.length} deterministic steps</summary>
          <ol>${quote.trace.map(step => `<li><span>${esc(step.text)}</span><b>${fmtInr(step.amountPaise)}</b></li>`).join('')}</ol>
        </details>
        <div class="note">
          <b>Quote fingerprint</b><br /><span class="fingerprint">${quote.fingerprint}</span>
          <div class="tiny muted" style="margin-top:6px">Rate table ${esc(quote.rateTableVersion)} · register ${esc(quote.registerHash.slice(0, 16))} · the same inputs always produce this same number.</div>
        </div>
        <div class="note"><b>Nothing is bound here.</b> This build prices a filed shop package and writes the paper. It does not collect a premium, does not bind cover, and calls no insurer. Under section 64VB risk is assumed when the insurer receives the premium, not when a quote is shown.</div>
        ${btn(state, 'Price a claim against this cover →', 'goto', 'btn teal', null, 'data-step="4"')}
      </div>
    </div>
  </div>`;
}
