import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { importLimiter } from '../core/middlewares/distributed-limiter.middleware.js';

/**
 * `importLimiter` — `api_contracts.md` § 4 publishes it as
 * `createRateLimiter(15*60*1000, 10)`.
 *
 * Behavioural rather than source-reading: the limiter is mounted on a throwaway
 * app and driven past its ceiling, which is the only way to prove the window and
 * the count are actually in force. Each limiter gets its own in-memory store in
 * this environment (`config.redis.required` is false), so nothing else in the
 * suite shares this counter.
 */
const app = express();
app.use('/api/imports', importLimiter, (_req, res) => {
  res.status(200).json({ status: 'success' });
});

const hit = () => request(app).post('/api/imports');

describe('importLimiter', () => {
  it('is a middleware function', () => {
    expect(typeof importLimiter).toBe('function');
  });

  it('admits ten requests and refuses the eleventh with the shared envelope', async () => {
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const response = await hit();
      expect(response.status, `attempt ${attempt}`).toBe(200);
    }

    const refused = await hit();

    expect(refused.status).toBe(429);
    expect(refused.body.status).toBe('error');
    // The Stage 2 envelope, shared with every other limiter.
    expect(refused.body).toHaveProperty('message');
  });

  it('advertises the standard rate-limit headers', async () => {
    const response = await hit();

    expect(response.headers).toHaveProperty('ratelimit-limit');
    expect(response.headers).not.toHaveProperty('x-ratelimit-limit');
  });
});
