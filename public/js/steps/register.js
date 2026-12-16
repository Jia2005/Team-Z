import { esc, fmtInr } from '../format.js';
import { btn, errBanner } from '../ui.js';

const GROUPS = [
  ['stock', 'Stock in trade'],
  ['fixture', 'Furniture & fixtures'],
  ['equipment', 'Plant & equipment'],
  ['glass', 'Plate glass'],
  ['other', 'Not insurable in this package'],
];

export function render(state) {
  const register = state.session.register;
  const locked = Boolean(register.lockedAt);

  const untouched = register.items.filter(item => !item.affirmedAt).length;
  const reviewed = register.items.length - untouched;

  const affirmation = item => {
    if (item.affirmedAt) {
      const how = item.affirmedBy === 'edit' ? 'edited' : item.affirmedBy === 'bulk' ? 'affirmed with the rest' : 'ticked';
      return `<span class="conf ok" title="${esc(how)}">✓ ${esc(how)}</span>`;
    }
    return `<input type="checkbox" data-action="affirm-line" data-id="${item.id}" ${locked ? 'disabled' : ''} aria-label="I have reviewed this line" />`;
  };

  const rows = GROUPS.filter(([group]) => register.items.some(item => item.category === group))
    .map(([group, label]) => {
      const items = register.items.filter(item => item.category === group);
      const subtotal = items.reduce((total, item) => total + item.valuePaise, 0);
      return `
        <tr class="group"><td colspan="3">${label}</td><td class="r">${items.length} line${items.length === 1 ? '' : 's'}</td><td class="r">${fmtInr(subtotal)}</td><td></td><td></td></tr>
        ${items
          .map(item => {
            const low = item.confidence != null && item.confidence < 0.6;
            return `<tr>
            <td><span class="reg-label">${esc(item.label)}${item.editedByOwner ? ' <span class="conf">owner</span>' : ''}</span></td>
            <td><input class="num-in" type="number" min="0" step="1" value="${item.quantity}" data-edit="${item.id}" data-field="quantity" ${locked ? 'disabled' : ''} /> <span class="tiny muted">${esc(item.unit)}</span></td>
            <td><input class="num-in" type="number" min="0" step="1" value="${(item.unitValuePaise / 100).toFixed(2)}" data-edit="${item.id}" data-field="unitValueInr" ${locked ? 'disabled' : ''} /></td>
            <td class="r">${fmtInr(item.valuePaise)}</td>
            <td class="r">${item.confidence != null ? `<span class="conf ${low ? 'low' : ''}">${Math.round(item.confidence * 100)}%</span>` : '<span class="conf">owner</span>'}</td>
            <td class="r tiny muted">${item.ageMonths != null ? `${item.ageMonths} mo` : ''}</td>
            <td class="r">${affirmation(item)}</td>
          </tr>`;
          })
          .join('')}`;
    })
    .join('');

  return `
  ${errBanner(state)}
  <div class="card">
    <div class="card-head">
      <div>
        <div class="eyebrow">Step 3 of 6 · Pre-loss register</div>
        <h1>This list becomes the contract.</h1>
        <p class="lede">Everything the model saw, priced at replacement cost, in the shopkeeper's own words. He can correct any line before it is frozen. From here on, the register is what the policy insures and what a claim is checked against.</p>
        <div class="badge-row">
          <span class="badge ai">Lines proposed by vision</span>
          <span class="badge human">Confirmed line by line by the owner</span>
          <span class="badge code">Totals by code</span>
        </div>
      </div>
    </div>
    <div class="stats" style="margin-bottom:16px">
      <div class="stat"><div class="k">Register lines</div><div class="v">${register.items.length}</div><div class="s">${register.counts.stock} stock · ${register.counts.fixture} fixtures · ${register.counts.equipment} equipment</div></div>
      <div class="stat"><div class="k">Insurable value</div><div class="v">${fmtInr(register.insurableValuePaise)}</div><div class="s">sum of insurable sections</div></div>
      <div class="stat"><div class="k">Stock at risk</div><div class="v">${fmtInr(register.sections.stock)}</div><div class="s">the part a fire takes first</div></div>
      <div class="stat"><div class="k">Lines reviewed</div><div class="v">${reviewed} <span class="tiny muted">of ${register.items.length}</span></div><div class="s">${untouched ? `${untouched} still to look at` : 'every line affirmed'}</div></div>
      <div class="stat"><div class="k">Register hash</div><div class="v mono" style="font-size:13px">${register.hash.slice(0, 12)}</div><div class="s">${locked ? 'frozen' : 'not frozen yet'}</div></div>
    </div>
    <div class="tablewrap"><table class="data">
      <thead><tr><th>Item</th><th>Quantity</th><th>₹ / unit</th><th class="r">Value</th><th class="r">Confidence</th><th class="r">Age</th><th class="r">Reviewed</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <div class="hr"></div>
    <div class="row between">
      <span class="small muted">${
        locked && register.confirmation
          ? `Confirmed by ${esc(register.confirmation.by)} in ${esc(register.confirmation.language.toUpperCase())} · ${register.confirmation.lines.fromOwner} of ${register.confirmation.lines.total} lines changed by the owner · line digest ${esc(register.confirmation.lineDigest.slice(0, 12))}`
          : 'Edit any line, then confirm the register as your own statement. Every correction is logged against you, and the confirmation records which lines you changed.'
      }</span>
      <div class="row">
        ${!locked && untouched ? btn(state, `Affirm the remaining ${untouched}`, 'affirm-rest', 'btn ghost small', 'affirm-rest') : ''}
        ${
          locked
            ? btn(state, 'Cover is priced below →', 'goto', 'btn ghost', null, 'data-step="3"')
            : untouched
              ? `<button class="btn teal" disabled title="Every line has to be reviewed first">Confirm register &amp; price cover</button>`
              : btn(state, 'Confirm register & price cover', 'confirm-register', 'btn teal', 'confirm-register')
        }
      </div>
    </div>
  </div>`;
}
