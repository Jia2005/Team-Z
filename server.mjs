import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadRateTable } from './src/rate-table.mjs';
import { extractAssets, extractDamage, visionConfig } from './src/vision.mjs';
import { CONSENT_TEXTS, CONSENT_VERSION, NOTICES, NOTICE_VERSION } from './src/consent.mjs';
import { HttpError } from './src/errors.mjs';
import { readJsonBody, send, sendJson, serveStatic } from './src/http.mjs';
import { appendErasure, readErasureLog, verifyErasureLog } from './src/erasure.mjs';
import {
  approveClaim,
  auditTrail,
  captureClaim,
  captureWalkthrough,
  claimPack,
  confirmRegister,
  editRegister,
  getSession,
  newSession,
  priceCover,
  affirmLines,
  reconcileClaim,
  recordConsent,
  view,
  withdrawConsent,
} from './src/session.mjs';

/**
 * The HTTP surface. Routing, wiring and the process lifecycle only: every rule about
 * what may happen when lives in src/session.mjs, and every rupee lives in src/.
 */

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const RUNTIME = path.join(ROOT, 'runtime');
const ERASURE_LOG = path.join(RUNTIME, 'erasure-log.jsonl');
const PORT = Number(process.env.PORT) || 4173;

const rateTable = loadRateTable(path.join(ROOT, 'data', 'rate-table.json'));

fs.mkdirSync(RUNTIME, { recursive: true });

const sessions = new Map();

/** What the journey needs. Passed in rather than imported there, so it can be tested. */
const deps = {
  rateTable,
  vision: { extractAssets, extractDamage },
  writePack: (session, pack) => fs.writeFileSync(path.join(RUNTIME, `claim-pack-${session.id}.md`), pack),
};

/** The session as the browser sees it, with the vision status read fresh each time. */
const snapshot = session => view(session, { rateTable, vision: visionConfig() });

function persist(session) {
  try {
    fs.writeFileSync(path.join(RUNTIME, `session-${session.id}.json`), JSON.stringify(session, null, 2));
  } catch (err) {
    // The session still works in memory; the on-disk copy is a convenience.
    console.error(`Could not write runtime/session-${session.id}.json: ${err.message}`);
  }
}

/** Route handlers receive (body, params) and return { status, body } or { status, text }. */
const routes = [
  {
    method: 'GET',
    pattern: /^\/api\/health$/,
    handle: () => {
      const vision = visionConfig();
      return {
        body: {
          ok: true,
          rateTableVersion: rateTable.version,
          vision: {
            provider: vision.provider,
            live: vision.live,
            hasKey: vision.hasKey,
            model: vision.live ? vision.model : null,
            region: vision.region,
          },
        },
      };
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/consent$/,
    handle: () => ({
      body: {
        noticeVersion: NOTICE_VERSION,
        consentVersion: CONSENT_VERSION,
        notices: NOTICES,
        consent: CONSENT_TEXTS,
        // Set DPDP_CONTACT to a real address before anyone outside the demo uses this.
        grievanceContact: process.env.DPDP_CONTACT || null,
      },
    }),
  },
  { method: 'GET', pattern: /^\/api\/rate-table$/, handle: () => ({ body: rateTable }) },

  {
    method: 'POST',
    pattern: /^\/api\/session$/,
    handle: body => {
      const session = newSession({ language: body.language });
      sessions.set(session.id, session);
      persist(session);
      return { status: 201, body: snapshot(session) };
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/session\/([\w-]+)$/,
    handle: (body, [, id]) => ({ body: snapshot(getSession(sessions, id)) }),
  },
  {
    method: 'POST',
    pattern: /^\/api\/session\/([\w-]+)\/consent$/,
    handle: (body, [, id]) => {
      const session = getSession(sessions, id);
      recordConsent(session, body);
      persist(session);
      return { body: snapshot(session) };
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/session\/([\w-]+)\/walkthrough$/,
    handle: async (body, [, id]) => {
      const session = getSession(sessions, id);
      await captureWalkthrough(session, body, deps);
      persist(session);
      return { body: snapshot(session) };
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/session\/([\w-]+)\/register\/edit$/,
    handle: (body, [, id]) => {
      const session = getSession(sessions, id);
      editRegister(session, body);
      persist(session);
      return { body: snapshot(session) };
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/session\/([\w-]+)\/register\/lock$/,
    handle: (body, [, id]) => {
      const session = getSession(sessions, id);
      confirmRegister(session);
      persist(session);
      return { body: snapshot(session) };
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/session\/([\w-]+)\/register\/affirm$/,
    handle: (body, [, id]) => {
      const session = getSession(sessions, id);
      affirmLines(session, body);
      persist(session);
      return { body: snapshot(session) };
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/session\/([\w-]+)\/withdraw$/,
    handle: (body, [, id]) => {
      const session = getSession(sessions, id);
      const receipt = withdrawConsent(session, body);
      const entry = appendErasure(ERASURE_LOG, receipt);

      // The pack survives only when it is the insurer's record of an approved claim.
      const packFile = path.join(RUNTIME, `claim-pack-${session.id}.md`);
      if (!receipt.kept && fs.existsSync(packFile)) fs.unlinkSync(packFile);
      const sessionFile = path.join(RUNTIME, `session-${session.id}.json`);
      if (fs.existsSync(sessionFile)) fs.unlinkSync(sessionFile);

      sessions.delete(session.id);
      return { body: { erased: true, receipt, receiptSeq: entry.seq, receiptHash: entry.hash } };
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/erasure-log$/,
    handle: () => ({ body: { verification: verifyErasureLog(ERASURE_LOG), entries: readErasureLog(ERASURE_LOG) } }),
  },
  {
    method: 'POST',
    pattern: /^\/api\/session\/([\w-]+)\/quote$/,
    handle: (body, [, id]) => {
      const session = getSession(sessions, id);
      priceCover(session, body, deps);
      persist(session);
      return { body: snapshot(session) };
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/session\/([\w-]+)\/claim\/extract$/,
    handle: async (body, [, id]) => {
      const session = getSession(sessions, id);
      await captureClaim(session, body, deps);
      persist(session);
      return { body: snapshot(session) };
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/session\/([\w-]+)\/claim\/reconcile$/,
    handle: (body, [, id]) => {
      const session = getSession(sessions, id);
      reconcileClaim(session, deps);
      persist(session);
      return { body: snapshot(session) };
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/session\/([\w-]+)\/claim\/approve$/,
    handle: (body, [, id]) => {
      const session = getSession(sessions, id);
      // approveClaim writes the pack through deps.writePack before recording the approval.
      approveClaim(session, body, deps);
      persist(session);
      return { body: snapshot(session) };
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/session\/([\w-]+)\/pack\.md$/,
    handle: (body, [, id]) => ({ text: claimPack(getSession(sessions, id)) }),
  },
  {
    method: 'GET',
    pattern: /^\/api\/session\/([\w-]+)\/audit$/,
    handle: (body, [, id]) => ({ body: auditTrail(getSession(sessions, id)) }),
  },
];

const server = http.createServer(async (req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname);
  } catch {
    return sendJson(res, 400, { error: 'Malformed request URL: the path is not valid percent-encoding.' });
  }

  if (!pathname.startsWith('/api/')) return serveStatic(res, pathname, PUBLIC);

  for (const route of routes) {
    const match = pathname.match(route.pattern);
    if (!match) continue;
    if (req.method !== route.method) return sendJson(res, 405, { error: `${route.method} required for ${pathname}.` });

    try {
      const body = req.method === 'POST' ? await readJsonBody(req) : {};
      const result = await route.handle(body, match);
      if (result.text != null) return send(res, 200, result.text, { 'Content-Type': 'text/markdown; charset=utf-8' });
      return sendJson(res, result.status || 200, result.body);
    } catch (err) {
      return fail(res, err);
    }
  }
  return sendJson(res, 404, { error: `No endpoint at ${pathname}.` });
});

/**
 * One place decides what the client is told. An HttpError carries a message written
 * for the person who caused it. Anything else is a bug: it is logged here and the
 * client gets a sentence with no internals in it.
 */
function fail(res, err) {
  const status = err instanceof HttpError ? err.statusCode : 500;
  if (status >= 500 && !(err instanceof HttpError)) console.error('Unhandled error:', err);
  const body =
    err instanceof HttpError
      ? { error: err.message }
      : { error: 'Something went wrong on the server. Nothing was priced, approved or paid. The server log has the detail.' };
  sendJson(res, status, body, status === 413 ? { Connection: 'close' } : {});
}

server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Stop the process using it, or start on another port: PORT=${PORT + 1} npm start`);
  } else if (err.code === 'EACCES') {
    console.error(`Not allowed to listen on port ${PORT}. Try a port above 1024: PORT=${PORT + 1} npm start`);
  } else {
    console.error(`Server could not start: ${err.message}`);
  }
  process.exit(1);
});

server.listen(PORT, () => {
  const vision = visionConfig();
  const port = server.address().port;
  console.log(`Dukaan Shield running at http://localhost:${port}`);
  console.log(
    `Rate table ${rateTable.version} · vision provider: ${vision.provider}${vision.live ? (vision.hasKey ? ` (${vision.model})` : ' — NO API KEY SET') : ' (seeded demo data)'}`
  );
});
