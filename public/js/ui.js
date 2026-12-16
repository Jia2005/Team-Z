import { esc } from './format.js';
import { STEPS, deriveStep } from './state.js';

/** Shared bits of chrome: the header chips, the stepper, the error banner, buttons, photo tiles. */

export function errBanner(state) {
  return state.error ? `<div class="banner err"><b>Stopped.</b> ${esc(state.error)}</div>` : '';
}

export function btn(state, label, action, cls = 'btn', busyKey = null, extra = '') {
  const busy = busyKey && state.busy === busyKey;
  return `<button class="${cls}" data-action="${action}" ${extra} ${busy ? 'disabled' : ''}>${busy ? '<span class="spin"></span>' : ''}${esc(label)}</button>`;
}

export function photoGrid(state, photos, kind) {
  const art = index => (kind === 'claim' ? `/img/damage-${(index % 4) + 1}.svg` : `/img/shop-${(index % 4) + 1}.svg`);
  const uploaded = state.uploads[kind] || [];
  const demo = (photos || []).map(
    (photo, index) =>
      `<figure class="thumb"><img src="${art(index)}" alt="" /><figcaption class="cap">${esc(photo.caption || photo.name || `Photo ${index + 1}`)}</figcaption></figure>`
  );
  const mine = uploaded.map(
    upload => `<figure class="thumb"><span class="tag">yours</span><img src="${upload.dataUrl}" alt="" /><figcaption class="cap">${esc(upload.name)}</figcaption></figure>`
  );
  return `<div class="photos">${demo.join('')}${mine.join('')}</div>`;
}

/** Header chips and stepper. Reads the session, writes into the shell, never into #app. */
export function renderChrome(state) {
  const session = state.session;
  document.querySelector('#chip-rate').textContent = `rate table ${session.rateTableVersion}`;

  const vision = session.vision;
  const chip = document.querySelector('#chip-vision');
  // The chip tells the truth about what happened, not what was configured: a provider
  // that was asked for and fell back reads as unavailable, never as live.
  chip.textContent =
    vision.status === 'live'
      ? `vision live · ${vision.model}`
      : vision.status === 'dry-run'
        ? 'vision dry run · request built, not sent'
        : vision.status === 'unavailable'
          ? 'vision unavailable · seeded lines'
          : 'vision mock';
  chip.className = `chip ${vision.status === 'live' ? 'live' : 'mock'}`;
  chip.title = vision.lastProvider ? `last extraction: ${vision.lastProvider}` : `provider: ${vision.provider}`;

  document.querySelector('#chip-audit').textContent = `${session.audit.length} audit entries`;
  document.querySelectorAll('.lang-toggle button').forEach(button => button.classList.toggle('on', button.dataset.lang === state.lang));

  const reachable = deriveStep(session);
  const stepper = document.querySelector('#stepper');

  if (window.innerWidth < 720) {
    stepper.innerHTML = `<div class="step-mobile">
      <span>Step ${state.step + 1} of ${STEPS.length} · ${STEPS[state.step].label}</span>
      <span class="bar"><i style="width:${(((state.step + 1) / STEPS.length) * 100).toFixed(0)}%"></i></span>
    </div>`;
  } else {
    stepper.innerHTML = STEPS.map((step, index) => {
      const cls = index < state.step ? 'done' : index === state.step ? 'active' : '';
      const inner = `<span class="n">${index < state.step ? '✓' : index + 1}</span><span>${step.label}</span>`;
      return index <= reachable && index !== state.step
        ? `<button class="step ${cls}" data-action="goto" data-step="${index}">${inner}</button>`
        : `<div class="step ${cls}">${inner}</div>`;
    }).join('');
  }

  const withdrawButton = document.querySelector('#withdraw');
  if (withdrawButton) withdrawButton.hidden = !session.consent;

  const parts = [];
  if (session.register) parts.push(`${session.register.items.length} register lines`);
  if (session.quote) parts.push(`quote ${session.quote.fingerprint.slice(0, 10)}`);
  parts.push(`session ${session.id}`);
  document.querySelector('#foot-note').textContent = parts.join(' · ');
}

/** A warning strip. Used wherever the build wants to say "this is not the real thing". */
export function warnNote(text) {
  return `<div class="note warn" style="margin-top:14px">${text}</div>`;
}

