import { randomUUID } from 'node:crypto';

/** Response header that carries the correlation ID back to the caller. */
export const REQUEST_ID_HEADER = 'X-Request-ID';

/**
 * Attaches a server-generated correlation ID to every request.
 *
 * `crypto.randomUUID()` draws 122 random bits from the CSPRNG, so the ID is
 * unguessable and carries no request content, no counter, and no host or user
 * information. A client-supplied `X-Request-ID` is deliberately ignored rather
 * than echoed or parsed: honouring it would let a caller choose the value that
 * later appears in the error body and in the server log.
 *
 * Mounted as the first middleware, ahead of helmet, CORS, body parsing, CSRF
 * and rate limiting, so an error raised by any of them — not just by a route —
 * still reaches the client with an ID.
 *
 * @type {import('express').RequestHandler}
 */
export const requestIdMiddleware = (req, res, next) => {
  req.requestId = randomUUID();
  res.setHeader(REQUEST_ID_HEADER, req.requestId);
  next();
};
