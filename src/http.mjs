import fs from 'node:fs';
import path from 'node:path';
import { badRequest, tooLarge } from './errors.mjs';

/** Transport helpers. Nothing in this file knows what the endpoints mean. */

export const BODY_LIMIT_BYTES = 16 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
};

export function send(res, status, body, headers = {}) {
  const buffer = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, { 'Content-Length': buffer.length, ...headers });
  res.end(buffer);
}

export function sendJson(res, status, value, headers = {}) {
  send(res, status, value, { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', ...headers });
}

/**
 * Read a JSON object body.
 *
 * An oversized body is answered with 413 rather than a dropped socket: the request
 * is drained and the connection closed, so the client sees a sentence and not a
 * reset. Anything that is not a JSON object is refused here, so no handler has to
 * defend against `null`.
 */
export function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      req.removeListener('data', onData);
      req.resume(); // drain whatever is left so the response can be written
      fn(value);
    };

    const onData = chunk => {
      size += chunk.length;
      if (size > BODY_LIMIT_BYTES) {
        finish(reject, tooLarge(`Request body is larger than ${BODY_LIMIT_BYTES / 1024 / 1024} MB.`));
        return;
      }
      chunks.push(chunk);
    };

    req.on('data', onData);
    req.on('end', () => {
      if (settled) return;
      if (!chunks.length) return finish(resolve, {});
      let parsed;
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return finish(reject, badRequest('Body is not valid JSON.'));
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return finish(reject, badRequest('Body must be a JSON object.'));
      }
      finish(resolve, parsed);
    });
    req.on('error', err => finish(reject, err));
  });
}

/** Serve a file from `publicDir`, refusing anything that resolves outside it. */
export function serveStatic(res, pathname, publicDir) {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(publicDir, relative);
  if (file !== publicDir && !file.startsWith(publicDir + path.sep)) {
    return sendJson(res, 403, { error: 'That path is outside the public directory.' });
  }
  fs.readFile(file, (err, buffer) => {
    if (err) return sendJson(res, 404, { error: `No file at ${pathname}.` });
    send(res, 200, buffer, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
  });
}
