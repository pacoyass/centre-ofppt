import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { verifyEmailLimiter } from '../core/middlewares/rate-limit.middleware.js';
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

describe('verifyEmailLimiter', () => {
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json());
  app.post('/api/auth/verify-email', verifyEmailLimiter, (_req, res) => {
    res.status(200).json({ status: 'success' });
  });

  it('should allow requests within limit', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post('/api/auth/verify-email')
        .send({ token: 'abc' });
      expect(res.status).toBe(200);
    }
  });

  it('should reject requests beyond limit with 429', async () => {
    const res = await request(app)
      .post('/api/auth/verify-email')
      .send({ token: 'abc' });
    expect(res.status).toBe(429);
    expect(res.body).toEqual({
      status: 'error',
      code: 'RATE_LIMITED',
      message: 'Too many requests. Please try again later.',
      requestId: expect.any(String),
    });
    expect(res.headers['retry-after']).toBeDefined();
  });
});
