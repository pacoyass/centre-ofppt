import { readFile } from 'node:fs/promises';
import { Writable } from 'node:stream';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import winston from 'winston';

// The error handler reads `config.env` when it runs, so a mutable mock lets one
// suite cover both the production and the non-production branch.
vi.mock('../core/config/index.js', () => ({ config: { env: 'test' } }));

import { config } from '../core/config/index.js';
import {
  AppError,
  BadRequestError,
  NotFoundError,
  UnauthorizedError,
} from '../core/errors/errors.js';
import {
  errorHandler,
  notFoundHandler,
} from '../core/middlewares/error.middleware.js';
import { requestIdMiddleware } from '../core/middlewares/request-id.middleware.js';
import { logger } from '../core/utils/logger.js';

beforeEach(() => {
  config.env = 'test';
});

/** Minimal app whose single route runs `handler`. */
function errorApp(handler) {
  const app = express();
  app.use(requestIdMiddleware);
  app.get('/boom', handler);
  app.use(errorHandler);
  return app;
}

/** Real body-parser configuration in front of the real error handler. */
function parserApp(limit) {
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json({ limit }));
  app.post('/api/echo', (_req, res) => res.json({ ok: true }));
  app.use(errorHandler);
  return app;
}

let logLines = [];
let captureTransport = null;

function startCapturing() {
  logLines = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      logLines.push(chunk.toString());
      callback();
    },
  });
  captureTransport = new winston.transports.Stream({ stream });
  logger.add(captureTransport);
  return () => {
    if (captureTransport) logger.remove(captureTransport);
    captureTransport = null;
  };
}

async function capturedOutput() {
  await new Promise((resolve) => setTimeout(resolve, 50));
  return logLines.join('');
}

describe('errorHandler — an arbitrary `statusCode` is never permission to expose a message', () => {
  it('masks an error that forges `statusCode` 418 in production', async () => {
    config.env = 'production';
    const app = errorApp(() => {
      const forged = new Error(
        'SECRET_PG_DETAIL: relation "user_credentials" does not exist',
      );
      forged.statusCode = 418;
      throw forged;
    });

    const res = await request(app).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      status: 'error',
      code: 'INTERNAL_ERROR',
      message: 'Internal Server Error',
      requestId: expect.any(String),
    });
    expect(JSON.stringify(res.body)).not.toContain('SECRET_PG_DETAIL');
  });

  it('masks a plain unexpected error in production', async () => {
    config.env = 'production';
    const app = errorApp(() => {
      throw new Error('EACCES: open /srv/prod/secrets.json');
    });

    const res = await request(app).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body.message).toBe('Internal Server Error');
    expect(JSON.stringify(res.body)).not.toContain('secrets.json');
  });

  it('never returns a stack trace', async () => {
    config.env = 'development';
    const app = errorApp(() => {
      throw new Error('boom');
    });

    const res = await request(app).get('/boom');

    expect(res.body).not.toHaveProperty('stack');
    expect(JSON.stringify(res.body)).not.toContain('at Object');
  });

  it('keeps the developer-facing message in development only', async () => {
    config.env = 'development';
    const app = errorApp(() => {
      throw new Error('local diagnostics stay available');
    });

    const res = await request(app).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      status: 'error',
      code: 'INTERNAL_ERROR',
      message: 'local diagnostics stay available',
      requestId: expect.any(String),
    });
  });

  it('masks the same error in the non-development `test` environment', async () => {
    config.env = 'test';
    const app = errorApp(() => {
      throw new Error('local diagnostics stay available');
    });

    const res = await request(app).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      status: 'error',
      code: 'INTERNAL_ERROR',
      message: 'Internal Server Error',
      requestId: expect.any(String),
    });
    expect(res.body).not.toHaveProperty('stack');
  });
});

describe('errorHandler — explicit application errors keep their intended response', () => {
  it('preserves status, message and code of a coded AppError', async () => {
    const app = errorApp(() => {
      throw new AppError('Class is archived', 409, true, 'CLASS_ARCHIVED');
    });

    const res = await request(app).get('/boom');

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      status: 'error',
      message: 'Class is archived',
      code: 'CLASS_ARCHIVED',
      requestId: expect.any(String),
    });
  });

  it('derives a stable code from the status when the error defines none', async () => {
    const app = errorApp(() => {
      throw new NotFoundError('Enrollment not found');
    });

    const res = await request(app).get('/boom');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      status: 'error',
      code: 'NOT_FOUND',
      message: 'Enrollment not found',
      requestId: expect.any(String),
    });
  });

  it('preserves a coded authentication failure', async () => {
    const app = errorApp(() => {
      throw new UnauthorizedError(
        'Missing or malformed access token',
        'AUTH_MISSING',
      );
    });

    const res = await request(app).get('/boom');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      status: 'error',
      message: 'Missing or malformed access token',
      code: 'AUTH_MISSING',
      requestId: expect.any(String),
    });
  });

  it('preserves a validation BadRequestError', async () => {
    const app = errorApp(() => {
      throw new BadRequestError('An enrollment status is required');
    });

    const res = await request(app).get('/boom');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      status: 'error',
      code: 'BAD_REQUEST',
      message: 'An enrollment status is required',
      requestId: expect.any(String),
    });
  });
});

describe('errorHandler — body-parser failures are mapped, not forwarded', () => {
  it('answers malformed JSON with a safe 400', async () => {
    config.env = 'production';
    const app = parserApp('1mb');

    const res = await request(app)
      .post('/api/echo')
      .set('Content-Type', 'application/json')
      .send('{"name": ');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      status: 'error',
      code: 'MALFORMED_JSON',
      message: 'Request body is not valid JSON',
      requestId: expect.any(String),
    });
    expect(JSON.stringify(res.body)).not.toMatch(/position|Unexpected|token/i);
  });

  it('answers an oversized payload with a safe 413', async () => {
    config.env = 'production';
    const app = parserApp('1mb');

    const res = await request(app)
      .post('/api/echo')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ payload: 'x'.repeat(1200000) }));

    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      status: 'error',
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Request body exceeds the allowed size',
      requestId: expect.any(String),
    });
    expect(JSON.stringify(res.body)).not.toMatch(/too large|limit/i);
  });

  it('does not echo an unsupported content encoding back to the caller', async () => {
    config.env = 'production';
    const app = parserApp('1mb');

    const res = await request(app)
      .post('/api/echo')
      .set('Content-Type', 'application/json')
      .set('Content-Encoding', 'weird-xyz')
      .send('{"a":1}');

    expect(res.status).toBe(415);
    expect(res.body).toEqual({
      status: 'error',
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Request body encoding is not supported',
      requestId: expect.any(String),
    });
    expect(JSON.stringify(res.body)).not.toContain('weird-xyz');
  });

  it('does not echo the client-supplied charset back to the caller', async () => {
    config.env = 'production';
    const app = parserApp('1mb');

    const res = await request(app)
      .post('/api/echo')
      .set('Content-Type', 'application/json; charset=evil-charset')
      .send('{"a":1}');

    expect(res.status).toBe(415);
    expect(res.body.message).toBe('Request body charset is not supported');
    expect(JSON.stringify(res.body)).not.toContain('evil-charset');
  });
});

describe('errorHandler — recognised upstream middleware errors keep their status', () => {
  it('preserves the csrf-csrf rejection as a 403', async () => {
    // Mirrors what `csrf-csrf` passes to `next()`: an http-error carrying both
    // a status and the EBADCSRFTOKEN code.
    const csrfError = Object.assign(new Error('invalid csrf token'), {
      status: 403,
      statusCode: 403,
      code: 'EBADCSRFTOKEN',
    });
    const app = errorApp(() => {
      throw csrfError;
    });

    const res = await request(app).get('/boom');

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      status: 'error',
      message: 'invalid csrf token',
      code: 'EBADCSRFTOKEN',
      requestId: expect.any(String),
    });
  });
});

describe('notFoundHandler — JSON 404 for unknown API routes only', () => {
  function wiredApp() {
    const app = express();
    app.use(requestIdMiddleware);
    app.get('/api/known', (_req, res) => res.json({ ok: true }));
    app.use('/api', notFoundHandler);
    app.get('/page', (_req, res) => res.send('<h1>page</h1>'));
    return app;
  }

  it('leaves matched API routes untouched', async () => {
    const res = await request(wiredApp()).get('/api/known');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it('answers an unknown /api route with the JSON error envelope', async () => {
    const res = await request(wiredApp()).get('/api/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({
      status: 'error',
      code: 'NOT_FOUND',
      message: 'Route not found',
      requestId: expect.any(String),
    });
  });

  it('leaves known non-API routes on their existing behaviour', async () => {
    const res = await request(wiredApp()).get('/page');

    expect(res.status).toBe(200);
    expect(res.text).toBe('<h1>page</h1>');
  });

  it('does not turn an unknown non-API route into JSON', async () => {
    const res = await request(wiredApp()).get('/not-an-api-route');

    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('Cannot GET');
  });

  it('is mounted for `/api` in the application wiring', async () => {
    const source = await readFile(
      new URL('../index.js', import.meta.url),
      'utf8',
    );

    expect(source).toContain("app.use('/api', notFoundHandler)");
  });
});

describe('error logging', () => {
  it('records method, path, status and user id without request secrets', async () => {
    config.env = 'production';
    const stop = startCapturing();
    try {
      const app = express();
      app.use((req, _res, next) => {
        req.user = { userId: 'user-42' };
        next();
      });
      app.get('/api/secret', () => {
        throw new Error('database exploded');
      });
      app.use(errorHandler);

      const res = await request(app)
        .get('/api/secret?token=query-secret')
        .set('Authorization', 'Bearer header-secret')
        .set('Cookie', 'refreshToken=cookie-secret');

      expect(res.status).toBe(500);

      const output = await capturedOutput();
      expect(output).toContain('"method":"GET"');
      expect(output).toContain('"path":"/api/secret"');
      expect(output).toContain('"status":500');
      expect(output).toContain('"userId":"user-42"');
      expect(output).toContain('database exploded');
      expect(output).not.toContain('query-secret');
      expect(output).not.toContain('header-secret');
      expect(output).not.toContain('cookie-secret');
    } finally {
      stop();
    }
  });

  it('never logs a request payload attached to the error', async () => {
    config.env = 'production';
    const stop = startCapturing();
    try {
      const app = errorApp(() => {
        const error = new Error('unexpected failure');
        error.body = '{"email":"a@b.test","password":"hunter2-in-body"}';
        error.headers = { authorization: 'Bearer header-in-error' };
        throw error;
      });

      await request(app).get('/boom');

      const output = await capturedOutput();
      expect(output).toContain('unexpected failure');
      expect(output).not.toContain('hunter2-in-body');
      expect(output).not.toContain('header-in-error');
    } finally {
      stop();
    }
  });

  it('logs an expected 4xx at warn rather than at error', async () => {
    config.env = 'production';
    const stop = startCapturing();
    try {
      const app = errorApp(() => {
        throw new NotFoundError('Enrollment not found');
      });

      await request(app).get('/boom');

      const output = await capturedOutput();
      expect(output).toContain('"level":"warn"');
      expect(output).not.toContain('"level":"error"');
    } finally {
      stop();
    }
  });
});

describe('dev-only test routes', () => {
  const testRoutes = new URL(
    '../modules/auth/routes/test.routes.js',
    import.meta.url,
  );

  it('never return a raw internal error message', async () => {
    const source = await readFile(testRoutes, 'utf8');

    expect(source).not.toMatch(/message:\s*error\.message/);

    const catches = source.match(/catch \(error\)/g) ?? [];
    const forwards = source.match(/next\(error\)/g) ?? [];
    expect(catches.length).toBeGreaterThanOrEqual(5);
    expect(forwards.length).toBe(catches.length);
  });

  it('keep their environment and feature guards', async () => {
    const source = await readFile(testRoutes, 'utf8');

    expect(source).toContain("process.env.NODE_ENV === 'production'");
    expect(source).toContain("process.env.ENABLE_TEST_ROUTES !== 'true'");
    expect(source).toContain("next(new NotFoundError('Not found'))");
  });
});
