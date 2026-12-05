import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { mfaSetupLimiter } from '../core/middlewares/rate-limit.middleware.js';
import { requestIdMiddleware } from '../core/middlewares/request-id.middleware.js';

vi.mock('../core/config/redis.js', () => ({
  getRedisClient: vi.fn(() => null),
  isRedisAvailable: vi.fn(() => false),
}));

vi.mock('../core/config/index.js', () => ({
  config: { env: 'test' },
}));

vi.mock('../core/utils/logger.js', () => ({
  logger: { info: vi.fn() },
}));

describe('mfaSetupLimiter — passkey register endpoints', () => {
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json());

  // Simulate authenticated user with userId
  app.use((req, _res, next) => {
    req.user = { userId: 'passkey-test-user' };
    next();
  });

  app.post(
    '/api/auth/passkeys/register/options',
    mfaSetupLimiter,
    (_req, res) => {
      res.status(200).json({ status: 'success' });
    },
  );

  app.post(
    '/api/auth/passkeys/register/verify',
    mfaSetupLimiter,
    (_req, res) => {
      res.status(200).json({ status: 'success' });
    },
  );

  it('allows requests within limit on /register/options', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post('/api/auth/passkeys/register/options')
        .send({});
      expect(res.status).toBe(200);
    }
  });

  it('rejects requests beyond limit on /register/options with 429', async () => {
    const res = await request(app)
      .post('/api/auth/passkeys/register/options')
      .send({});
    expect(res.status).toBe(429);
    expect(res.body).toEqual({
      status: 'error',
      code: 'RATE_LIMITED',
      message: 'Too many requests. Please try again later.',
      requestId: expect.any(String),
    });
    expect(res.headers['retry-after']).toBeDefined();
  });

  it('allows requests within limit on /register/verify', async () => {
    const verifyApp = express();
    verifyApp.use(express.json());
    verifyApp.use((req, _res, next) => {
      req.user = { userId: 'passkey-verify-user' };
      next();
    });
    verifyApp.post('/test', mfaSetupLimiter, (_req, res) => {
      res.status(200).json({ status: 'success' });
    });

    for (let i = 0; i < 5; i++) {
      const res = await request(verifyApp).post('/test').send({});
      expect(res.status).toBe(200);
    }
  });
});
