import cookieParser from 'cookie-parser';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../core/config/index.js', () => ({
  config: {
    clientUrl: 'https://app.example.com',
    cors: { allowedOrigins: ['https://api.example.com'] },
    csrf: { secret: 'test-csrf-secret' },
    env: 'test',
  },
}));

vi.mock('../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('../core/middlewares/rate-limit.middleware.js', () => ({
  // The suspension-appeal pair: the token reader and the grant reader, kept as
  // two limiters so a status check cannot consume the confirmation budget.
  suspensionAppealLimiter: (_req, _res, next) => next(),
  suspensionAppealGrantReadLimiter: (_req, _res, next) => next(),
  logoutLimiter: (_req, _res, next) => next(),
  refreshLimiter: (_req, _res, next) => next(),
  invitationCompletionLimiter: (_req, _res, next) => next(),
  // The module also exports the store factory, the address bucket, the scoped-key
  // derivation and the shared 429 handler. `attempt-start-limiter.middleware.js`
  // imports `createStore`, so a mock that omits it makes that module fail to
  // evaluate; `attemptStartLimiter` itself must exist or the attempts router
  // mounts an `undefined` handler.
  attemptStartLimiter: (_req, _res, next) => next(),
  createStore: () => undefined,
  deriveScopedKey: () => 'test-key',
  hashedAddressKey: async () => 'ip:test',
  sendRateLimitedResponse: (_req, res) =>
    res.status(429).json({ status: 'error', code: 'RATE_LIMITED' }),
}));

import {
  setAnonCookie,
  setCsrfCookie,
} from '../core/middlewares/csrf.middleware.js';

function createTestApp() {
  const app = express();
  app.use(cookieParser());
  app.use(express.json());

  // Simulate the CSRF middleware from index.js
  app.use(setAnonCookie);
  app.use(setCsrfCookie);
  app.use((req, res, next) => {
    const isMutation = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method);
    const isSafePath =
      req.path.includes('/auth/refresh') || req.path.includes('/auth/logout');

    if (isMutation && isSafePath) {
      const origin = req.get('Origin');
      const referer = req.get('Referer');
      const allowedOrigins = [
        'https://app.example.com',
        'https://api.example.com',
      ];
      const originOk =
        origin && allowedOrigins.some((a) => origin.startsWith(a));
      const refererOk =
        referer && allowedOrigins.some((a) => referer.startsWith(a));
      if (!originOk && !refererOk) {
        return res.status(403).json({ message: 'Forbidden' });
      }
    }
    next();
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.json({ status: 'success' });
  });
  app.post('/api/auth/refresh', (_req, res) => {
    res.json({ status: 'success' });
  });

  return app;
}

describe('CSRF origin protection — /auth/logout', () => {
  const app = createTestApp();

  it('allows POST logout with valid Origin header', async () => {
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Origin', 'https://app.example.com')
      .send({});

    expect(res.status).toBe(200);
  });

  it('allows POST logout with valid Referer header', async () => {
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Referer', 'https://app.example.com/settings')
      .send({});

    expect(res.status).toBe(200);
  });

  it('allows POST logout with valid Origin from API domain', async () => {
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Origin', 'https://api.example.com')
      .send({});

    expect(res.status).toBe(200);
  });

  it('rejects POST logout with no Origin and no Referer', async () => {
    const res = await request(app).post('/api/auth/logout').send({});

    expect(res.status).toBe(403);
    expect(res.body.message).toBe('Forbidden');
  });

  it('rejects POST logout with invalid Origin', async () => {
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Origin', 'https://evil.com')
      .send({});

    expect(res.status).toBe(403);
  });

  it('rejects POST logout with invalid Referer', async () => {
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Referer', 'https://evil.com/attack')
      .send({});

    expect(res.status).toBe(403);
  });

  it('rejects POST logout with Origin subdomain that differs from valid domain', async () => {
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Origin', 'https://evil-app.example.com')
      .send({});

    expect(res.status).toBe(403);
  });
});

describe('CSRF origin protection — /auth/refresh', () => {
  const app = createTestApp();

  it('allows POST refresh with valid Origin header', async () => {
    const res = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', 'https://app.example.com')
      .send({});

    expect(res.status).toBe(200);
  });

  it('allows POST refresh with valid Referer header', async () => {
    const res = await request(app)
      .post('/api/auth/refresh')
      .set('Referer', 'https://app.example.com/dashboard')
      .send({});

    expect(res.status).toBe(200);
  });

  it('rejects POST refresh with no Origin and no Referer', async () => {
    const res = await request(app).post('/api/auth/refresh').send({});

    expect(res.status).toBe(403);
  });

  it('rejects POST refresh with invalid Origin', async () => {
    const res = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', 'https://phishing.com')
      .send({});

    expect(res.status).toBe(403);
  });
});
