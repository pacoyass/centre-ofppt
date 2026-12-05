import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The appeal-write limiter — mounted on the real router, and keyed per account.
 *
 * `api_contracts.md` § 8 publishes `createRateLimiter(60*60*1000, 10)` and § 11
 * repeats the pair as `appealWriteLimiter` (1 h, 10). The owner ratified the pair
 * **and** the partition on 2026-12-03: ten writes per hour **per authenticated
 * account**, so accounts behind one NAT do not share a counter.
 * `APPEAL_WRITE_LIMIT` is the single place both numbers are written down, so the
 * assertions below are made against that source instead of re-typing them.
 *
 * Behavioural rather than source-reading: the **real appeals router** is mounted
 * and driven past its ceiling. It lives in its own file so its in-memory counters
 * cannot leak into the other appeals tests.
 */

const { prismaMock, loggerMock, state } = vi.hoisted(() => {
  const model = () => ({
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  });

  const prisma = {
    appeal: model(),
    appealMessage: model(),
    answer: model(),
    answerGrade: model(),
    attempt: model(),
    attemptResult: model(),
    gradeHistory: model(),
    studentProfile: model(),
    auditLog: model(),
    notification: model(),
    $transaction: vi.fn(),
  };

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  return { prismaMock: prisma, loggerMock: logger, state: { userId: 'acc-1' } };
});

vi.mock('../../../core/config/prisma.js', () => ({ default: prismaMock }));
vi.mock('../../../core/utils/logger.js', () => ({ logger: loggerMock }));

vi.mock(
  '../../../core/middlewares/auth.middleware.js',
  async (importOriginal) => {
    const actual = await importOriginal();

    return {
      ...actual,
      // Only the token check is replaced. The account is switchable, which is
      // what lets a test prove two accounts hold independent counters.
      authenticate: (req, _res, next) => {
        req.user = {
          userId: state.userId,
          role: 'USER',
          roles: ['USER'],
          permissions: [],
        };
        return next();
      },
    };
  },
);

import {
  errorHandler,
  notFoundHandler,
} from '../../../core/middlewares/error.middleware.js';
import { requestIdMiddleware } from '../../../core/middlewares/request-id.middleware.js';
import { APPEAL_WRITE_LIMIT } from '../middlewares/appeal-write-limiter.middleware.js';
import appealsRoutes from '../routes/appeals.routes.js';

function createApp() {
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json());
  app.use('/api/appeals', appealsRoutes);
  app.use('/api', notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();

const body = {
  attemptId: 'attempt-1',
  scope: 'OVERALL',
  message: 'Selon le cours, cette commande est correcte.',
};

const post = () => request(app).post('/api/appeals').send(body);

beforeEach(() => {
  // The request never needs to succeed for this file: a limiter refusal happens
  // before the profile lookup and before the service.
  prismaMock.studentProfile.findUnique.mockResolvedValue({
    id: 'profile-1',
    userId: state.userId,
    firstName: 'Amine',
    lastName: 'El Idrissi',
    studentNumber: 'STU-0001',
  });
  prismaMock.$transaction.mockRejectedValue(new Error('not needed here'));
});

describe('the published policy', () => {
  it('is ten requests per hour, unchanged', () => {
    // § 8: `createRateLimiter(60*60*1000, 10)`; § 11: 1 h / 10.
    expect(APPEAL_WRITE_LIMIT.windowMs).toBe(60 * 60 * 1000);
    expect(APPEAL_WRITE_LIMIT.max).toBe(10);
  });
});

describe('POST /api/appeals — the limiter is mounted', () => {
  it('admits ten requests and refuses the eleventh with 429', async () => {
    for (let attempt = 1; attempt <= APPEAL_WRITE_LIMIT.max; attempt += 1) {
      const response = await post();
      // Whatever the outcome for this account — created, refused, not found — it
      // is not a rate-limit rejection.
      expect(response.status, `attempt ${attempt}`).not.toBe(429);
    }

    const refused = await post();

    expect(refused.status).toBe(429);
    // The Stage 2 envelope every limiter shares.
    expect(refused.body.status).toBe('error');
    expect(refused.body.code).toBe('RATE_LIMITED');
    expect(refused.body).toHaveProperty('message');
    expect(refused.body).toHaveProperty('requestId');
    expect(refused.headers).toHaveProperty('retry-after');
  });

  it('advertises the standard rate-limit headers, including the window', async () => {
    const response = await post();

    expect(response.headers).toHaveProperty('ratelimit-limit');
    expect(response.headers).not.toHaveProperty('x-ratelimit-limit');

    // This version publishes the policy as `<count>;w=<window-seconds>`, so the
    // header itself is the evidence for both numbers: ten, per 3600 seconds.
    expect(response.headers['ratelimit-policy']).toBe(
      `${APPEAL_WRITE_LIMIT.max};w=${APPEAL_WRITE_LIMIT.windowMs / 1000}`,
    );
  });

  it('counts per account: a second account starts with its own budget', async () => {
    // Exhaust the first account in this test only.
    for (let attempt = 1; attempt <= APPEAL_WRITE_LIMIT.max; attempt += 1) {
      await post();
    }

    // A different authenticated account is a different counter — the whole point
    // of keying on the session instead of the address, which every request in
    // this file shares.
    state.userId = 'acc-2';
    const other = await post();
    expect(other.status).not.toBe(429);

    // And the first account is still refused: the two counters are independent,
    // not reset.
    state.userId = 'acc-1';
    const exhausted = await post();
    expect(exhausted.status).toBe(429);
  });
});
