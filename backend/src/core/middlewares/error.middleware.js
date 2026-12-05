import { config } from '../config/index.js';
import { AppError, ForbiddenError } from '../errors/errors.js';
import { toPrismaApplicationError } from '../errors/prisma-error.adapter.js';
import { logger } from '../utils/logger.js';

/**
 * Body-parser tags its own failures with `type` and `statusCode`, but the raw
 * messages embed request content (JSON fragments, byte counts) and the status
 * alone must never be treated as permission to echo a message to a client.
 * The recognised types are therefore translated into explicit, leak-free
 * application errors; every other status-carrying error is not trusted.
 * @see https://github.com/expressjs/body-parser#errors
 */
const SAFE_PARSER_ERRORS = new Map([
  // 400 — the body could not be read or parsed.
  [
    'entity.parse.failed',
    {
      statusCode: 400,
      code: 'MALFORMED_JSON',
      message: 'Request body is not valid JSON',
    },
  ],
  [
    'request.aborted',
    {
      statusCode: 400,
      code: 'REQUEST_ABORTED',
      message: 'Request was aborted before the body completed',
    },
  ],
  [
    'request.size.invalid',
    {
      statusCode: 400,
      code: 'REQUEST_SIZE_INVALID',
      message: 'Request body size does not match the declared length',
    },
  ],
  [
    'querystring.parse.rangeError',
    {
      statusCode: 400,
      code: 'BAD_REQUEST',
      message: 'Request body could not be parsed',
    },
  ],
  // 403 — the body failed the configured verification hook.
  [
    'entity.verify.failed',
    {
      statusCode: 403,
      code: 'FORBIDDEN',
      message: 'Request body failed verification',
    },
  ],
  // 413 — the body is larger or more complex than the configured limit.
  [
    'entity.too.large',
    {
      statusCode: 413,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Request body exceeds the allowed size',
    },
  ],
  [
    'parameters.too.many',
    {
      statusCode: 413,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Request body contains too many parameters',
    },
  ],
  // 415 — an encoding we do not accept. The raw messages echo a value taken
  // from the request headers, so they are replaced rather than forwarded.
  [
    'charset.unsupported',
    {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Request body charset is not supported',
    },
  ],
  [
    'encoding.unsupported',
    {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Request body encoding is not supported',
    },
  ],
]);

/**
 * `multer` raises its own `MulterError` for the configured upload limits. Only
 * the size limit is mapped in this stage. Its message is owned by the library
 * and the error may also carry the client-supplied filename, so neither is ever
 * forwarded: the client receives a fixed, content-free sentence instead. The
 * class name is checked together with the code so an unrelated error that
 * happens to use `LIMIT_FILE_SIZE` is not trusted.
 * @see https://github.com/expressjs/multer#error-handling
 */
const MULTER_ERRORS = new Map([
  [
    'LIMIT_FILE_SIZE',
    {
      statusCode: 413,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Uploaded file exceeds the allowed size',
    },
  ],
]);

/**
 * Upstream middleware errors that used to reach the client only because they
 * happened to carry a `statusCode`. Each is now mapped to one of our own errors
 * explicitly, reproducing the status, message and code that were already being
 * returned so no shipped response changes shape.
 */
const RECOGNISED_UPSTREAM_ERRORS = new Map([
  // csrf-csrf rejects a missing or invalid double-submit pair with this code.
  [
    'EBADCSRFTOKEN',
    () => new ForbiddenError('invalid csrf token', 'EBADCSRFTOKEN'),
  ],
]);

/**
 * Stage 2: the stable code for a status whose error does not declare one, so
 * every handled error carries a machine-readable `code` without forcing each
 * call site to invent a string. `HTTP_ERROR` is the neutral fallback for a
 * status outside this table.
 */
const DEFAULT_STATUS_CODES = new Map([
  [400, 'BAD_REQUEST'],
  [401, 'UNAUTHORIZED'],
  [403, 'FORBIDDEN'],
  [404, 'NOT_FOUND'],
  [409, 'CONFLICT'],
  [413, 'PAYLOAD_TOO_LARGE'],
  [415, 'UNSUPPORTED_MEDIA_TYPE'],
  [422, 'UNPROCESSABLE_ENTITY'],
  [429, 'RATE_LIMITED'],
  [500, 'INTERNAL_ERROR'],
  [503, 'SERVICE_UNAVAILABLE'],
]);

/**
 * Stage 3: unexpected errors are masked in every environment except
 * `development`, where the original message stays available for local
 * debugging. A stack trace is never placed in a response body in any
 * environment.
 */
const GENERIC_MASKED_MESSAGE = 'Internal Server Error';
const GENERIC_MASKED_CODE = 'INTERNAL_ERROR';

/**
 * Properties that carry request content. body-parser, for example, attaches the
 * raw request body to a parse failure as `body`, so logging such an error
 * verbatim would write credentials to disk.
 */
const UNLOGGABLE_ERROR_KEYS = new Set([
  'body',
  'rawBody',
  'headers',
  'cookies',
  'query',
  'params',
  'request',
  'response',
  'config',
]);

/**
 * Returns an error that is safe to hand to the logger. The original object is
 * passed through when it carries no request content; otherwise the payload keys
 * are dropped from a shallow copy so the message and stack survive.
 * @param {unknown} err
 * @returns {unknown}
 */
function loggableError(err) {
  if (!err || typeof err !== 'object') return err;

  const unsafe = Object.keys(err).filter((key) =>
    UNLOGGABLE_ERROR_KEYS.has(key),
  );
  if (unsafe.length === 0) return err;

  const copy = {
    ...err,
    name: err.name,
    message: err.message,
    stack: err.stack,
  };
  for (const key of unsafe) delete copy[key];
  return copy;
}

/**
 * Resolves an error that is safe to describe to the client, or `null` when the
 * error is unexpected and must be masked.
 * @param {unknown} err
 * @returns {AppError|null}
 */
function toSafeApplicationError(err) {
  if (err instanceof AppError) return err;

  // Stage 4 — Prisma first, and before any other branch can decide to trust
  // this error. The adapter classifies only the Prisma classes it explicitly
  // knows, by `instanceof` rather than by a bare `code` string, and returns
  // `null` for everything else, so every non-Prisma error keeps exactly the
  // handling it had before this stage. Placing it here also means a Prisma
  // failure can never be echoed from the masked branch in `development`, whose
  // message would otherwise carry SQL, parameters or constraint names.
  const prismaMapping = toPrismaApplicationError(err);
  if (prismaMapping) return prismaMapping;

  const parserMapping = SAFE_PARSER_ERRORS.get(err?.type);
  if (parserMapping) {
    return new AppError(
      parserMapping.message,
      parserMapping.statusCode,
      true,
      parserMapping.code,
    );
  }

  if (err?.name === 'MulterError') {
    const multerMapping = MULTER_ERRORS.get(err.code);
    if (multerMapping) {
      return new AppError(
        multerMapping.message,
        multerMapping.statusCode,
        true,
        multerMapping.code,
      );
    }
  }

  const recognised = RECOGNISED_UPSTREAM_ERRORS.get(err?.code);
  return recognised ? recognised() : null;
}

/**
 * Most diagnostic name available for the log line. The app's own error classes
 * do not override `Error.prototype.name`, so `err.name` reports `Error` for an
 * `AppError` while the constructor name reports the class that was actually
 * thrown — which is what an operator needs to tell an application error from a
 * `MulterError`, a parser failure or a driver error.
 * @param {unknown} err
 * @returns {string|null}
 */
function errorNameOf(err) {
  if (!err || typeof err !== 'object') return null;
  return err.constructor?.name ?? err.name ?? null;
}

/**
 * Diagnostic context attached to the log line. Deliberately limited to
 * identifiers: request bodies, headers, cookies, query strings and
 * credentials are never included. `path` carries no query string, so a value
 * passed as `?token=` cannot reach the log through this field.
 * @param {import('express').Request} req
 * @param {number} statusCode
 * @param {string|null} code
 * @param {string|null} [errorName] Name of the class that was thrown.
 */
function requestContext(req, statusCode, code, errorName = null) {
  return {
    requestId: req?.requestId ?? null,
    method: req?.method ?? null,
    // The query string is dropped: it may carry tokens or credentials.
    path: req?.originalUrl?.split('?')[0] ?? null,
    status: statusCode,
    code: code ?? null,
    userId: req?.user?.userId ?? null,
    errorName,
  };
}

/**
 * Single Express error handler. Only explicit application errors and the
 * recognised parser failures are described to the client; anything else is
 * reported as a generic server error outside development while the full error
 * stays on the server.
 *
 * Every handled error answers the Stage 3 envelope
 * `{ status: 'error', code, message, requestId, errors? }`, where `requestId`
 * repeats the value of the `X-Request-ID` response header.
 */
export const errorHandler = (err, req, res, _next) => {
  const safeError = toSafeApplicationError(err);

  if (safeError) {
    const statusCode = safeError.statusCode || 500;
    const code =
      safeError.code ?? DEFAULT_STATUS_CODES.get(statusCode) ?? 'HTTP_ERROR';
    const context = requestContext(req, statusCode, code, errorNameOf(err));

    // Expected 4xx outcomes stay at `warn`; only genuine server-side failures
    // are logged as errors.
    if (statusCode >= 500) {
      logger.error(loggableError(err), context);
    } else {
      logger.warn(
        `${context.method} ${context.path} -> ${statusCode}`,
        context,
      );
    }

    const body = {
      status: 'error',
      code,
      message: safeError.message,
      requestId: req?.requestId ?? null,
    };

    // Field-level detail is copied only when the error actually carries some,
    // so a response never grows an empty `errors: []`.
    if (Array.isArray(safeError.details) && safeError.details.length > 0) {
      body.errors = safeError.details;
    }

    return res.status(statusCode).json(body);
  }

  // Not an explicitly safe error: mask it for the client, keep it server-side.
  logger.error(
    loggableError(err),
    requestContext(req, 500, GENERIC_MASKED_CODE, errorNameOf(err)),
  );

  return res.status(500).json({
    status: 'error',
    code: GENERIC_MASKED_CODE,
    message:
      config.env === 'development'
        ? (err?.message ?? GENERIC_MASKED_MESSAGE)
        : GENERIC_MASKED_MESSAGE,
    requestId: req?.requestId ?? null,
  });
};

/**
 * JSON fallback for unmatched API routes. Mounted under `/api` only, so
 * non-API paths keep their existing (non-JSON) fallback behaviour.
 */
export const notFoundHandler = (req, res) => {
  res.status(404).json({
    status: 'error',
    code: 'NOT_FOUND',
    message: 'Route not found',
    requestId: req?.requestId ?? null,
  });
};
