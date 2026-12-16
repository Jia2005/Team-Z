/* Dukaan Shield — the demo shell: boot, render, and the actions the screens dispatch. */

import { api } from './api.js';
import { STEPS, state, deriveStep } from './state.js';
import { renderChrome } from './ui.js';
import { render as renderConsent } from './steps/consent.js';
import { render as renderWalkthrough } from './steps/walkthrough.js';
import { render as renderRegister } from './steps/register.js';
import { render as renderCover } from './steps/cover.js';
import { render as renderClaim } from './steps/claim.js';
import { render as renderApproval } from './steps/approval.js';
import { esc } from './format.js';

const RENDERERS = {
  consent: renderConsent,
  walkthrough: renderWalkthrough,
  register: renderRegister,
  cover: renderCover,
  claim: renderClaim,
  approval: renderApproval,
};

const app = document.getElementById('app');
const $ = selector => document.querySelector(selector);
const stepId = () => STEPS[state.step].id;
const sessionId = () => state.session.id;

/* ---------- boot ---------- */

async function boot() {
  const params = new URLSearchParams(location.search);
  if (params.get('lang')) state.lang = params.get('lang');

  try {
    const consentPayload = await api('/api/consent');
    state.consentTexts = consentPayload.consent;
    state.notices = consentPayload.notices;
    state.noticeVersion = consentPayload.noticeVersion;
    state.grievanceContact = consentPayload.grievanceContact;
    const forced = params.get('step');
    const wanted = params.get('s') || sessionStorage.getItem('ds-session');

    if (wanted) {
      try {
        state.session = await api(`/api/session/${wanted}`);
      } catch {
        state.session = null; // stale link or a server restart; start clean below
      }
    }
    if (!state.session) state.session = await api('/api/session', { language: state.lang });
    sessionStorage.setItem('ds-session', state.session.id);

    const derived = deriveStep(state.session);
    state.step = forced != null ? Math.max(0, Math.min(Number(forced) || 0, derived)) : derived;
    if (params.get('trace')) state.showTrace = true;
    render();
  } catch (err) {
    app.innerHTML = `<div class="banner err">Could not reach the local server: ${esc(err.message)}. Start it with <code>npm start</code>.</div>`;
  }
}

/* ---------- render ---------- */

function render() {
  if (!state.session) return;
  try {
    renderChrome(state);
    app.innerHTML = RENDERERS[stepId()](state);
  } catch (err) {
    app.innerHTML = `<div class="banner err"><b>Could not draw this step.</b> ${esc(err.message)} — the session may not have reached it yet.</div>`;
    return;
  }

  if (stepId() === 'walkthrough') {
    const input = $('#walk-files');
    if (input) input.addEventListener('change', onFiles('walk'));
  }
  if (stepId() === 'claim') {
    const input = $('#claim-files');
    if (input) input.addEventListener('change', onFiles('claim'));
  }
}

/** Run an action with the spinner on, and surface any failure in the error banner. */
async function act(key, fn) {
  state.busy = key;
  state.error = null;
  render();
  try {
    await fn();
  } catch (err) {
    state.error = err.message;
  } finally {
    state.busy = null;
    render();
  }
}

const readFile = file =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

const loadImage = dataUrl =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = dataUrl;
  });

/**
 * Size a still before it is uploaded.
 *
 * A 12-megapixel phone photo is several megabytes and, at the provider, thousands of
 * tokens. Groq bills an image at a flat 2048 tokens but caps a request at three images
 * inside an 8k-token-a-minute free tier, so a long edge of 1024 keeps a walk inside the
 * budget without losing what the model needs to see: shelves, cartons and equipment.
 */
async function shrink(file, maxEdge = 1024, quality = 0.82) {
  const dataUrl = await readFile(file);
  if (!state.session.vision.live) return dataUrl; // the mock reads no pixels; do not touch it
  const image = await loadImage(dataUrl);
  const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
  if (scale === 1 && file.size <= 400_000) return dataUrl;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

function onFiles(kind) {
  return async event => {
    const files = [...event.target.files].slice(0, 4);
    const uploads = [];
    for (const file of files) uploads.push({ name: file.name, dataUrl: await shrink(file) });
    state.uploads[kind] = uploads;
    render();
  };
}

/* ---------- actions ---------- */

const actions = {
  // Read the form before act() renders, because rendering replaces the inputs.
  consent: () => {
    const name = $('#consent-name').value.trim();
    const accepted = $('#consent-check').checked;
    return act('consent', async () => {
      state.session = await api(`/api/session/${sessionId()}/consent`, {
        name,
        accepted,
        language: state.lang,
        noticeVersion: state.noticeVersion,
      });
      state.step = 1;
    });
  },

  walkthrough: () =>
    act('walkthrough', async () => {
      // A photo is only sent to the server when a live provider will actually read it.
      const images = state.uploads.walk.map(upload => ({
        name: upload.name,
        dataUrl: state.session.vision.live ? upload.dataUrl : undefined,
      }));
      state.session = await api(`/api/session/${sessionId()}/walkthrough`, { images });
      state.step = 2;
    }),

  'affirm-line': el => {
    const id = el.dataset.id;
    return act('affirm-line', async () => {
      state.session = await api(`/api/session/${sessionId()}/register/affirm`, { ids: [id], mode: 'line' });
    });
  },

  'affirm-rest': () =>
    act('affirm-rest', async () => {
      const ids = state.session.register.items.filter(item => !item.affirmedAt).map(item => item.id);
      state.session = await api(`/api/session/${sessionId()}/register/affirm`, { ids, mode: 'bulk' });
    }),

  'confirm-register': () =>
    act('confirm-register', async () => {
      const items = state.session.register.items.map(item => ({
        id: item.id,
        quantity: item.quantity,
        unitValueInr: item.unitValuePaise / 100,
      }));
      state.session = await api(`/api/session/${sessionId()}/register/edit`, { items });
      state.session = await api(`/api/session/${sessionId()}/register/lock`, {});
      state.session = await api(`/api/session/${sessionId()}/quote`, {
        sumInsuredPct: 100,
        addons: ['stock_burglary'],
        excessPaise: 250000,
        liabilityLimitLakh: 5,
      });
      state.step = 3;
    }),

  price: () =>
    act('price', async () => {
      const quote = state.session.quote;
      state.session = await api(`/api/session/${sessionId()}/quote`, {
        sumInsuredPct: quote ? quote.options.sumInsuredPct : 100,
        addons: quote ? quote.options.addons : ['stock_burglary'],
        excessPaise: quote ? quote.options.excessPaise : 250000,
        liabilityLimitLakh: quote ? quote.options.liabilityLimitLakh : 5,
      });
      state.step = 3;
    }),

  opt: el => {
    state.session.quote.options.sumInsuredPct = Number(el.dataset.value);
    return actions.price();
  },

  'opt-toggle': el => {
    const addons = new Set(state.session.quote.options.addons);
    if (el.checked) addons.add(el.dataset.key);
    else addons.delete(el.dataset.key);
    state.session.quote.options.addons = [...addons];
    return actions.price();
  },

  'opt-select': el => {
    const key = el.dataset.key;
    const value = Number(el.value);
    if (key === 'excessPaise') state.session.quote.options.excessPaise = value;
    if (key === 'liabilityLimitLakh') state.session.quote.options.liabilityLimitLakh = value;
    return actions.price();
  },

  'extract-claim': () =>
    act('extract-claim', async () => {
      const images = state.uploads.claim.map(upload => ({
        name: upload.name,
        dataUrl: state.session.vision.live ? upload.dataUrl : undefined,
      }));
      state.session = await api(`/api/session/${sessionId()}/claim/extract`, { images });
    }),

  reconcile: () =>
    act('reconcile', async () => {
      state.session = await api(`/api/session/${sessionId()}/claim/reconcile`, {});
      state.step = 5;
    }),

  approve: () => {
    const by = $('#approver').value.trim();
    const note = $('#approve-note').value.trim();
    return act('approve', async () => {
      state.session = await api(`/api/session/${sessionId()}/claim/approve`, { by, note });
      state.packText = await fetch(`/api/session/${sessionId()}/pack.md`).then(response => response.text());
      state.step = 5;
    });
  },

  'verify-audit': () =>
    act('verify-audit', async () => {
      state.auditCheck = (await api(`/api/session/${sessionId()}/audit`)).verification;
    }),

  goto: el => {
    state.step = Number(el.dataset.step);
    state.error = null;
    render();
  },
};

// Delegated on the document, not on #app: the stepper lives outside #app and its
// steps are clickable for anything the session has already reached.
document.addEventListener('click', event => {
  const el = event.target.closest('[data-action]');
  if (!el) return;
  if (el.tagName === 'INPUT' || el.tagName === 'SELECT') return;
  const action = actions[el.dataset.action];
  if (!action) return;
  event.preventDefault();
  action(el);
});

/**
 * Two kinds of change arrive here, and the register's edit inputs are the reason this
 * cannot just look for `[data-action]`: a quantity field carries `data-edit` and
 * `data-field` and no action at all, so it has to be recognised first.
 */
document.addEventListener('change', async event => {
  const target = event.target;
  if (!target || !target.dataset) return;

  if (target.dataset.edit) {
    const { edit, field } = target.dataset;
    const value = Number(target.value);
    if (!Number.isFinite(value) || value < 0) {
      state.error = `That value is not a number of zero or more. Nothing was saved.`;
      render();
      return;
    }
    const patch = field === 'quantity' ? { quantity: value } : { unitValueInr: value };
    await act('register-edit', async () => {
      // Saved immediately, so the correction is in the audit trail before the merchant
      // moves on, and the value on screen is the value the server holds.
      state.session = await api(`/api/session/${sessionId()}/register/edit`, { items: [{ id: edit, ...patch }] });
    });
    return;
  }

  const el = target.closest('[data-action]');
  if (!el) return;
  if (el.tagName === 'SELECT' || el.type === 'checkbox') {
    const action = actions[el.dataset.action];
    if (action) {
      event.preventDefault();
      action(el);
    }
  }
});

async function withdraw() {
  const approved = Boolean(state.session.approval);
  const question = approved
    ? 'Withdraw consent and delete this record? The claim pack is kept because a claim was approved against it; everything else is deleted.'
    : 'Withdraw consent and delete this record? Nothing is kept.';
  if (!window.confirm(question)) return;
  const receipt = await api(`/api/session/${sessionId()}/withdraw`, { confirm: true });
  state.withdrawn = receipt.receipt;
  sessionStorage.removeItem('ds-session');
  state.session = null;
  state.step = 0;
  state.session = await api('/api/session', { language: state.lang });
  sessionStorage.setItem('ds-session', state.session.id);
  state.error = null;
  render();
  app.insertAdjacentHTML(
    'afterbegin',
    `<div class="banner info"><b>Record deleted.</b> Consent withdrawn at ${new Date(receipt.receipt.at).toLocaleString('en-IN')}. ${
      receipt.receipt.kept ? `Kept: ${esc(receipt.receipt.kept)} as the insurer's record of an approved claim.` : 'Nothing was kept.'
    } Receipt ${esc(receipt.receiptHash.slice(0, 12))} in the erasure log.</div>`
  );
}

document.querySelectorAll('.lang-toggle button').forEach(button =>
  button.addEventListener('click', () => {
    state.lang = button.dataset.lang;
    if (state.session) state.session.language = state.lang;
    render();
  })
);

$('#withdraw').addEventListener('click', withdraw);

$('#reset').addEventListener('click', async () => {
  sessionStorage.removeItem('ds-session');
  state.session = null;
  state.step = 0;
  state.uploads = { walk: [], claim: [] };
  state.packText = null;
  state.auditCheck = null;
  state.error = null;
  state.session = await api('/api/session', { language: state.lang });
  sessionStorage.setItem('ds-session', state.session.id);
  history.replaceState(null, '', location.pathname);
  render();
});

boot();
