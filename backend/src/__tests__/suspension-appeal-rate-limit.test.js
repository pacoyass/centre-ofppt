import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { suspensionAppealLimiter } from '../core/middlewares/rate-limit.middleware.js';

const RUN = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

describe('suspension appeal link limiter', () => {
  it('limits confirmation attempts per opaque link and emits the shared envelope', async () => {
    const app = express();
    app.use(express.json());
    app.post('/confirm', suspensionAppealLimiter, (_req, res) => {
      res.json({ status: 'success' });
    });
    const token = `appeal-${RUN}`;

    for (let index = 0; index < 10; index += 1) {
      const response = await request(app).post('/confirm').send({ token });
      expect(response.status).toBe(200);
    }

    const limited = await request(app).post('/confirm').send({ token });
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('RATE_LIMITED');
    expect(limited.headers['retry-after']).toBeDefined();
  });
});
