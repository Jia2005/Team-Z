/**
 * Two kinds of failure live in this codebase, and they are handled differently.
 *
 *   HttpError  an expected failure caused by the request: a missing consent, an
 *              out-of-range cover option, an unknown session. Its message is
 *              written for the person who caused it and is sent to the client as
 *              `{ error: "..." }` with the matching status.
 *
 *   Error      anything else is a bug. The server logs it and answers with a
 *              generic 500, so no stack trace or internal detail reaches a browser.
 *
 * Throw `badRequest`/`conflict`/... rather than building an Error by hand, so the
 * client-facing message and the status can never drift apart.
 */
export class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
  }
}

export const badRequest = message => new HttpError(400, message);
export const notFound = message => new HttpError(404, message);
export const conflict = message => new HttpError(409, message);
export const tooLarge = message => new HttpError(413, message);
export const upstream = message => new HttpError(502, message);
