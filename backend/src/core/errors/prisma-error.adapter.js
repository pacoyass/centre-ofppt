import { Prisma } from '@prisma/client';
import { AppError } from './errors.js';

/**
 * Stage 4 — the single Prisma → `AppError` adapter.
 *
 * A Prisma failure carries server-side detail in its `message` and `meta`: SQL
 * text, bind parameters, column names, table names, constraint names and
 * sometimes the connection target. None of it may reach a client, in **any**
 * environment. Centralising the decision here is what makes that guarantee
 * hold even in `development`, where the central handler otherwise echoes an
 * unexpected error's own message.
 *
 * ## What it recognises
 *
 * Prisma ORM 7 (`@prisma/client`) re-exports **no** named error class, so its
 * five classes are reached through the `Prisma` runtime namespace. Recognition
 * is by `instanceof`, so an unrelated object that merely carries
 * `code: 'P2002'` cannot borrow a 409. An `AppError` is never re-wrapped.
 *
 * ## Why the fallback is a masked 500
 *
 * Only cases whose meaning is unambiguous are converted. Everything else —
 * including Prisma's own client validation and programming errors — becomes a
 * masked `500`. Prisma client validation failures are *our* bugs, not the
 * caller's input, so they must never be reported as `VALIDATION_FAILED`, and
 * their raw message (which quotes the offending query) must never be echoed.
 *
 * ## No cycles
 *
 * This module imports the `Prisma` **namespace**, not the client instance from
 * `core/config/prisma.js`, and nothing in the error architecture imports this
 * module except `error.middleware.js`. There is therefore no cycle between the
 * client, the error classes and the middleware, and importing the adapter
 * constructs no client and opens no connection.
 */

/** The client's own marker for "our bug, not the caller's input". */
const INTERNAL_STATUS = 500;
const INTERNAL_CODE = 'INTERNAL_ERROR';

/**
 * Kept byte-identical to the central handler's generic message so a Prisma
 * failure and any other unexpected failure are indistinguishable to a client.
 * A test asserts the two stay equal, so a future divergence fails the suite
 * instead of silently splitting the contract.
 */
const INTERNAL_MESSAGE = 'Internal Server Error';

const UNAVAILABLE_STATUS = 503;
const UNAVAILABLE_CODE = 'SERVICE_UNAVAILABLE';
const UNAVAILABLE_MESSAGE = 'Service temporarily unavailable';

const CONFLICT_STATUS = 409;
const CONFLICT_CODE = 'CONFLICT';
const CONFLICT_MESSAGE = 'The request conflicts with an existing record';

/**
 * Known request-error codes meaning "the database cannot serve this request
 * right now, and retrying may succeed".
 *
 * Deliberately excluded, and left as masked `500`s:
 *
 * - `P1000` (database authentication failed) and `P1010` (user denied access)
 *   are credential/configuration defects, not transient outages. Answering
 *   `503` would invite a retry that cannot ever succeed.
 * - `P1011` (TLS failure) is a configuration defect for the same reason.
 * - `P1012` (schema validation) is a deployment defect.
 *
 * @type {Set<string>}
 */
const UNAVAILABLE_CODES = new Set([
  'P1001', // the database server cannot be reached
  'P1002', // the connection attempt timed out
  'P1008', // the operation timed out
  'P1017', // the server closed the connection
  'P2024', // the connection pool could not hand out a connection in time
]);

/**
 * Known request-error codes meaning a unique constraint rejected the write.
 *
 * This is the one generic mapping, and it is allowed precisely because it is
 * generic: the response says a conflict happened and nothing about *which*
 * index, column, table or resource was involved. The specific domain codes that
 * services already produce — `CLASS_CODE_TAKEN`, `CLASS_NAME_TAKEN`,
 * `STUDENT_EMAIL_TAKEN`, `DUPLICATE_ENROLLMENT` — are thrown as `AppError`s
 * before this adapter is ever consulted, so none of them is replaced.
 *
 * @type {Set<string>}
 */
const CONFLICT_CODES = new Set(['P2002']);

/**
 * Codes intentionally **not** mapped, kept here as the written record of why
 * (see `docs/architecture/api_contracts.md` § 1.6):
 *
 * - `P2003` foreign-key violation covers two opposite situations — a missing
 *   referenced row and a delete blocked by existing children — which imply
 *   different statuses, so no single status would be accurate.
 * - `P2025` required record not found refers to the target of a `update`/
 *   `delete`, which need not be the resource named in the URL. A global 404
 *   would change the meaning of a race in the middle of an operation and would
 *   collide with the ownership-privacy `404` equivalence that services decide
 *   themselves. Services that know the domain meaning still translate it.
 * - `P2034` write conflict / deadlock belongs to a service-level retry loop;
 *   reporting it as "temporarily unavailable" would misdescribe a write
 *   collision.
 * - `P2021` / `P2022` (missing table / column) are migration drift, i.e. our
 *   defect; the masked `500` already keeps the table and column names out of
 *   the response.
 */

/**
 * `true` when the value is one of the Prisma error classes this adapter knows.
 * Application errors are excluded on purpose: an `AppError` has already been
 * classified and must never be re-wrapped or masked.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isPrismaError(error) {
  if (!error || typeof error !== 'object') return false;
  if (error instanceof AppError) return false;

  return (
    error instanceof Prisma.PrismaClientKnownRequestError ||
    error instanceof Prisma.PrismaClientUnknownRequestError ||
    error instanceof Prisma.PrismaClientInitializationError ||
    error instanceof Prisma.PrismaClientValidationError ||
    error instanceof Prisma.PrismaClientRustPanicError
  );
}

/**
 * Builds the mapped error and keeps the original as an internal `cause`.
 *
 * `cause` is never serialised into a response: the envelope is built from
 * `status`, `code`, `message` and an optional `errors` array only. It exists so
 * that a service which throws the adapted error, rather than letting the
 * original propagate, still leaves the driver error available to the logger.
 *
 * @param {Error} original
 * @param {{statusCode: number, code: string, message: string, isOperational: boolean}} mapping
 * @returns {AppError}
 */
function toMappedError(original, mapping) {
  const mapped = new AppError(
    mapping.message,
    mapping.statusCode,
    mapping.isOperational,
    mapping.code,
  );
  mapped.cause = original;
  return mapped;
}

/**
 * `503` mapping for a recognised transient availability failure.
 * @param {Error} original
 * @returns {AppError}
 */
function unavailable(original) {
  return toMappedError(original, {
    statusCode: UNAVAILABLE_STATUS,
    code: UNAVAILABLE_CODE,
    message: UNAVAILABLE_MESSAGE,
    // Retrying may legitimately succeed, so this is an expected outcome.
    isOperational: true,
  });
}

/**
 * Masked `500` mapping: a recognised Prisma failure we do not answer directly.
 * @param {Error} original
 * @returns {AppError}
 */
function internal(original) {
  return toMappedError(original, {
    statusCode: INTERNAL_STATUS,
    code: INTERNAL_CODE,
    message: INTERNAL_MESSAGE,
    // A programming, schema or unrecognised driver failure is not an expected
    // operational outcome.
    isOperational: false,
  });
}

/**
 * Translates a recognised Prisma failure into a safe `AppError`.
 *
 * Returns `null` when the value is not a Prisma error, so a caller can fall
 * through to its existing handling — that is what keeps this adapter additive
 * and lets services translate specific indexes into their own domain codes
 * first.
 *
 * @param {unknown} error
 * @returns {AppError|null}
 */
export function toPrismaApplicationError(error) {
  if (!isPrismaError(error)) return null;

  // An initialisation failure is only "unavailable" when the client reports a
  // transient code; a schema or credential problem stays a masked 500.
  if (error instanceof Prisma.PrismaClientInitializationError) {
    return UNAVAILABLE_CODES.has(error.errorCode)
      ? unavailable(error)
      : internal(error);
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (UNAVAILABLE_CODES.has(error.code)) return unavailable(error);

    if (CONFLICT_CODES.has(error.code)) {
      return toMappedError(error, {
        statusCode: CONFLICT_STATUS,
        code: CONFLICT_CODE,
        message: CONFLICT_MESSAGE,
        // A rejected duplicate is an expected outcome of a concurrent write.
        isOperational: true,
      });
    }
  }

  // Validation, unknown-request, rust-panic and every unmapped known code.
  return internal(error);
}
