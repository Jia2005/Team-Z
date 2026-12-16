import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { ROOT, DEMO_OPTIONS, CONSENT_BODY } from './fixtures.mjs';

/**
 * The server, end to end: a real child process on an ephemeral port, driven over
 * HTTP exactly as the browser drives it. If a route, a guard or a status code
 * drifts, this file fails.
 */

let child;
let base;
let sessionId;

before(async () => {
  child = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
    cwd: ROOT,
    env: { ...process.env, PORT: '0', VISION_PROVIDER: 'mock' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  base = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`server did not start in 15s:\n${output}`)), 15_000);
    child.stdout.on('data', chunk => {
      output += chunk;
      const match = output.match(/http:\/\/localhost:\d+/);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
    child.stderr.on('data', chunk => {
      output += chunk;
    });
    child.on('exit', code => {
      clearTimeout(timer);
      reject(new Error(`server exited with ${code}:\n${output}`));
    });
  });
});

after(() => {
  if (child && !child.killed) child.kill();
});

const request = async (method, route, body) => {
  const response = await fetch(base + route, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, text, json, headers: response.headers };
};

const post = (route, body = {}) => request('POST', route, body);
const get = route => request('GET', route);

test('health reports the rate table and the vision provider', async () => {
  const { status, json } = await get('/api/health');
  assert.equal(status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.rateTableVersion, 'SHOP-PKG-2026.12-v1');
  assert.equal(json.vision.provider, 'mock');
  assert.equal(json.vision.live, false);
});

test('all six steps work over HTTP and produce the documented numbers', async () => {
  const created = await post('/api/session', { language: 'mr' });
  assert.equal(created.status, 201);
  sessionId = created.json.id;
  assert.match(sessionId, /^sess_/);

  const consent = await post(`/api/session/${sessionId}/consent`, { ...CONSENT_BODY, language: 'mr' });
  assert.equal(consent.status, 200);
  assert.equal(consent.json.consent.name, 'Sunita Pawar');

  const walkthrough = await post(`/api/session/${sessionId}/walkthrough`, { images: [] });
  assert.equal(walkthrough.status, 200);
  assert.equal(walkthrough.json.register.items.length, 23);
  assert.equal(walkthrough.json.register.insurableValuePaise, 42_129_000);

  const ids = walkthrough.json.register.items.map(item => item.id);
  const affirmed = await post(`/api/session/${sessionId}/register/affirm`, { ids, mode: 'bulk' });
  assert.equal(affirmed.status, 200);
  assert.equal(affirmed.json.register.items.filter(item => item.affirmedAt).length, 23);

  const locked = await post(`/api/session/${sessionId}/register/lock`, {});
  assert.equal(locked.status, 200);
  assert.ok(locked.json.register.lockedAt);

  const quote = await post(`/api/session/${sessionId}/quote`, DEMO_OPTIONS);
  assert.equal(quote.status, 200);
  assert.equal(quote.json.quote.netPremiumPaise, 104_517);
  assert.equal(quote.json.quote.gstPaise, 18_813);
  assert.equal(quote.json.quote.grossPremiumPaise, 123_330);
  assert.equal(quote.json.quote.monthlyPaise, 10_278);

  const extracted = await post(`/api/session/${sessionId}/claim/extract`, { images: [] });
  assert.equal(extracted.status, 200);
  assert.equal(extracted.json.claim.lines.length, 10);

  const reconciled = await post(`/api/session/${sessionId}/claim/reconcile`, {});
  assert.equal(reconciled.status, 200);
  assert.equal(reconciled.json.claim.reconciliation.summary.admissiblePaise, 5_642_800);
  assert.equal(reconciled.json.claim.reconciliation.summary.netPayablePaise, 5_360_660);

  const approved = await post(`/api/session/${sessionId}/claim/approve`, { by: 'Demo claims officer', note: 'Checked against register.' });
  assert.equal(approved.status, 200);
  assert.equal(approved.json.approval.netPayablePaise, 5_360_660);
  assert.equal(approved.json.audit.length, 9);
});

test('the claim pack is served as markdown with every rupee in it', async () => {
  const { status, text, headers } = await get(`/api/session/${sessionId}/pack.md`);
  assert.equal(status, 200);
  assert.match(headers.get('content-type'), /text\/markdown/);
  assert.match(text, /# Claim pack/);
  assert.match(text, /Net payable: ₹53,606\.60/);
  assert.match(text, /Referred to a surveyor/);
  assert.match(text, /₹1,40,000\.00/);
});

test('the audit endpoint verifies the chain it serves', async () => {
  const { status, json } = await get(`/api/session/${sessionId}/audit`);
  assert.equal(status, 200);
  assert.equal(json.verification.valid, true);
  assert.equal(json.entries.length, 9);
});

test('the session can be read back in full', async () => {
  const { status, json } = await get(`/api/session/${sessionId}`);
  assert.equal(status, 200);
  assert.equal(json.id, sessionId);
  assert.equal(json.rateTable.version, 'SHOP-PKG-2026.12-v1');
  assert.equal(json.vision.provider, 'mock');
});

test('the consent endpoint serves the notice, its version, and the consent text', async () => {
  const { status, json } = await get('/api/consent');
  assert.equal(status, 200);
  assert.equal(json.noticeVersion, 'notice-2026.12-v1');
  assert.equal(json.consentVersion, 'consent-2026.12-v1');
  assert.ok(json.notices.en.points.length > 0);
  assert.ok(json.consent.mr.body.length > 0);
});

test('consent with a stale notice version is refused over HTTP', async () => {
  const created = await post('/api/session', {});
  const { status, json } = await post(`/api/session/${created.json.id}/consent`, { ...CONSENT_BODY, noticeVersion: 'notice-old' });
  assert.equal(status, 400);
  assert.match(json.error, /but this build serves/);
});

test('an unknown endpoint is a 404 that names the path', async () => {
  const { status, json } = await get('/api/nope');
  assert.equal(status, 404);
  assert.match(json.error, /No endpoint at \/api\/nope/);
});

test('the wrong method is a 405 that names the right one', async () => {
  const { status, json } = await get('/api/session');
  assert.equal(status, 405);
  assert.match(json.error, /POST required/);
});

test('an unknown session is a 404, not a crash', async () => {
  const { status, json } = await get('/api/session/sess_doesnotexist');
  assert.equal(status, 404);
  assert.match(json.error, /No session with id/);
});

test('a malformed percent-encoded URL is a 400 and the server stays up', async () => {
  const broken = await get('/api/%zz');
  assert.equal(broken.status, 400);
  assert.match(broken.json.error, /not valid percent-encoding/);

  const after = await get('/api/health');
  assert.equal(after.status, 200);
});

test('a body that is not JSON is a 400 with a sentence', async () => {
  const { status, json } = await post(`/api/session/${sessionId}/consent`, '{oops');
  assert.equal(status, 400);
  assert.match(json.error, /not valid JSON/);
});

test('a body that is not an object is refused', async () => {
  const { status, json } = await post(`/api/session/${sessionId}/consent`, '[1,2,3]');
  assert.equal(status, 400);
  assert.match(json.error, /must be a JSON object/);
});

test('a bad cover option is a 400 carrying the reason', async () => {
  const created = await post('/api/session', {});
  const id = created.json.id;
  await post(`/api/session/${id}/consent`, CONSENT_BODY);
  const walk = await post(`/api/session/${id}/walkthrough`, { images: [] });
  await post(`/api/session/${id}/register/affirm`, { ids: walk.json.register.items.map(item => item.id), mode: 'bulk' });
  await post(`/api/session/${id}/register/lock`, {});
  const { status, json } = await post(`/api/session/${id}/quote`, { ...DEMO_OPTIONS, sumInsuredPct: 75 });
  assert.equal(status, 400);
  assert.match(json.error, /Sum insured percentage must be one of 80, 90, 100/);
});

test('an oversized body is refused with 413 rather than a dropped connection', async () => {
  const huge = 'a'.repeat(17 * 1024 * 1024);
  let result;
  try {
    result = await post('/api/session', huge);
  } catch (err) {
    assert.fail(`expected a 413 response, got a transport error: ${err.message}`);
  }
  assert.equal(result.status, 413);
  assert.match(result.json.error, /larger than 16 MB/);

  const after = await get('/api/health');
  assert.equal(after.status, 200);
});

test('the UI is served from public/, and nothing outside it', async () => {
  const index = await get('/');
  assert.equal(index.status, 200);
  assert.match(index.headers.get('content-type'), /text\/html/);
  assert.match(index.text, /Dukaan Shield/);

  const script = await get('/js/app.js');
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /javascript/);

  const traversal = await get('/%2e%2e%2fserver.mjs');
  assert.equal(traversal.status, 403);

  const missing = await get('/nope.html');
  assert.equal(missing.status, 404);
});


test('the register refuses to lock while a line is untouched, over HTTP', async () => {
  const created = await post('/api/session', {});
  const id = created.json.id;
  await post(`/api/session/${id}/consent`, CONSENT_BODY);
  await post(`/api/session/${id}/walkthrough`, { images: [] });
  const { status, json } = await post(`/api/session/${id}/register/lock`, {});
  assert.equal(status, 409);
  assert.match(json.error, /23 of 23 lines have not been reviewed/);
});

test('withdrawal deletes the session and leaves a verifiable receipt', async () => {
  const created = await post('/api/session', {});
  const id = created.json.id;
  await post(`/api/session/${id}/consent`, CONSENT_BODY);
  await post(`/api/session/${id}/walkthrough`, { images: [] });

  const unconfirmed = await post(`/api/session/${id}/withdraw`, {});
  assert.equal(unconfirmed.status, 400);

  const withdrawn = await post(`/api/session/${id}/withdraw`, { confirm: true });
  assert.equal(withdrawn.status, 200);
  assert.equal(withdrawn.json.erased, true);
  assert.equal(withdrawn.json.receipt.kept, null);
  assert.match(withdrawn.json.receiptHash, /^[0-9a-f]{64}$/);

  const after = await get(`/api/session/${id}`);
  assert.equal(after.status, 404);

  const log = await get('/api/erasure-log');
  assert.equal(log.status, 200);
  assert.equal(log.json.verification.valid, true);
  assert.ok(log.json.entries.some(entry => entry.receipt.sessionId === id));
});
