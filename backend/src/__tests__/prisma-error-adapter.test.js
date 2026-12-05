import { Writable } from 'node:stream';
import { Prisma } from '@prisma/client';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import winston from 'winston';

// The error handler reads `config.env` when it runs, so a mutable mock covers
// the development, test and production branches without reloading modules.
vi.mock('../core/config/index.js', () => ({ config: { env: 'test' } }));

import { config } from '../core/config/index.js';
import {
  AppError,
  ConflictError,
  NotFoundError,
} from '../core/errors/errors.js';
import {
  isPrismaError,
  toPrismaApplicationError,
} from '../core/errors/prisma-error.adapter.js';
import { errorHandler } from '../core/middlewares/error.middleware.js';
import { requestIdMiddleware } from '../core/middlewares/request-id.middleware.js';
import { logger } from '../core/utils/logger.js';

/**
 * Stage 4 — the Prisma error adapter.
 *
 * ## What this file proves
 *
 * - **Recognition is by class, not by string.** A `PrismaClientKnownRequestError`
 *   built from the installed package is recognised; a plain `Error` that merely
 *   carries `code: 'P2002'` is not, so an unrelated error cannot borrow a
 *   mapping.
 * - **Only unambiguous cases are converted.** A unique violation is a `409`,
 *   a transient connectivity failure is a `503`, and everything else — Prisma's
 *   own validation and programming errors included — is a masked `500`.
 * - **Nothing internal reaches the client.** No Prisma message, SQL, bind
 *   parameter, constraint name, table name, connection string or stack appears
 *   in a response body in *any* environment, `development` included.
 * - **Existing behaviour is preserved.** Application errors, including the
 *   service-level domain codes (`CLASS_CODE_TAKEN`, `CLASS_NAME_TAKEN`,
 *   `STUDENT_EMAIL_TAKEN`, `DUPLICATE_ENROLLMENT`) and the admin `P2025` → `404`,
 *   pass through untouched, and a non-Prisma error keeps exactly the handling it
 *   had before this stage.
 *
 * ## Isolation
 *
 * Prisma error instances are constructed in memory from the real classes and no
 * client is ever instantiated, so this suite touches no database. `P2002` and
 * friends are *values* here, not simulated outcomes: the point of the stage is
 * what happens to a driver error once it exists.
 */

const CLIENT_VERSION = Prisma.prismaVersion.client;

/**
 * Substrings that must never appear in a response body. Each is placed inside a
 * Prisma error's own `message` or `meta`, which is exactly where a real failure
 * keeps the offending SQL, the constraint or the connection target.
 */
const SENTINELS = {
  sql: 'SELECT * FROM "StudentProfile" WHERE "email" = $1',
  constraint: 'users_email_key',
  table: 'StudentProfile',
  credentials: 'postgresql://topos:sup3r-s3cret@db.internal:5432/ofppt_issam',
  stack: 'at PrismaClient._request',
};

const HEADER = 'x-request-id';

let captured = [];
let captureTransport = null;

beforeEach(() => {
  config.env = 'test';
  captured = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      captured.push(chunk.toString());
      callback();
    },
  });
  captureTransport = new winston.transports.Stream({ stream });
  logger.add(captureTransport);
});

afterEach(() => {
  if (captureTransport) logger.remove(captureTransport);
  captureTransport = null;
});

/** Lets the log stream drain, then returns the parsed records it produced. */
async function logRecords() {
  await new Promise((resolve) => setTimeout(resolve, 60));
  return captured.map((line) => JSON.parse(line));
}

/**
 * A real `PrismaClientKnownRequestError`, with a leaky message by default.
 *
 * The constructor takes `(message, { code, clientVersion, meta })` in the
 * installed build; the shape was read off the package rather than assumed.
 */
function knownError(code, { meta, message, clientVersion } = {}) {
  return new Prisma.PrismaClientKnownRequestError(
    message ?? `${SENTINELS.sql} (${SENTINELS.constraint})`,
    { code, clientVersion: clientVersion ?? CLIENT_VERSION, meta },
  );
}

/**
 * The real `PrismaClientInitializationError` takes positional
 * `(message, clientVersion, errorCode)` in the installed build — the
 * `{ clientVersion, errorCode }` options object does not populate `errorCode`,
 * so a test written that way would silently assert nothing.
 */
function initError(errorCode) {
  return new Prisma.PrismaClientInitializationError(
    SENTINELS.credentials,
    CLIENT_VERSION,
    errorCode,
  );
}

const validationError = () =>
  new Prisma.PrismaClientValidationError(SENTINELS.sql, {
    clientVersion: CLIENT_VERSION,
  });

const unknownRequestError = () =>
  new Prisma.PrismaClientUnknownRequestError(SENTINELS.sql, {
    clientVersion: CLIENT_VERSION,
  });

const rustPanicError = () =>
  new Prisma.PrismaClientRustPanicError(SENTINELS.stack, {
    clientVersion: CLIENT_VERSION,
  });

/**
 * Every error that carries Prisma internals in its message or metadata. Used by
 * the leak sweep, so a new mapping cannot be added without also being checked
 * for disclosure.
 */
const LEAKY_ERRORS = () => [
  knownError('P2002', { meta: { target: [SENTINELS.constraint] } }),
  knownError('P2003', { meta: { field_name: SENTINELS.constraint } }),
  knownError('P2025', { meta: { modelName: SENTINELS.table } }),
  knownError('P2024', { meta: { connectionString: SENTINELS.credentials } }),
  knownError('P2034'),
  knownError('P2021', { meta: { table: SENTINELS.table } }),
  initError('P1001'),
  initError('P1012'),
  initError(undefined),
  validationError(),
  unknownRequestError(),
  rustPanicError(),
];

/** Minimal app: the same middleware the real server mounts, in the same order. */
function createApp(error) {
  const app = express();
  app.use(requestIdMiddleware);
  app.get('/api/boom', () => {
    throw error;
  });
  app.use(errorHandler);
  return app;
}

const get = (error) => request(createApp(error)).get('/api/boom');

describe('recognising Prisma failures — by class, never by a bare code', () => {
  it('recognises every error class the installed client exposes', () => {
    expect(isPrismaError(knownError('P2002'))).toBe(true);
    expect(isPrismaError(initError('P1001'))).toBe(true);
    expect(isPrismaError(validationError())).toBe(true);
    expect(isPrismaError(unknownRequestError())).toBe(true);
    expect(isPrismaError(rustPanicError())).toBe(true);
  });

  it('does not recognise a look-alike that merely carries a Prisma code', () => {
    const lookAlike = Object.assign(new Error('database is down'), {
      code: 'P2002',
      meta: { target: [SENTINELS.constraint] },
    });

    expect(isPrismaError(lookAlike)).toBe(false);
    expect(toPrismaApplicationError(lookAlike)).toBeNull();
  });

  it('does not recognise non-objects', () => {
    for (const value of [null, undefined, 'P2002', 42, Symbol('x')]) {
      expect(isPrismaError(value)).toBe(false);
      expect(toPrismaApplicationError(value)).toBeNull();
    }
  });

  it('leaves a look-alike on the pre-Stage-4 path in every environment', async () => {
    const lookAlike = Object.assign(new Error('database is down'), {
      code: 'P2002',
    });

    config.env = 'test';
    const masked = await get(lookAlike);
    expect(masked.status).toBe(500);
    expect(masked.body.message).toBe('Internal Server Error');

    // The development-only echo is an existing, deliberate behaviour for errors
    // that are not Prisma's; the adapter must not have changed it.
    config.env = 'development';
    const echoed = await get(lookAlike);
    expect(echoed.status).toBe(500);
    expect(echoed.body.message).toBe('database is down');
  });
});

describe('unique-constraint failures — P2002', () => {
  it('answers a generic 409 that names no resource', async () => {
    const res = await get(knownError('P2002', { meta: { target: ['email'] } }));

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      status: 'error',
      code: 'CONFLICT',
      message: 'The request conflicts with an existing record',
      requestId: res.headers[HEADER],
    });
  });

  it('never derives a message or code from the constraint target', async () => {
    const res = await get(
      knownError('P2002', { meta: { target: [SENTINELS.constraint] } }),
    );

    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain(SENTINELS.constraint);
    expect(serialized).not.toContain('email');
    expect(serialized).not.toContain(SENTINELS.table);
  });

  it('is never a successful response', async () => {
    const res = await get(knownError('P2002'));

    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it.each([
    ['CLASS_CODE_TAKEN', 'A class with this code already exists', 409],
    ['CLASS_NAME_TAKEN', 'A class with this name already exists', 409],
    ['STUDENT_EMAIL_TAKEN', 'A user with this email already exists', 409],
    ['DUPLICATE_ENROLLMENT', 'This student is already enrolled', 409],
  ])('keeps the established %s domain mapping instead of CONFLICT', async (code, message, status) => {
    const res = await get(new ConflictError(message, code));

    expect(res.status).toBe(status);
    expect(res.body).toMatchObject({
      status: 'error',
      code,
      message,
      requestId: expect.any(String),
    });
    expect(res.body.code).not.toBe('CONFLICT');
  });

  it('does not re-wrap the error a service already translated', () => {
    const translated = new ConflictError(
      'A class with this code already exists',
      'CLASS_CODE_TAKEN',
    );

    expect(toPrismaApplicationError(translated)).toBeNull();
  });
});

describe('foreign-key failures — P2003', () => {
  it('stays a masked 500 rather than guessing between missing-parent and restrict', async () => {
    const res = await get(
      knownError('P2003', { meta: { field_name: SENTINELS.constraint } }),
    );

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('INTERNAL_ERROR');
  });

  it('exposes no constraint, field or table name', async () => {
    const res = await get(
      knownError('P2003', {
        meta: { field_name: SENTINELS.constraint, modelName: SENTINELS.table },
      }),
    );

    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain(SENTINELS.constraint);
    expect(serialized).not.toContain(SENTINELS.table);
    expect(serialized).not.toContain('field_name');
  });
});

describe('missing records — P2025', () => {
  it('is not globally converted into a resource-specific 404', async () => {
    const res = await get(
      knownError('P2025', {
        meta: { modelName: 'User', cause: 'Record to update not found' },
      }),
    );

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('INTERNAL_ERROR');
    expect(res.body.code).not.toBe('NOT_FOUND');
    expect(res.status).not.toBe(404);
  });

  it('answers identically for two different unknown records, so nothing is enumerable', async () => {
    const first = await get(
      knownError('P2025', { message: 'Record to update not found: user-aaa' }),
    );
    const second = await get(
      knownError('P2025', { message: 'Record to update not found: user-bbb' }),
    );

    const { requestId: firstId, ...firstBody } = first.body;
    const { requestId: secondId, ...secondBody } = second.body;

    expect(firstBody).toEqual(secondBody);
    expect(typeof firstId).toBe('string');
    expect(typeof secondId).toBe('string');
    expect(JSON.stringify(firstBody)).not.toContain('user-aaa');
    expect(JSON.stringify(secondBody)).not.toContain('user-bbb');
  });

  it('leaves a service that knows the domain meaning in control of the 404', async () => {
    // `admin.service.js` turns its own P2025 into this error before the adapter
    // is consulted, so the specific message it chose must survive.
    const res = await get(new NotFoundError("User 'user-9' not found"));

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({
      status: 'error',
      code: 'NOT_FOUND',
      message: "User 'user-9' not found",
    });
  });
});

describe('availability failures', () => {
  it.each([
    'P1001',
    'P1002',
    'P1008',
    'P1017',
    'P2024',
  ])('maps the transient code %s to a safe 503', async (code) => {
    const res = await get(knownError(code));

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      status: 'error',
      code: 'SERVICE_UNAVAILABLE',
      message: 'Service temporarily unavailable',
      requestId: res.headers[HEADER],
    });
  });

  it('maps an initialisation failure carrying a transient code to the same 503', async () => {
    const res = await get(initError('P1001'));

    expect(res.status).toBe(503);
    expect(res.body.code).toBe('SERVICE_UNAVAILABLE');
  });

  it.each([
    'P1000',
    'P1010',
    'P1011',
    'P1012',
    undefined,
  ])('keeps the non-transient initialisation code %s a masked 500', async (errorCode) => {
    const res = await get(initError(errorCode));

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('INTERNAL_ERROR');
    expect(res.body.message).not.toBe('Service temporarily unavailable');
  });

  it('never discloses the host, port, database or credentials', async () => {
    const res = await get(initError('P1001'));

    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain(SENTINELS.credentials);
    expect(serialized).not.toContain('db.internal');
    expect(serialized).not.toContain('5432');
    expect(serialized).not.toContain('sup3r-s3cret');
  });
});

describe('validation, programming and unknown failures', () => {
  it('does not report a Prisma validation error as user input validation', async () => {
    const res = await get(validationError());

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('INTERNAL_ERROR');
    expect(res.body.code).not.toBe('VALIDATION_FAILED');
    expect(res.status).not.toBe(400);
    expect(res.body.errors).toBeUndefined();
  });

  it.each([
    ['an unclassified request error', unknownRequestError],
    ['an engine panic', rustPanicError],
    ['an unmapped known code', () => knownError('P2034')],
    [
      'a missing table',
      () => knownError('P2021', { meta: { table: SENTINELS.table } }),
    ],
  ])('returns a safe 500 for %s', async (_label, build) => {
    const res = await get(build());

    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({
      status: 'error',
      code: 'INTERNAL_ERROR',
      message: 'Internal Server Error',
      requestId: expect.any(String),
    });
  });

  it('agrees with the central handler\u2019s generic message', async () => {
    // The adapter owns a copy of the generic sentence instead of importing it
    // (which would point the whole Prisma runtime at the middleware). This is
    // the guard that keeps the two byte-identical.
    const adaptedInTest = await get(knownError('P2034'));
    const plainInTest = await get(new Error('plain'));

    config.env = 'production';
    const adaptedInProd = await get(knownError('P2034'));
    const plainInProd = await get(new Error('plain'));

    expect(adaptedInTest.body.message).toBe('Internal Server Error');
    expect(adaptedInTest.body.message).toBe(plainInTest.body.message);
    expect(adaptedInProd.body.message).toBe(plainInProd.body.message);
  });
});

describe('no Prisma internals reach the client', () => {
  it.each([
    'development',
    'production',
    'test',
  ])('withholds every internal detail in %s', async (env) => {
    config.env = env;

    for (const error of LEAKY_ERRORS()) {
      const res = await get(error);
      const serialized = JSON.stringify(res.body);

      for (const sentinel of Object.values(SENTINELS)) {
        expect(serialized).not.toContain(sentinel);
      }
      expect(serialized).not.toContain(CLIENT_VERSION);
      expect(serialized).not.toContain('clientVersion');
      expect(serialized).not.toContain('"stack"');
      expect(serialized).not.toContain('"cause"');
      expect(res.status).toBeGreaterThanOrEqual(400);
    }
  });

  it('does not echo the driver message even where unexpected errors are echoed', async () => {
    config.env = 'development';

    const error = knownError('P2002', { meta: { target: ['email'] } });
    const res = await get(error);

    expect(res.body.message).not.toBe(error.message);
    expect(JSON.stringify(res.body)).not.toContain(SENTINELS.sql);
  });
});

describe('the original error and application errors', () => {
  it('keeps the original error as an internal cause', () => {
    const original = knownError('P2002', { meta: { target: ['email'] } });
    const mapped = toPrismaApplicationError(original);

    expect(mapped).toBeInstanceOf(AppError);
    expect(mapped.cause).toBe(original);
    expect(mapped.statusCode).toBe(409);
    expect(mapped.code).toBe('CONFLICT');
  });

  it('keeps the cause for an availability failure too', () => {
    const original = initError('P1001');

    expect(toPrismaApplicationError(original).cause).toBe(original);
  });

  it('never re-wraps or masks an existing application error', () => {
    const appError = new AppError('Custom failure', 409, true, 'CUSTOM_CODE');

    expect(isPrismaError(appError)).toBe(false);
    expect(toPrismaApplicationError(appError)).toBeNull();
  });

  it('preserves an application error through the handler unchanged', async () => {
    const res = await get(
      new AppError('Custom failure', 409, true, 'CUSTOM_CODE'),
    );

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      status: 'error',
      code: 'CUSTOM_CODE',
      message: 'Custom failure',
      requestId: expect.any(String),
    });
  });
});

describe('correlation and structured diagnostics', () => {
  it('logs an adapted 500 with the driver class, the request id and the stack', async () => {
    const res = await get(knownError('P2034'));
    const records = await logRecords();
    const record = records.find((r) => r.requestId === res.headers[HEADER]);

    expect(record).toBeDefined();
    expect(record).toMatchObject({
      level: 'error',
      method: 'GET',
      path: '/api/boom',
      status: 500,
      // Winston's `errors` format spreads the Error's own enumerable properties
      // over the log context, so the driver's own `code` wins over the one the
      // context carries. The client is told `INTERNAL_ERROR`; the operator gets
      // the Prisma code. Both are pinned by the test below.
      code: 'P2034',
      errorName: 'PrismaClientKnownRequestError',
      requestId: res.headers[HEADER],
    });
    // The driver's own stack stays on the server, where it is useful.
    expect(record.stack).toMatch(/prisma-error-adapter\.test\.js/);
  });

  it('keeps the response code and the driver code distinguishable', async () => {
    const res = await get(knownError('P2034'));
    const records = await logRecords();
    const record = records.find((r) => r.requestId === res.headers[HEADER]);

    expect(res.body.code).toBe('INTERNAL_ERROR');
    expect(record.code).toBe('P2034');
    expect(record.status).toBe(500);
    expect(record.requestId).toBe(res.headers[HEADER]);
  });

  it('keeps the driver metadata server-side, where it is useful', async () => {
    const res = await get(
      knownError('P2021', { meta: { table: SENTINELS.table } }),
    );
    const records = await logRecords();
    const record = records.find((r) => r.requestId === res.headers[HEADER]);

    // Same request: nothing internal in the body, the detail in the log.
    expect(JSON.stringify(res.body)).not.toContain(SENTINELS.table);
    expect(record.meta).toMatchObject({ table: SENTINELS.table });
    expect(record.clientVersion).toBe(CLIENT_VERSION);
  });

  it('keeps an adapted conflict at warn level, not error level', async () => {
    const res = await get(knownError('P2002'));
    const records = await logRecords();
    const record = records.find((r) => r.requestId === res.headers[HEADER]);

    expect(record).toMatchObject({
      level: 'warn',
      status: 409,
      code: 'CONFLICT',
      errorName: 'PrismaClientKnownRequestError',
    });
  });

  it('repeats the request id in the header and the body', async () => {
    const res = await get(knownError('P2002'));

    expect(res.headers[HEADER]).toBeDefined();
    expect(res.body.requestId).toBe(res.headers[HEADER]);
  });

  it('does not write the driver detail into the log context fields', async () => {
    const res = await get(
      knownError('P2002', { meta: { target: [SENTINELS.constraint] } }),
    );
    const records = await logRecords();
    const record = records.find((r) => r.requestId === res.headers[HEADER]);

    for (const field of [
      'method',
      'path',
      'status',
      'code',
      'errorName',
      'userId',
    ]) {
      expect(String(record[field])).not.toContain(SENTINELS.constraint);
    }
    expect(record.path).toBe('/api/boom');
  });
});
