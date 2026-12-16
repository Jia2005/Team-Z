import { esc } from '../format.js';
import { TEXTS } from '../state.js';
import { btn, errBanner, warnNote } from '../ui.js';

/**
 * Step 1. The notice comes before the statement, and the box starts unticked.
 * Consent has to be an affirmative action by the merchant, and the record has to
 * carry which notice he was shown.
 */
export function render(state) {
  const text = TEXTS[state.lang];
  const notice = state.notices ? state.notices[state.lang] : { title: '', points: [] };
  const consent = state.consentTexts ? state.consentTexts[state.lang] : { title: '', body: '' };

  return `
  ${errBanner(state)}
  <div class="card">
    <div class="card-head">
      <div>
        <div class="eyebrow">Step 1 of 6 · Notice, then consent</div>
        <h1>Consent first. Then the camera.</h1>
        <p class="lede">A shopkeeper will not hand over his stock list to a stranger. He does it for cover, in his own language, with the right to correct every line. This screen is the record of that agreement.</p>
      </div>
    </div>
    <div class="split">
      <div class="stack">
        <div class="card tight" style="margin:0;background:#fbfaf6">
          <div class="row between" style="align-items:baseline">
            <h2 style="margin-bottom:8px">${esc(notice.title)}</h2>
            <span class="tiny muted mono">${esc(state.noticeVersion || '')}</span>
          </div>
          <ul class="notice-list">${notice.points.map(point => `<li>${esc(point)}</li>`).join('')}</ul>
          <p class="tiny muted" style="margin-top:10px">Data protection contact and grievance route: ${
            state.grievanceContact
              ? `<b>${esc(state.grievanceContact)}</b>`
              : '<b>not configured in this build</b> (set DPDP_CONTACT)'
          }</p>
        </div>
        <div class="card tight" style="margin:0;background:#fbfaf6">
          <h2 style="margin-bottom:8px">${esc(consent.title)}</h2>
          <p style="color:var(--ink-2);font-size:14px">${esc(consent.body)}</p>
        </div>
        <label class="field">${esc(text.name)}
          <input type="text" id="consent-name" value="Sunita Pawar" autocomplete="off" />
        </label>
        <label class="check"><input type="checkbox" id="consent-check" /> <span>${esc(text.agree)}</span></label>
        <div class="row">
          ${btn(state, text.record, 'consent', 'btn teal', 'consent')}
          <span class="small muted">${esc(text.consentNote)}</span>
        </div>
      </div>
      <div class="stack">
        <div class="note">
          <b>What the record holds.</b> The shopkeeper's name, the language he read it in, the notice version that was on screen, the exact consent wording, a SHA-256 hash of both, and a timestamp. All of it goes into the audit trail before a single photo is taken.
        </div>
        <div class="note">
          <b>Why the box starts empty.</b> A pre-ticked box is not an affirmative action. The merchant ticks it, and the server refuses the record if he has not.
        </div>
        <div class="note">
          <b>Why it is not a checkbox on page nine.</b> The same consent record travels with the claim pack, so a surveyor or an ombudsman can see the shopkeeper agreed to the register being the basis of the claim.
        </div>
        ${warnNote('<b>Built today:</b> notice, consent, the register, the quote, the claim and the audit trail. <b>Not built:</b> in-app withdrawal or deletion of a record, and any face detection. The README says so plainly.')}
        <div class="note">
          <b>Demo shop.</b> Shree Ganesh Kirana &amp; General Stores, Paud Road, Kothrud, Pune. 320 sq ft. Two employees. No fire extinguisher.
        </div>
      </div>
    </div>
  </div>`;
}
