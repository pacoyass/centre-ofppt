import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AppError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../core/errors/errors.js';
import {
  authorize,
  requirePermission,
} from '../core/middlewares/auth.middleware.js';
import { createRateLimiter } from '../core/middlewares/distributed-limiter.middleware.js';
import {
  errorHandler,
  notFoundHandler,
} from '../core/middlewares/error.middleware.js';
import {
  authLimiter,
  forgotPasswordLimiter,
  invitationCompletionLimiter,
  logoutLimiter,
  mfaDisableLimiter,
  mfaSetupLimiter,
  recoveryRequestLimiter,
  recoveryVerifyLimiter,
  resetPasswordLimiter,
  verifyEmailLimiter,
} from '../core/middlewares/rate-limit.middleware.js';
import { requestIdMiddleware } from '../core/middlewares/request-id.middleware.js';
import { validate } from '../core/middlewares/validate.middleware.js';
import {
  listClassRosterSchema,
  parseRosterQuery,
} from '../modules/academics/schemas/student.schemas.js';

const SRC_ROOT = fileURLToPath(new URL('..', import.meta.url));
const UUID = '11111111-1111-4111-8111-111111111111';

/**
 * Minimal Express app whose only error path is the real central handler, so the
 * assertions below describe production behaviour rather than a test double.
 * @param {(req: import('express').Request) => unknown} factory
 */
function errorApp(factory) {
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json());
  app.get('/api/boom', async (req, _res, next) => {
    try {
      await factory(req);
      next(new Error('the test route was expected to fail'));
    } catch (error) {
      next(error);
    }
  });
  app.use('/api', notFoundHandler);
  app.use(errorHandler);
  return app;
}

/**
 * App exposing an authenticated route behind one authorization middleware.
 * @param {object|null} user
 * @param {import('express').RequestHandler} guard
 */
function guardedApp(user, guard) {
  const app = express();
  app.use(requestIdMiddleware);
  app.get(
    '/api/secure',
    (req, _res, next) => {
      req.user = user;
      next();
    },
    guard,
    (_req, res) => res.json({ status: 'success', data: { ok: true } }),
  );
  app.use(errorHandler);
  return app;
}

/** App wired through the real `validate()` middleware. */
function validationApp(schema) {
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json());
  app.post('/api/classes/:classId', validate(schema), (_req, res) =>
    res.json({ status: 'success', data: { ok: true } }),
  );
  app.use(errorHandler);
  return app;
}

/**
 * Mounts one limiter alone and issues `allowed + 1` requests, returning the
 * response that must have been rejected.
 * @param {import('express').RequestHandler} limiter
 * @param {number} allowed
 */
async function exhaust(limiter, allowed) {
  const app = express();
  app.use(requestIdMiddleware);
  app.get('/api/limited', limiter, (_req, res) => res.json({ ok: true }));
  app.use(errorHandler);

  let last;
  for (let index = 0; index <= allowed; index += 1) {
    last = await request(app).get('/api/limited');
  }
  return last;
}

/** Asserts the standard rate-limit rejection contract. */
function expectRateLimited(res) {
  expect(res.status).toBe(429);
  expect(res.body).toEqual({
    status: 'error',
    code: 'RATE_LIMITED',
    message: 'Too many requests. Please try again later.',
    requestId: expect.any(String),
  });

  const retryAfter = Number.parseInt(String(res.headers['retry-after']), 10);
  expect(Number.isInteger(retryAfter)).toBe(true);
  expect(retryAfter).toBeGreaterThan(0);
}

const VALIDATION_SCHEMA = z.object({
  body: z.object({ status: z.enum(['ACTIVE', 'ARCHIVED']) }),
  params: z.object({ classId: z.string().uuid() }),
  query: z.object({ limit: z.coerce.number().int().min(1).max(100) }),
});

describe('standard error envelope', () => {
  it.each([
    [
      '400',
      () => {
        throw new BadRequestError('Bad payload');
      },
      400,
      'BAD_REQUEST',
      'Bad payload',
    ],
    [
      '401',
      () => {
        throw new UnauthorizedError('No token');
      },
      401,
      'UNAUTHORIZED',
      'No token',
    ],
    [
      '403',
      () => {
        throw new ForbiddenError('Not allowed');
      },
      403,
      'FORBIDDEN',
      'Not allowed',
    ],
    [
      '404',
      () => {
        throw new NotFoundError('Missing');
      },
      404,
      'NOT_FOUND',
      'Missing',
    ],
    [
      '409',
      () => {
        throw new ConflictError('Clash');
      },
      409,
      'CONFLICT',
      'Clash',
    ],
    [
      '413',
      () => {
        throw new AppError('Too big', 413);
      },
      413,
      'PAYLOAD_TOO_LARGE',
      'Too big',
    ],
    [
      '415',
      () => {
        throw new AppError('Bad encoding', 415);
      },
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Bad encoding',
    ],
    [
      '429',
      () => {
        throw new AppError('Slow down', 429);
      },
      429,
      'RATE_LIMITED',
      'Slow down',
    ],
  ])('answers %s with { status, code, message }', async (_label, factory, status, code, message) => {
    const res = await request(errorApp(factory)).get('/api/boom');

    expect(res.status).toBe(status);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({
      status: 'error',
      code,
      message,
      requestId: expect.any(String),
    });
    // No extra keys beyond the correlation ID: `errors` appears only when the
    // error carries detail.
    expect(Object.keys(res.body).sort()).toEqual([
      'code',
      'message',
      'requestId',
      'status',
    ]);
  });

  it('answers an unexpected 500 with a stable code', async () => {
    const res = await request(
      errorApp(() => {
        throw new AppError('Boom', 500);
      }),
    ).get('/api/boom');

    expect(res.status).toBe(500);
    expect(res.body.status).toBe('error');
    expect(res.body.code).toBe('INTERNAL_ERROR');
    expect(typeof res.body.message).toBe('string');
  });

  it('gives the JSON 404 fallback the same envelope', async () => {
    const res = await request(errorApp(() => {})).get('/api/nope');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      status: 'error',
      code: 'NOT_FOUND',
      message: 'Route not found',
      requestId: expect.any(String),
    });
  });
});

describe('BadRequestError and NotFoundError code support', () => {
  it('carries an explicit code on BadRequestError', async () => {
    const res = await request(
      errorApp(() => {
        throw new BadRequestError('Class is archived', 'CLASS_ARCHIVED');
      }),
    ).get('/api/boom');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      status: 'error',
      code: 'CLASS_ARCHIVED',
      message: 'Class is archived',
      requestId: expect.any(String),
    });
  });

  it('carries an explicit code on NotFoundError', async () => {
    const res = await request(
      errorApp(() => {
        throw new NotFoundError('No such student', 'STUDENT_NOT_FOUND');
      }),
    ).get('/api/boom');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      status: 'error',
      code: 'STUDENT_NOT_FOUND',
      message: 'No such student',
      requestId: expect.any(String),
    });
  });

  it('derives the status code when the caller supplies none', async () => {
    const res = await request(
      errorApp(() => {
        throw new BadRequestError('Missing field');
      }),
    ).get('/api/boom');

    expect(res.body.code).toBe('BAD_REQUEST');
  });
});

describe('role versus permission denial', () => {
  const teacher = {
    userId: 'u-teacher',
    roles: ['TEACHER'],
    role: 'TEACHER',
    permissions: ['students:read'],
  };

  it('answers an authenticated caller without the required role with ROLE_NOT_ALLOWED', async () => {
    const res = await request(guardedApp(teacher, authorize('ADMIN'))).get(
      '/api/secure',
    );

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      status: 'error',
      code: 'ROLE_NOT_ALLOWED',
      message: 'You do not have permission to access this resource',
      requestId: expect.any(String),
    });
  });

  it('answers an acceptable role without the required permission with PERMISSION_DENIED', async () => {
    const res = await request(
      guardedApp(teacher, requirePermission('security:manage')),
    ).get('/api/secure');

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      status: 'error',
      code: 'PERMISSION_DENIED',
      message: 'Permission denied: security:manage required',
      requestId: expect.any(String),
    });
  });

  it('keeps the two 403 codes distinguishable', async () => {
    const roleRes = await request(guardedApp(teacher, authorize('ADMIN'))).get(
      '/api/secure',
    );
    const permissionRes = await request(
      guardedApp(teacher, requirePermission('security:manage')),
    ).get('/api/secure');

    expect(roleRes.status).toBe(permissionRes.status);
    expect(roleRes.body.code).not.toBe(permissionRes.body.code);
  });

  it('still answers 401 when there is no authenticated context', async () => {
    const res = await request(guardedApp(null, authorize('ADMIN'))).get(
      '/api/secure',
    );

    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      status: 'error',
      code: 'UNAUTHORIZED',
      message: 'Unauthorized',
      requestId: expect.any(String),
    });
  });
});

describe('foreign resource and unknown resource stay indistinguishable', () => {
  it('produces byte-identical bodies for both privacy paths', async () => {
    const foreign = await request(
      errorApp(() => {
        // The row exists but belongs to another teacher.
        throw new NotFoundError('Class not found');
      }),
    ).get('/api/boom');

    const unknown = await request(
      errorApp(() => {
        // The row does not exist at all.
        throw new NotFoundError('Class not found');
      }),
    ).get('/api/boom');

    expect(foreign.status).toBe(unknown.status);
    expect(foreign.status).toBe(404);
    // The two requests necessarily carry different correlation IDs, so the
    // privacy property is asserted on everything else the caller can observe.
    expect(foreign.body.requestId).toEqual(expect.any(String));
    expect(unknown.body.requestId).toEqual(expect.any(String));
    const { requestId: _foreignId, ...foreignBody } = foreign.body;
    const { requestId: _unknownId, ...unknownBody } = unknown.body;
    expect(foreignBody).toEqual(unknownBody);
    expect(foreign.body.code).toBe('NOT_FOUND');
  });
});

describe('validation contract', () => {
  it('reports a body violation with a body.<field> path', async () => {
    const res = await request(validationApp(VALIDATION_SCHEMA))
      .post(`/api/classes/${UUID}?limit=5`)
      .send({ status: 'NOPE' });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      status: 'error',
      code: 'VALIDATION_FAILED',
      message: 'Invalid request data',
      requestId: expect.any(String),
      errors: [expect.objectContaining({ field: 'body.status' })],
    });
  });

  it('reports a params violation with a params.<field> path', async () => {
    const res = await request(validationApp(VALIDATION_SCHEMA))
      .post('/api/classes/not-a-uuid?limit=5')
      .send({ status: 'ACTIVE' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.errors).toEqual([
      expect.objectContaining({ field: 'params.classId' }),
    ]);
  });

  it('reports a query violation with a query.<field> path', async () => {
    const res = await request(validationApp(VALIDATION_SCHEMA))
      .post(`/api/classes/${UUID}?limit=1000`)
      .send({ status: 'ACTIVE' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.errors).toEqual([
      expect.objectContaining({ field: 'query.limit' }),
    ]);
  });

  it('reports several independent fields in one response', async () => {
    const res = await request(validationApp(VALIDATION_SCHEMA))
      .post('/api/classes/not-a-uuid?limit=0')
      .send({ status: 'NOPE' });

    expect(res.status).toBe(400);
    const fields = res.body.errors.map((entry) => entry.field).sort();
    expect(fields).toEqual(['body.status', 'params.classId', 'query.limit']);
  });

  it('de-duplicates identical field/message pairs', async () => {
    const res = await request(validationApp(VALIDATION_SCHEMA))
      .post(`/api/classes/${UUID}?limit=0`)
      .send({ status: 'ACTIVE' });

    const keys = res.body.errors.map(
      (entry) => `${entry.field}|${entry.message}`,
    );
    expect(keys).toHaveLength(new Set(keys).size);
  });

  it('leaks no schema internals, stack trace or raw issue list', async () => {
    const res = await request(validationApp(VALIDATION_SCHEMA))
      .post('/api/classes/not-a-uuid?limit=1000')
      .send({ status: 'NOPE' });

    const serialized = JSON.stringify(res.body);

    expect(serialized).not.toContain('ZodError');
    expect(serialized).not.toContain('validate.middleware');
    expect(serialized).not.toMatch(/\bat .+\.js:\d+/);
    expect(res.body).not.toHaveProperty('stack');
    expect(res.body).not.toHaveProperty('issues');
    // Every field detail is a plain `{ field, message }` pair.
    for (const entry of res.body.errors) {
      expect(Object.keys(entry).sort()).toEqual(['field', 'message']);
    }
  });
});

describe('rate-limit rejections', () => {
  it.each([
    ['authLimiter', authLimiter, 10],
    ['verifyEmailLimiter', verifyEmailLimiter, 5],
    // The password-reset policy is unchanged (3 per hour); only the partition
    // and the store namespace were split, and both halves must answer with the
    // same envelope.
    ['forgotPasswordLimiter', forgotPasswordLimiter, 3],
    ['resetPasswordLimiter', resetPasswordLimiter, 3],
    ['recoveryRequestLimiter', recoveryRequestLimiter, 3],
    ['recoveryVerifyLimiter', recoveryVerifyLimiter, 5],
    ['mfaSetupLimiter', mfaSetupLimiter, 5],
    ['mfaDisableLimiter', mfaDisableLimiter, 3],
    ['logoutLimiter', logoutLimiter, 20],
    // Invitation completion keeps the strict auth policy; only its partition
    // changed, so it must answer with the very same envelope.
    ['invitationCompletionLimiter', invitationCompletionLimiter, 10],
  ])('%s answers the standard envelope with a Retry-After', async (_name, limiter, allowed) => {
    const res = await exhaust(limiter, allowed);
    expectRateLimited(res);
  });

  it('the distributed limiter factory answers the same envelope', async () => {
    const res = await exhaust(createRateLimiter(60_000, 2, 'test-prefix'), 2);
    expectRateLimited(res);
  });
});

describe('no active producer keeps an inconsistent error shape', () => {
  it('has no { status: "fail" } or { error: ... } API response left in src', async () => {
    const entries = await readdir(SRC_ROOT, { recursive: true });
    const violators = [];

    for (const entry of entries) {
      const relative = String(entry);
      if (!relative.endsWith('.js')) continue;
      if (relative.includes('__tests__')) continue;

      const source = await readFile(join(SRC_ROOT, relative), 'utf8');
      if (/status:\s*['"]fail['"]/.test(source)) {
        violators.push(`${relative}: { status: 'fail' }`);
      }
      if (/"status"\s*:\s*"fail"/.test(source)) {
        violators.push(`${relative}: { "status": "fail" }`);
      }
      if (/message:\s*\{\s*error:/.test(source)) {
        violators.push(`${relative}: message: { error: ... }`);
      }
      if (/res\.status\(\d{3}\)\.json\(\{\s*error:/.test(source)) {
        violators.push(`${relative}: json({ error: ... })`);
      }
    }

    expect(violators).toEqual([]);
  });

  it('routes every rate-limit rejection through the shared responder', async () => {
    const inProcess = await readFile(
      join(SRC_ROOT, 'core/middlewares/rate-limit.middleware.js'),
      'utf8',
    );
    const distributed = await readFile(
      join(SRC_ROOT, 'core/middlewares/distributed-limiter.middleware.js'),
      'utf8',
    );

    expect(inProcess).not.toContain('res.status(429)');
    expect(distributed).not.toContain('res.status(429)');
    // `sendRateLimitedResponse(` counts the definition plus every call site:
    // 1 definition + 15 in-process limiters (the invitation-completion limiter,
    // the password-reset pair — forgot and reset are two limiters so one
    // endpoint's counter cannot consume the other's — the administrative
    // reminder dispatcher, and the suspension-appeal pair: a status check and a
    // grant read are separate budgets so previewing a link cannot spend the
    // confirmation quota), and 2 call sites in the distributed module (prose
    // mentions in doc comments are excluded).
    //
    // The count is meant to break when a limiter is added: a limiter whose
    // rejection does not go through this responder changes the error contract
    // silently. Bump it in the same change as the limiter.
    expect(inProcess.match(/sendRateLimitedResponse\(/g) ?? []).toHaveLength(
      16,
    );
    expect(distributed.match(/sendRateLimitedResponse\(/g) ?? []).toHaveLength(
      2,
    );
  });
});

describe('Stage 1 protections are preserved', () => {
  it('still masks an arbitrary statusCode instead of trusting it', async () => {
    const res = await request(
      errorApp(() => {
        const error = new Error('raw internal detail');
        error.statusCode = 401;
        throw error;
      }),
    ).get('/api/boom');

    // A forged `statusCode` on a non-application error never becomes the HTTP
    // status. Production message masking is covered by error-handling-p0.
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('INTERNAL_ERROR');
    expect(res.body).not.toHaveProperty('stack');
    expect(JSON.stringify(res.body)).not.toMatch(/\bat .+\.js:\d+/);
  });

  it('still maps a body-parser failure without echoing request content', async () => {
    const app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.post('/api/echo', (_req, res) => res.json({ ok: true }));
    app.use('/api', notFoundHandler);
    app.use(errorHandler);

    const res = await request(app)
      .post('/api/echo')
      .set('Content-Type', 'application/json')
      .send('{"secret":"hunter2",');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      status: 'error',
      code: 'MALFORMED_JSON',
      message: 'Request body is not valid JSON',
      requestId: expect.any(String),
    });
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
  });
});

describe('upload size limit (multer)', () => {
  /**
   * A real multer instance with a limit small enough to reach, mounted in front
   * of the real central error handler. The limit value is the only difference
   * from the configured `upload` export, so the mapping under test is the same.
   */
  function uploadApp() {
    const app = express();
    app.use(requestIdMiddleware);
    app.post(
      '/api/upload',
      multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: 1024 },
      }).single('avatar'),
      (_req, res) => res.json({ ok: true }),
    );
    app.use('/api', notFoundHandler);
    app.use(errorHandler);
    return app;
  }

  it('maps LIMIT_FILE_SIZE to 413 PAYLOAD_TOO_LARGE with a safe message', async () => {
    const res = await request(uploadApp())
      .post('/api/upload')
      .attach('avatar', Buffer.alloc(2048), 'payload.bin');

    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      status: 'error',
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Uploaded file exceeds the allowed size',
      requestId: expect.any(String),
    });
  });

  it('never exposes the multer message, the field name or the file name', async () => {
    const res = await request(uploadApp())
      .post('/api/upload')
      .attach('avatar', Buffer.alloc(2048), 'secret-report.pdf');

    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain('File too large');
    expect(serialized).not.toContain('MulterError');
    expect(serialized).not.toContain('avatar');
    expect(serialized).not.toContain('secret-report.pdf');
    expect(res.body).not.toHaveProperty('stack');
  });

  it('does not map an unrelated error that merely reuses the code', async () => {
    const res = await request(
      errorApp(() => {
        // No `name: 'MulterError'`, so this must not be treated as a limit hit.
        const error = new Error('forged limit error');
        error.code = 'LIMIT_FILE_SIZE';
        throw error;
      }),
    ).get('/api/boom');

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('INTERNAL_ERROR');
  });
});

describe('roster query validation contract', () => {
  /**
   * The roster route runs `validate(listClassRosterSchema)` and *then* the
   * controller re-parses the query with `parseRosterQuery`, because Express 5
   * query accessors cannot be written back. `withMiddleware: false` isolates
   * the second path so both can be compared.
   */
  function rosterApp({ withMiddleware }) {
    const app = express();
    app.use(requestIdMiddleware);
    const chain = withMiddleware ? [validate(listClassRosterSchema)] : [];
    app.get('/api/classes/:classId/students', ...chain, (req, res) => {
      res.json({ ok: true, options: parseRosterQuery(req.query) });
    });
    app.use('/api', notFoundHandler);
    app.use(errorHandler);
    return app;
  }

  const ROSTER_PATH = `/api/classes/${UUID}/students`;

  it('answers the same body whether the middleware or the parser rejects', async () => {
    const viaMiddleware = await request(
      rosterApp({ withMiddleware: true }),
    ).get(`${ROSTER_PATH}?limit=1000`);
    const viaParser = await request(rosterApp({ withMiddleware: false })).get(
      `${ROSTER_PATH}?limit=1000`,
    );

    expect(viaMiddleware.status).toBe(400);
    expect(viaParser.status).toBe(400);
    // Two requests, so two distinct correlation IDs: the envelopes are compared
    // without the ID, which is asserted separately just below.
    expect(viaMiddleware.body.requestId).toEqual(expect.any(String));
    expect(viaParser.body.requestId).toEqual(expect.any(String));
    expect(viaParser.body.requestId).not.toBe(viaMiddleware.body.requestId);
    const { requestId: _parserId, ...parserBody } = viaParser.body;
    const { requestId: _middlewareId, ...middlewareBody } = viaMiddleware.body;
    expect(parserBody).toEqual(middlewareBody);
    expect(viaMiddleware.body).toEqual({
      status: 'error',
      code: 'VALIDATION_FAILED',
      message: 'Invalid request data',
      requestId: expect.any(String),
      errors: [{ field: 'query.limit', message: 'Limit must be at most 100' }],
    });
  });

  it('reports the offending field path for every rejected query rule', async () => {
    const cases = [
      ['page=0', 'query.page', 'Page must be at least 1'],
      ['limit=0', 'query.limit', 'Limit must be at least 1'],
      ['status=NOPE', 'query.status', 'Invalid option'],
      ['sort=password', 'query.sort', 'Invalid option'],
    ];

    for (const [query, field, message] of cases) {
      const res = await request(rosterApp({ withMiddleware: false })).get(
        `${ROSTER_PATH}?${query}`,
      );

      expect(res.status, query).toBe(400);
      expect(res.body.code, query).toBe('VALIDATION_FAILED');
      expect(res.body.message, query).toBe('Invalid request data');
      const entry = res.body.errors?.find((item) => item.field === field);
      expect(entry, `${query} -> ${field}`).toBeDefined();
      expect(entry.message).toContain(message);
      for (const item of res.body.errors) {
        expect(Object.keys(item).sort()).toEqual(['field', 'message']);
      }
    }
  });

  it('keeps the accepted roster defaults and filtering untouched', async () => {
    const defaults = await request(rosterApp({ withMiddleware: false })).get(
      ROSTER_PATH,
    );
    expect(defaults.status).toBe(200);
    expect(defaults.body.options).toEqual({
      page: 1,
      limit: 50,
      status: 'ACTIVE',
      sort: 'lastName',
    });

    const explicit = await request(rosterApp({ withMiddleware: false })).get(
      `${ROSTER_PATH}?page=2&limit=10&status=ALL&sort=enrolledAt&search=%20dupont%20`,
    );
    expect(explicit.status).toBe(200);
    expect(explicit.body.options).toEqual({
      page: 2,
      limit: 10,
      status: 'ALL',
      sort: 'enrolledAt',
      search: 'dupont',
    });
  });

  it('leaks no schema internals in the roster rejection', async () => {
    const res = await request(rosterApp({ withMiddleware: false })).get(
      `${ROSTER_PATH}?limit=1000`,
    );

    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain('ZodError');
    expect(serialized).not.toContain('"issues"');
    expect(serialized).not.toContain('student.schemas.js');
    expect(serialized).not.toMatch(/\bat .+\.js:\d+/);
  });
});
