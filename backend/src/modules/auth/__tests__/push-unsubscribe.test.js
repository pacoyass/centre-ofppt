import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `DELETE /api/auth/mfa/push/subscribe`.
 *
 * The row is unique by `endpoint`, but the delete is issued scoped to the
 * session user: an endpoint is not a secret, so without the `userId` predicate
 * one account could clear another account's alert subscription.
 */
const deleteMany = vi.hoisted(() => vi.fn());

vi.mock('../../../core/config/prisma.js', () => {
  const noop = vi.fn().mockResolvedValue({});
  const model = new Proxy({}, { get: () => noop });

  return {
    default: new Proxy(
      {},
      {
        get: (_target, property) =>
          property === 'pushSubscription' ? { deleteMany } : model,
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

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/device-token';

function makeRes() {
  return {
    status: vi.fn().mockReturnThis(),
    end: vi.fn(),
    json: vi.fn(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('AuthController.unsubscribePush', () => {
  it('deletes only the session user row and answers 204', async () => {
    deleteMany.mockResolvedValue({ count: 1 });

    const req = { user: { userId: 'user-1' }, query: { endpoint: ENDPOINT } };
    const res = makeRes();
    const next = vi.fn();

    await AuthController.unsubscribePush(req, res, next);

    expect(deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', endpoint: ENDPOINT },
    });
    expect(res.status).toHaveBeenCalledWith(204);
    expect(res.end).toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it('answers 404 when this user has no such subscription', async () => {
    deleteMany.mockResolvedValue({ count: 0 });

    const req = { user: { userId: 'user-1' }, query: { endpoint: ENDPOINT } };
    const res = makeRes();
    const next = vi.fn();

    await AuthController.unsubscribePush(req, res, next);

    expect(res.status).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0].statusCode).toBe(404);
    expect(next.mock.calls[0][0].message).toBe(
      'No push subscription found for this endpoint',
    );
  });

  it('refuses an unauthenticated caller before touching the database', async () => {
    const req = { query: { endpoint: ENDPOINT } };
    const res = makeRes();
    const next = vi.fn();

    await AuthController.unsubscribePush(req, res, next);

    expect(deleteMany).not.toHaveBeenCalled();
    expect(next.mock.calls[0][0].statusCode).toBe(401);
  });
});
