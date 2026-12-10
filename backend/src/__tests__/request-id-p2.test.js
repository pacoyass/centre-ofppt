import { readFile } from 'node:fs/promises';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import winston from 'winston';

// The error handler reads `config.env` when it runs, so a mutable mock covers
// every environment branch without reloading modules. `test` is the value the
// real Zod schema uses for non-production test runs.
vi.mock('../core/config/index.js', () => ({ config: { env: 'test' } }));

import { config } from '../core/config/index.js';
import { AppError, BadRequestError } from '../core/errors/errors.js';
import {
  errorHandler,
  notFoundHandler,
} from '../core/middlewares/error.middleware.js';
import { requestIdMiddleware } from '../core/middlewares/request-id.middleware.js';
import { logger } from '../core/utils/logger.js';

/** Canonical v4 UUID: version nibble `4`, variant nibble `8|9|a|b`. */
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HEADER = 'x-request-id';
const SRC_INDEX = fileURLToPath(new URL('../index.js', import.meta.url));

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

/**
 * Lets the logger's stream transport drain, then returns the records this
 * suite produced. Records go through the configured timestamp, error,
 * sanitize and JSON formats, so an assertion here proves what a real
 * transport would persist.
 */
async function logRecords() {
  await new Promise((resolve) => setTimeout(resolve, 60));
  return captured.map((line) => JSON.parse(line));
}

/** Returns the single log record carrying `requestId`. */
async function recordFor(requestId) {
  const records = await logRecords();
  const matches = records.filter((record) => record.requestId === requestId);
  expect(matches).toHaveLength(1);
  return matches[0];
}

/** App mounting the real correlation middleware ahead of the real handler. */
function app({ user = null, route, limit = '1mb' } = {}) {
  const instance = express();
  instance.use(requestIdMiddleware);
  instance.use(express.json({ limit }));
  if (user) {
    instance.use((req, _res, next) => {
      req.user = user;
      next();
    });
  }
  if (route) {
    instance.get('/api/boom', route);
    instance.post('/api/boom', route);
  }
  instance.use('/api', notFoundHandler);
  instance.use(errorHandler);
  return instance;
}

const throwAppError = () => {
  throw new AppError('Class is archived', 409, true, 'CLASS_ARCHIVED');
};

describe('request ID generation', () => {
  it('generates a fresh server-side v4 UUID for every request', async () => {
    const server = app({ route: throwAppError });

    const first = await request(server).get('/api/boom');
    const second = await request(server).get('/api/boom');

    expect(first.headers[HEADER]).toMatch(UUID_V4);
    expect(second.headers[HEADER]).toMatch(UUID_V4);
    expect(first.headers[HEADER]).not.toBe(second.headers[HEADER]);
  });

  it('ignores a client-supplied X-Request-ID instead of adopting it', async () => {
    const forged = 'client-chosen-id-000000000000';
    const server = app({ route: throwAppError });

    const res = await request(server)
      .get('/api/boom')
      .set('X-Request-ID', forged);

    expect(res.headers[HEADER]).not.toBe(forged);
    expect(res.headers[HEADER]).toMatch(UUID_V4);
    expect(res.body.requestId).toBe(res.headers[HEADER]);
    // The client value must survive nowhere: not in the body, not in the log.
    const record = await recordFor(res.headers[HEADER]);
    expect(JSON.stringify(record)).not.toContain(forged);
  });

  it('sets req.requestId before any route handler runs', async () => {
    const seen = [];
    const server = app({
      route: (req, res) => {
        seen.push(req.requestId);
        res.json({ status: 'success', data: {} });
      },
    });

    const res = await request(server).get('/api/boom');

    expect(seen).toEqual([res.headers[HEADER]]);
  });

  it('carries no request or user content inside the identifier', async () => {
    const emailed = 'someone@ofppt.ma';
    const server = app({
      user: { userId: 'user-42' },
      route: throwAppError,
    });

    const res = await request(server)
      .get(`/api/boom?email=${encodeURIComponent(emailed)}`)
      .set('X-Request-ID', emailed);

    expect(res.headers[HEADER]).not.toContain(emailed);
    expect(res.headers[HEADER]).not.toContain('user-42');
  });
});

describe('response correlation', () => {
  it('puts the same ID in the header and in the error body', async () => {
    const res = await request(app({ route: throwAppError })).get('/api/boom');

    expect(res.status).toBe(409);
    expect(res.headers[HEADER]).toMatch(UUID_V4);
    expect(res.body).toEqual({
      status: 'error',
      code: 'CLASS_ARCHIVED',
      message: 'Class is archived',
      requestId: res.headers[HEADER],
    });
  });

  it('carries the ID on the JSON 404 fallback too', async () => {
    const res = await request(app()).get('/api/nowhere');

    expect(res.status).toBe(404);
    expect(res.headers[HEADER]).toMatch(UUID_V4);
    expect(res.body).toEqual({
      status: 'error',
      code: 'NOT_FOUND',
      message: 'Route not found',
      requestId: res.headers[HEADER],
    });
  });

  it('reports a null ID, never a missing field, when the middleware is absent', async () => {
    const bare = express();
    bare.get('/api/boom', throwAppError);
    bare.use(errorHandler);

    const res = await request(bare).get('/api/boom');

    expect(res.headers[HEADER]).toBeUndefined();
    expect(res.body).toHaveProperty('requestId', null);
  });

  it('keeps the header on a successful response without touching its body', async () => {
    const server = app({
      route: (_req, res) =>
        res.json({ status: 'success', data: { classes: [], total: 0 } }),
    });

    const res = await request(server).get('/api/boom');

    expect(res.status).toBe(200);
    expect(res.headers[HEADER]).toMatch(UUID_V4);
    expect(Object.keys(res.body).sort()).toEqual(['data', 'status']);
    expect(res.body).toEqual({
      status: 'success',
      data: { classes: [], total: 0 },
    });
  });
});

describe('structured diagnostics', () => {
  it('logs the request ID, method, query-free path, status, code, user and error name', async () => {
    const res = await request(
      app({ user: { userId: 'user-42' }, route: throwAppError }),
    ).get('/api/boom');

    const record = await recordFor(res.headers[HEADER]);

    expect(record).toMatchObject({
      requestId: res.headers[HEADER],
      method: 'GET',
      path: '/api/boom',
      status: 409,
      code: 'CLASS_ARCHIVED',
      userId: 'user-42',
      errorName: 'AppError',
    });
  });

  it('never writes the query string, the body, cookies or auth headers', async () => {
    const server = app({
      route: throwAppError,
    });

    const res = await request(server)
      .post('/api/boom?token=QUERY_SECRET&password=QUERY_PASSWORD')
      .set('Authorization', 'Bearer AUTH_SECRET')
      .set('Cookie', 'refreshToken=COOKIE_SECRET')
      .send({ password: 'BODY_SECRET', newPassword: 'BODY_SECRET_2' });

    const record = await recordFor(res.headers[HEADER]);
    const serialized = JSON.stringify(record);

    expect(record.path).toBe('/api/boom');
    for (const secret of [
      'QUERY_SECRET',
      'QUERY_PASSWORD',
      'AUTH_SECRET',
      'COOKIE_SECRET',
      'BODY_SECRET',
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(record).not.toHaveProperty('authorization');
    expect(record).not.toHaveProperty('cookie');
    expect(record).not.toHaveProperty('body');
    expect(record).not.toHaveProperty('query');
  });

  it('keeps expected 4xx outcomes at warn rather than error', async () => {
    const res = await request(app({ route: throwAppError })).get('/api/boom');

    const record = await recordFor(res.headers[HEADER]);

    expect(record.level).toBe('warn');
    expect(record.status).toBe(409);
  });

  it('keeps an unexpected 5xx at error level with the original stack', async () => {
    const res = await request(
      app({
        route: () => {
          throw new Error('SECRET_PG_DETAIL: relation does not exist');
        },
      }),
    ).get('/api/boom');

    const record = await recordFor(res.headers[HEADER]);

    expect(record.level).toBe('error');
    expect(record.status).toBe(500);
    expect(record.message).toContain('SECRET_PG_DETAIL');
    // The stack stays server-side but is the whole point of the record.
    expect(record.stack).toMatch(/\brequest-id-p2\.test\.js/);
    // The client never sees any of it.
    expect(JSON.stringify(res.body)).not.toContain('SECRET_PG_DETAIL');
  });

  it('keeps the sanitizer redacting known-sensitive keys', async () => {
    const res = await request(
      app({
        route: () => {
          const error = new Error('failed');
          error.context = { password: 'LEAKED', token: 'ALSO_LEAKED' };
          throw error;
        },
      }),
    ).get('/api/boom');

    const record = await recordFor(res.headers[HEADER]);

    expect(JSON.stringify(record)).not.toContain('LEAKED');
    expect(JSON.stringify(record)).toContain('[REDACTED]');
  });
});

describe('environment message safety', () => {
  const throwInternal = () => {
    throw new Error('DB_PASSWORD presented in a driver error');
  };

  it.each([
    'production',
    'test',
    'staging',
  ])('masks an unexpected error in the non-development `%s` environment', async (env) => {
    config.env = env;
    const res = await request(app({ route: throwInternal })).get('/api/boom');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      status: 'error',
      code: 'INTERNAL_ERROR',
      message: 'Internal Server Error',
      requestId: res.headers[HEADER],
    });
    expect(JSON.stringify(res.body)).not.toContain('DB_PASSWORD');
  });

  it('keeps the developer-facing message in development but never the stack', async () => {
    config.env = 'development';
    const res = await request(app({ route: throwInternal })).get('/api/boom');

    expect(res.status).toBe(500);
    expect(res.body.message).toBe('DB_PASSWORD presented in a driver error');
    expect(res.body).not.toHaveProperty('stack');
    expect(JSON.stringify(res.body)).not.toMatch(/\bat .+\.js:\d+/);
  });

  it('exposes an explicit AppError message in every environment', async () => {
    for (const env of ['development', 'test', 'staging', 'production']) {
      config.env = env;
      const res = await request(
        app({
          route: () => {
            throw new BadRequestError('An enrollment status is required');
          },
        }),
      ).get('/api/boom');

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('BAD_REQUEST');
      expect(res.body.message).toBe('An enrollment status is required');
      expect(res.body.requestId).toBe(res.headers[HEADER]);
    }
  });

  it('still masks a forged statusCode on an unknown error', async () => {
    config.env = 'production';
    const res = await request(
      app({
        route: () => {
          const forged = new Error('SECRET_PG_DETAIL');
          forged.statusCode = 418;
          throw forged;
        },
      }),
    ).get('/api/boom');

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('INTERNAL_ERROR');
    expect(res.body.message).toBe('Internal Server Error');
  });
});

describe('middleware ordering and early failures', () => {
  it('mounts the correlation middleware before anything that can fail', async () => {
    const source = await readFile(SRC_INDEX, 'utf8');

    const mounted = source.indexOf('app.use(requestIdMiddleware)');
    expect(mounted).toBeGreaterThan(0);
    for (const later of [
      'helmet({',
      'cors(corsOptions)',
      'express.json(',
      'express.urlencoded(',
      'app.use(httpLogger)',
      // The `/api` limiter is no longer mounted as a bare identifier: it is
      // selected per request so the adapter's traffic is charged to its own
      // bucket. The *call sites* are what prove the mount still sits after the
      // correlation middleware — asserting the mount expression itself would be
      // asserting a spelling rather than the ordering, and the previous spelling
      // (`app.use('/api', globalApiLimiter)`) no longer exists.
      'globalApiLimiter(req, res, next)',
      'adapterApiLimiter(req, res, next)',
    ]) {
      const index = source.indexOf(later);
      expect(index).toBeGreaterThan(mounted);
    }
  });

  it('keeps the Sentry error handler ahead of the central one', async () => {
    const source = await readFile(SRC_INDEX, 'utf8');

    expect(source.indexOf('Sentry.setupExpressErrorHandler(app)')).toBeLessThan(
      source.indexOf('app.use(errorHandler)'),
    );
  });

  it('gives the same-origin guard a correlated body, not only a header', async () => {
    const source = await readFile(SRC_INDEX, 'utf8');

    expect(source).toMatch(
      /code: 'FORBIDDEN',\s*message: 'Forbidden',\s*requestId: req\.requestId \?\? null,/,
    );
  });

  it('gives a body-parser failure an ID even though no route ran', async () => {
    const res = await request(app())
      .post('/api/boom')
      .set('Content-Type', 'application/json')
      .send('{"name": ');

    expect(res.status).toBe(400);
    expect(res.headers[HEADER]).toMatch(UUID_V4);
    expect(res.body).toEqual({
      status: 'error',
      code: 'MALFORMED_JSON',
      message: 'Request body is not valid JSON',
      requestId: res.headers[HEADER],
    });
  });

  it('gives same-origin pre-route rejections the same treatment', async () => {
    const server = express();
    server.use(requestIdMiddleware);
    server.use((_req, _res, next) => {
      next(new Error('Unauthorized origin by CORS policy'));
    });
    server.use(errorHandler);

    const res = await request(server).get('/api/boom');

    expect(res.status).toBe(500);
    expect(res.headers[HEADER]).toMatch(UUID_V4);
    expect(res.body.requestId).toBe(res.headers[HEADER]);
  });
});
