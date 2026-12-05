import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The controller writes through the Prisma ORM 7 singleton
 * (`prisma.pushSubscription.upsert({ where, update, create })`). The mock
 * records that one write so the assertions below read the real criterion and
 * payload; every other property resolves to a model-shaped no-op, which also
 * keeps `core/config/prisma.js` from opening a real pool.
 */
const pushUpserts = vi.hoisted(() => []);

vi.mock('../../../core/config/prisma.js', () => {
  const noop = vi.fn().mockResolvedValue({});
  const model = new Proxy({}, { get: () => noop });
  const pushSubscription = {
    upsert: vi.fn(async (args) => {
      pushUpserts.push(args);
      return {};
    }),
  };

  return {
    default: new Proxy(
      {},
      {
        get: (_target, property) =>
          property === 'pushSubscription' ? pushSubscription : model,
      },
    ),
  };
});
vi.mock('../../../core/utils/activity.service.js', () => ({
  ActivityLogService: { log: vi.fn() },
}));
vi.mock('../../../core/utils/audit.service.js', () => ({
  AuditAction: {},
  AuditService: { log: vi.fn() },
}));
vi.mock('../../../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { AuthController } from '../controllers/auth.controller.js';

beforeEach(() => {
  vi.clearAllMocks();
  pushUpserts.length = 0;
});

// The DNS spy must never survive a failed assertion: a leaked public-IP lookup
// would make the loopback case below resolve to a public address, so the guard
// would accept it and the rejection test would pass or fail for the wrong
// reason.
afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * The outbound-webhook SSRF suite (SSRF-1) was removed with the webhook
 * feature. This guards the remaining server-side fetch sink: the Web Push
 * endpoint, which the server POSTs to via web-push on every notification.
 */
describe('SSRF-2: push subscription endpoints must be public https URLs', () => {
  const makeReq = (endpoint) => ({
    user: { userId: 'user-1' },
    body: {
      subscription: {
        endpoint,
        keys: { p256dh: `${'B'.repeat(87)}=`, auth: 'A'.repeat(24) },
      },
    },
  });
  const makeRes = () => {
    const res = {};
    res.status = vi.fn().mockReturnThis();
    res.json = vi.fn().mockReturnThis();
    return res;
  };

  it('rejects an http endpoint pointing at a private literal IP', async () => {
    const req = makeReq('http://169.254.169.254/latest/meta-data/');
    const res = makeRes();
    const next = vi.fn();
    await AuthController.subscribePush(req, res, next);
    // Controller propagates the 400 through next() (global error handler path)
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 400 }),
    );
  });

  it('rejects a loopback https endpoint', async () => {
    const req = makeReq('https://127.0.0.1:9443/internal');
    const res = makeRes();
    const next = vi.fn();
    await AuthController.subscribePush(req, res, next);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 400 }),
    );
  });

  it('rejects an internal hostname endpoint', async () => {
    const req = makeReq('https://redis.internal/queue');
    const res = makeRes();
    const next = vi.fn();
    await AuthController.subscribePush(req, res, next);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 400 }),
    );
  });

  it('rejects an unresolvable hostname', async () => {
    const req = makeReq('https://does-not-exist.invalid/hook');
    const res = makeRes();
    const next = vi.fn();
    await AuthController.subscribePush(req, res, next);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 400 }),
    );
  }, 15000);

  it('still accepts a well-formed public https endpoint (upsert path preserved)', async () => {
    const dnsMod = await import('node:dns');
    const spy = vi
      .spyOn(dnsMod.promises, 'lookup')
      .mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);

    const req = makeReq('https://fcm.googleapis.com/fcm/send/valid-canary');
    const res = makeRes();
    const next = vi.fn();
    await AuthController.subscribePush(req, res, next);

    // The v7 write is one call: the unique column is the `where` criterion and
    // `create`/`update` are siblings of `where` (no `data:` wrapper). Both
    // payloads are asserted whole, so a dropped field would fail here.
    expect(pushUpserts).toHaveLength(1);
    expect(pushUpserts[0].where).toEqual({
      endpoint: 'https://fcm.googleapis.com/fcm/send/valid-canary',
    });
    expect(pushUpserts[0].create).toEqual({
      userId: 'user-1',
      endpoint: 'https://fcm.googleapis.com/fcm/send/valid-canary',
      p256dh: `${'B'.repeat(87)}=`,
      auth: 'A'.repeat(24),
    });
    expect(pushUpserts[0].update).toEqual({
      userId: 'user-1',
      p256dh: `${'B'.repeat(87)}=`,
      auth: 'A'.repeat(24),
    });
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'success' }),
    );
    spy.mockRestore();
  });

  it('records no write for a rejected endpoint', async () => {
    const res = makeRes();
    const next = vi.fn();
    await AuthController.subscribePush(
      makeReq('https://127.0.0.1:9443/internal'),
      res,
      next,
    );

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 400 }),
    );
    expect(pushUpserts).toHaveLength(0);
  });
});
