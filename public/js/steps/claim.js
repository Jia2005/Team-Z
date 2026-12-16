import { esc } from '../format.js';
import { btn, errBanner, photoGrid, warnNote } from '../ui.js';

const PLACEHOLDER_PHOTOS = [
  { caption: 'Rear racks after the fire' },
  { caption: 'Burnt grain and oil stock' },
  { caption: 'Freezer wiring burnt out' },
  { caption: 'Smoke and water damage' },
];

export function render(state) {
  const claim = state.session.claim;

  const description = claim
    ? `<div class="hr"></div>
      <div class="row between" style="margin-bottom:10px">
        <h2>What the photos show</h2>
        <span class="tiny muted">${claim.provider}${claim.model ? ' · ' + esc(claim.model) : ''} · ${claim.lines.length} lines</span>
      </div>
      <div class="tablewrap"><table class="data">
        <thead><tr><th>Damage line</th><th class="r">Quantity</th><th class="r">Photo confidence</th><th>Evidence</th></tr></thead>
        <tbody>${claim.lines
          .map(
            line => `<tr>
          <td>${esc(line.label)}</td>
          <td class="r">${line.quantity} <span class="tiny muted">${esc(line.unit)}</span></td>
          <td class="r"><span class="conf ${line.confidence < 0.6 ? 'low' : ''}">${Math.round(line.confidence * 100)}%</span></td>
          <td class="tiny muted">${esc(line.photo || '')}</td></tr>`
          )
          .join('')}</tbody>
      </table></div>
      ${claim.warnings && claim.warnings.length ? warnNote(`<b>Read with corrections.</b> ${claim.warnings.map(esc).join(' ')}`) : ''}
      <div class="note" style="margin-top:14px">These are descriptions, not decisions. Nothing above has a rupee value yet. The next screen reconciles each line against the frozen register.</div>
      <div class="row" style="margin-top:14px">${btn(state, 'Reconcile against the register →', 'reconcile', 'btn teal', 'reconcile')}</div>`
    : '';

  const cleared =
    claim && claim.reconciliationCleared && !claim.reconciliation
      ? `<div class="banner info"><b>The cover was re-priced.</b> The earlier payout was computed against the previous cover, so it has been cleared. Reconcile again to price this claim against the cover now in force.</div>`
      : '';

  return `
  ${errBanner(state)}
  ${cleared}
  <div class="card">
    <div class="card-head">
      <div>
        <div class="eyebrow">Step 5 of 6 · Claim</div>
        <h1>Same register, checked line by line.</h1>
        <p class="lede">A short circuit at 02:40 burned the back two racks. The shopkeeper photographs what is damaged. The model describes it. Code matches each line to the register, caps it at what was there, depreciates by age and deducts salvage.</p>
        <div class="badge-row"><span class="badge ai">Vision describes damage</span><span class="badge code">Matching, valuation, indemnity</span><span class="badge human">Surveyor for anything odd</span></div>
      </div>
    </div>
    <div class="card tight" style="margin:0 0 14px;background:#fbfaf6">
      <div class="row between">
        <div>
          <div class="eyebrow">Reported loss</div>
          <h2>${esc(claim ? claim.event.type : 'Fire — electrical short circuit')}</h2>
          <p class="small muted" style="margin-top:4px">${esc(claim ? claim.event.description : 'Short circuit in the rear stock room, 12 Dec 2026, 02:40. Reported the same morning.')}</p>
        </div>
        <div class="tiny muted">${claim ? `${claim.photos.length} photos` : '4 photos ready'}</div>
      </div>
    </div>
    ${photoGrid(state, claim ? claim.photos : PLACEHOLDER_PHOTOS, 'claim')}
    <div class="row between" style="margin-top:16px">
      <label class="btn ghost small" style="cursor:pointer">Add your own photos<input type="file" id="claim-files" accept="image/*" multiple hidden /></label>
      ${claim ? '<span class="small muted">Damage described. Reconcile to see the money.</span>' : btn(state, 'Read the damage photos', 'extract-claim', 'btn teal', 'extract-claim')}
    </div>
    ${description}
  </div>`;
}
