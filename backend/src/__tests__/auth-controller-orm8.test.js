import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Focused coverage for `AuthController` on Prisma ORM 7.
 *
 * The suites that already exercised this controller drove it through the HTTP
 * app or a single route; these tests call the handlers directly so the exact v7
 * statement each one builds is asserted: the criterion passed to `where`, the
 * columns passed to `select`, the payload passed to each write, and the
 * statement order inside `$transaction`.
 *
 * The fake evaluates the recorded `where` object against in-memory rows, so a
 * wrong column or a dropped conjunct changes the outcome instead of passing
 * silently, and it restores a snapshot when a transaction rejects, so the
 * array-form atomicity is checkable offline.
 */
const v7 = vi.hoisted(() => ({ store: {}, calls: [], failOn: undefined }));

vi.mock('../core/config/prisma.js', () => {
  /**
   * Delegate name on the client -> store key. The tests seed and read rows by
   * Prisma model name (`v7.store.User`) while the controller calls
   * `prisma.user`, so every statement is recorded under the model name.
   */
  const STORE_KEY = {
    user: 'User',
    refreshToken: 'RefreshToken',
    blacklistedToken: 'BlacklistedToken',
    authenticator: 'Authenticator',
  };

  const rowsOf = (model) => {
    v7.store[model] ??= [];
    return v7.store[model];
  };

  const same = (left, right) => {
    if (left instanceof Date && right instanceof Date) {
      return left.getTime() === right.getTime();
    }
    if (left instanceof Date || right instanceof Date) {
      return Number(left) === Number(right);
    }
    return left === right;
  };

  /** Evaluates a plain-object v7 `where` against one row. */
  const matches = (row, where) => {
    if (!where) return true;

    return Object.entries(where).every(([field, condition]) => {
      const isOperator =
        condition !== null &&
        typeof condition === 'object' &&
        !(condition instanceof Date);

      if (!isOperator) return same(row[field], condition);

      if ('not' in condition) return !same(row[field], condition.not);
      if ('in' in condition) {
        return condition.in.some((value) => same(row[field], value));
      }
      throw new Error(`prisma-fake: unsupported condition on '${field}'`);
    });
  };

  /** A v7 `select` object keeps only the columns flagged true. */
  const project = (row, select) => {
    if (!select) return { ...row };

    return Object.fromEntries(
      Object.entries(select)
        .filter(([, wanted]) => wanted)
        .map(([column]) => [column, row[column]]),
    );
  };

  const sortRows = (rows, orderBy) => {
    if (!orderBy) return rows;

    const [field, direction] = Object.entries(orderBy)[0];
    const value = (row) => {
      const raw = row[field];
      return raw instanceof Date ? raw.getTime() : raw;
    };

    return [...rows].sort((left, right) => {
      const a = value(left);
      const b = value(right);
      if (a === b) return 0;
      return (a < b ? -1 : 1) * (direction === 'desc' ? -1 : 1);
    });
  };

  /**
   * Defers a statement until it is awaited. The controller builds its
   * transaction statements first and passes the array to `$transaction`, so the
   * writes must not touch the store before the snapshot is taken.
   */
  const lazy = (run) => {
    let promise;
    return {
      // biome-ignore lint/suspicious/noThenProperty: an intentional thenable — this fixture exists to be awaited.
      then(onFulfilled, onRejected) {
        promise ??= Promise.resolve().then(run);
        return promise.then(onFulfilled, onRejected);
      },
      catch(onRejected) {
        return this.then(undefined, onRejected);
      },
      finally(onFinally) {
        return this.then(
          (value) => {
            onFinally();
            return value;
          },
          (error) => {
            onFinally();
            throw error;
          },
        );
      },
    };
  };

  const perform = (model, op, args, run) => {
    v7.calls.push({
      model,
      op,
      where: args?.where,
      select: args?.select,
      data: args?.data,
      orderBy: args?.orderBy,
    });

    const failure = v7.failOn?.({ model, op, args });
    if (failure) throw failure;

    return run();
  };

  const modelApi = (delegate) => {
    const model = STORE_KEY[delegate] ?? delegate;

    return {
      findUnique: (args = {}) =>
        lazy(() =>
          perform(model, 'findUnique', args, () => {
            const row = rowsOf(model).find((entry) =>
              matches(entry, args.where),
            );
            return row ? project(row, args.select) : null;
          }),
        ),
      findFirst: (args = {}) =>
        lazy(() =>
          perform(model, 'findFirst', args, () => {
            const row = rowsOf(model).find((entry) =>
              matches(entry, args.where),
            );
            return row ? project(row, args.select) : null;
          }),
        ),
      findMany: (args = {}) =>
        lazy(() =>
          perform(model, 'findMany', args, () =>
            sortRows(
              rowsOf(model).filter((entry) => matches(entry, args.where)),
              args.orderBy,
            ).map((row) => project(row, args.select)),
          ),
        ),
      create: (args = {}) =>
        lazy(() =>
          perform(model, 'create', args, () => {
            const rows = rowsOf(model);
            const row = { id: `${model}-${rows.length + 1}`, ...args.data };
            rows.push(row);
            return project(row, args.select);
          }),
        ),
      update: (args = {}) =>
        lazy(() =>
          perform(model, 'update', args, () => {
            const row = rowsOf(model).find((entry) =>
              matches(entry, args.where),
            );
            if (!row) throw new Error(`${model} row not found`);
            Object.assign(row, args.data ?? {});
            return project(row, args.select);
          }),
        ),
      delete: (args = {}) =>
        lazy(() =>
          perform(model, 'delete', args, () => {
            const rows = rowsOf(model);
            const index = rows.findIndex((entry) => matches(entry, args.where));
            if (index === -1) throw new Error(`${model} row not found`);
            return rows.splice(index, 1)[0];
          }),
        ),
      deleteMany: (args = {}) =>
        lazy(() =>
          perform(model, 'deleteMany', args, () => {
            const rows = rowsOf(model);
            const removed = rows.filter((entry) => matches(entry, args.where));
            const kept = rows.filter((entry) => !matches(entry, args.where));
            rows.length = 0;
            rows.push(...kept);
            return { count: removed.length };
          }),
        ),
      count: (args = {}) =>
        lazy(() =>
          perform(
            model,
            'count',
            args,
            () =>
              rowsOf(model).filter((entry) => matches(entry, args.where))
                .length,
          ),
        ),
    };
  };

  const snapshot = () =>
    Object.fromEntries(
      Object.entries(v7.store).map(([model, rows]) => [
        model,
        rows.map((row) => ({ ...row })),
      ]),
    );

  const restore = (saved) => {
    for (const model of Object.keys(v7.store)) delete v7.store[model];
    for (const [model, rows] of Object.entries(saved)) v7.store[model] = rows;
  };

  /** Array and callback forms, both with a snapshot taken on entry. */
  const transaction = (input) => {
    const saved = snapshot();
    const run =
      typeof input === 'function'
        ? () => input(prisma)
        : () => Promise.all(input);

    return run().catch((error) => {
      restore(saved);
      throw error;
    });
  };

  const prisma = new Proxy(
    {},
    {
      get: (_target, property) => {
        if (typeof property !== 'string') return undefined;
        if (property === '$transaction') return transaction;
        // Keep the client from looking thenable.
        if (property === 'then') return undefined;
        return modelApi(property);
      },
    },
  );

  return { default: prisma };
});

// The controller imports `AuditService` and `MfaService`; both are replaced so
// no real mail is sent and the audit trail stays observable.
vi.mock('../core/utils/audit.service.js', () => ({
  AuditService: { log: vi.fn().mockResolvedValue(undefined) },
  AuditAction: {
    SESSION_REVOKED: 'SESSION_REVOKED',
    SECURITY_UPDATE: 'SECURITY_UPDATE',
  },
}));

vi.mock('../modules/auth/services/mfa.service.js', () => ({
  MfaService: {
    requestEmailRecovery: vi.fn().mockResolvedValue(undefined),
    verifyEmailRecovery: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('../utils/mailer.js', () => ({
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));

const { AuthController } = await import(
  '../modules/auth/controllers/auth.controller.js'
);
const { AuditService } = await import('../core/utils/audit.service.js');
const { MfaService } = await import('../modules/auth/services/mfa.service.js');
const { sendEmail } = await import('../utils/mailer.js');

const USER_ID = 'user-1';
const CURRENT_SESSION = 'session-current';

function makeRes() {
  const res = {
    json: vi.fn(),
    status: vi.fn(),
    cookie: vi.fn(),
  };
  res.status.mockReturnValue(res);
  return res;
}

const makeReq = (overrides = {}) => ({
  user: { userId: USER_ID, sessionId: CURRENT_SESSION, role: 'USER' },
  params: {},
  body: {},
  ip: '127.0.0.1',
  get: vi.fn().mockReturnValue('vitest'),
  ...overrides,
});

const session = (id, overrides = {}) => ({
  id,
  userId: USER_ID,
  tokenHash: `hash-${id}`,
  expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  lastUsedAt: new Date(),
  createdAt: new Date(),
  ipAddress: '127.0.0.1',
  userAgent: 'Chrome',
  fingerprint: null,
  rememberMe: false,
  ...overrides,
});

/** Database statements only, in the order they reached the client. */
const dbOps = () => v7.calls.map((call) => `${call.model}.${call.op}`);

const opCall = (model, op) =>
  v7.calls.find((call) => call.model === model && call.op === op);

beforeEach(() => {
  vi.clearAllMocks();
  v7.calls.length = 0;
  v7.failOn = undefined;
  for (const model of Object.keys(v7.store)) delete v7.store[model];
  v7.store.RefreshToken = [session(CURRENT_SESSION)];
  v7.store.BlacklistedToken = [];
});

describe('AuthController.sessionStatus', () => {
  it('reads only the two MFA flags it reports', async () => {
    v7.store.User = [
      { id: USER_ID, mfaEnabled: true, mfaRecoveryPending: false },
    ];
    const res = makeRes();

    await AuthController.sessionStatus(makeReq(), res, vi.fn());

    // findUnique({ where: { id }, select: { mfaEnabled, mfaRecoveryPending } })
    const read = opCall('User', 'findUnique');
    expect(read.where).toEqual({ id: USER_ID });
    expect(read.select).toEqual({ mfaEnabled: true, mfaRecoveryPending: true });
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'success',
        data: expect.objectContaining({
          user: expect.objectContaining({
            mfaEnabled: true,
            mfaRecoveryPending: false,
          }),
        }),
      }),
    );
  });

  it('rejects with 404 when the user row is gone', async () => {
    const res = makeRes();
    const next = vi.fn();

    await AuthController.sessionStatus(makeReq(), res, next);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 404 }),
    );
    expect(res.json).not.toHaveBeenCalled();
  });
});

describe('AuthController.listSessions', () => {
  it('filters by userId, keeps the narrowed projection and orders by lastUsedAt desc', async () => {
    const older = session('session-older', {
      lastUsedAt: new Date(Date.now() - 60 * 60 * 1000),
    });
    const newer = session('session-newer', {
      lastUsedAt: new Date(Date.now() - 60 * 1000),
    });
    // A session of another user must never appear; the fake evaluates the
    // filter, so a `where` that stopped constraining userId fails here.
    v7.store.RefreshToken = [
      session(CURRENT_SESSION),
      older,
      newer,
      session('someone-else', { userId: 'user-2' }),
    ];
    const res = makeRes();

    await AuthController.listSessions(makeReq(), res, vi.fn());

    const read = opCall('RefreshToken', 'findMany');
    expect(read.where).toEqual({ userId: USER_ID });
    expect(read.orderBy).toEqual({ lastUsedAt: 'desc' });
    // The eight metadata columns, and only those.
    expect(read.select).toEqual({
      id: true,
      ipAddress: true,
      userAgent: true,
      fingerprint: true,
      rememberMe: true,
      lastUsedAt: true,
      expiresAt: true,
      createdAt: true,
    });

    const body = res.json.mock.calls[0][0];
    // Newest first — the current session was seeded last. Ascending order would
    // produce the exact reverse.
    expect(body.data.map((row) => row.id)).toEqual([
      CURRENT_SESSION,
      'session-newer',
      'session-older',
    ]);
    expect(body.data.find((row) => row.id === CURRENT_SESSION).isCurrent).toBe(
      true,
    );
    // The widened row would have carried tokenHash/userId.
    for (const row of body.data) {
      expect(row).not.toHaveProperty('tokenHash');
      expect(row).not.toHaveProperty('userId');
    }
  });
});

describe('AuthController.revokeSession', () => {
  it('deletes then blacklists inside one transaction, and audits afterwards', async () => {
    const target = session('session-2');
    v7.store.RefreshToken.push(target);
    const res = makeRes();
    // Capture the rows visible at audit time to prove the audit runs after the
    // transaction has committed.
    let rowsAtAudit;
    AuditService.log.mockImplementation(() => {
      rowsAtAudit = v7.store.RefreshToken.map((row) => row.id);
    });

    await AuthController.revokeSession(
      makeReq({ params: { id: 'session-2' } }),
      res,
      vi.fn(),
    );

    // Read, then the two statements in their original order.
    expect(dbOps()).toEqual([
      'RefreshToken.findFirst',
      'RefreshToken.delete',
      'BlacklistedToken.create',
    ]);
    expect(opCall('RefreshToken', 'findFirst').where).toEqual({
      id: 'session-2',
    });
    expect(opCall('RefreshToken', 'delete').where).toEqual({ id: 'session-2' });
    const blacklist = opCall('BlacklistedToken', 'create');
    expect(blacklist.where).toBeUndefined();
    expect(blacklist.data).toEqual({
      tokenHash: 'hash-session-2',
      userId: USER_ID,
      expiresAt: target.expiresAt,
      reason: 'Manual session revocation',
    });
    expect(rowsAtAudit).toEqual([CURRENT_SESSION]);
    expect(AuditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'SESSION_REVOKED' }),
    );
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'success',
        message: 'Session revoked.',
      }),
    );
  });

  it('rolls the delete back and skips the audit when the blacklist insert fails', async () => {
    v7.store.RefreshToken.push(session('session-2'));
    const res = makeRes();
    const next = vi.fn();
    v7.failOn = ({ model, op }) =>
      model === 'BlacklistedToken' && op === 'create'
        ? new Error('blacklist insert failed')
        : undefined;

    await AuthController.revokeSession(
      makeReq({ params: { id: 'session-2' } }),
      res,
      next,
    );

    // Both statements were attempted inside the transaction (the failing
    // attempt is recorded before it throws)...
    expect(dbOps()).toEqual([
      'RefreshToken.findFirst',
      'RefreshToken.delete',
      'BlacklistedToken.create',
    ]);
    // ...the failure propagated instead of being swallowed...
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'blacklist insert failed' }),
    );
    // ...and the delete did not survive it. A statement issued outside the
    // transaction would not have been restored here.
    expect(v7.store.RefreshToken.map((row) => row.id)).toEqual([
      CURRENT_SESSION,
      'session-2',
    ]);
    expect(AuditService.log).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });

  it('refuses to revoke the current session without touching the database', async () => {
    const next = vi.fn();

    await AuthController.revokeSession(
      makeReq({ params: { id: CURRENT_SESSION } }),
      makeRes(),
      next,
    );

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 400 }),
    );
    expect(dbOps()).toEqual([]);
  });

  it('rejects a session that belongs to another user', async () => {
    v7.store.RefreshToken.push(session('foreign', { userId: 'user-2' }));
    const next = vi.fn();

    await AuthController.revokeSession(
      makeReq({ params: { id: 'foreign' } }),
      makeRes(),
      next,
    );

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 404 }),
    );
    expect(dbOps()).toEqual(['RefreshToken.findFirst']);
  });
});

describe('AuthController.revokeAllOtherSessions', () => {
  it('constrains the read and the delete with the same userId + id-not predicate', async () => {
    const first = session('session-2');
    const second = session('session-2b');
    v7.store.RefreshToken.push(first, second);
    const res = makeRes();
    let rowsAtAudit;
    AuditService.log.mockImplementation(() => {
      rowsAtAudit = v7.store.RefreshToken.map((row) => row.id);
    });

    await AuthController.revokeAllOtherSessions(makeReq(), res, vi.fn());

    expect(dbOps()).toEqual([
      'RefreshToken.findMany',
      'RefreshToken.deleteMany',
      'BlacklistedToken.create',
      'BlacklistedToken.create',
    ]);

    const read = opCall('RefreshToken', 'findMany');
    const remove = opCall('RefreshToken', 'deleteMany');
    // The `id` primary key is non-null, so `id: { not }` is the same predicate
    // as `NOT (id = current)`, conjoined with the userId filter.
    expect(read.where).toEqual({
      userId: USER_ID,
      id: { not: CURRENT_SESSION },
    });
    // One predicate, used for both statements: the delete can never widen
    // beyond the rows that were read.
    expect(remove.where).toEqual(read.where);

    const creates = v7.calls.filter(
      (call) => call.model === 'BlacklistedToken' && call.op === 'create',
    );
    // Exactly the two sessions that are not the current one, in read order.
    expect(creates.map((call) => call.data.tokenHash)).toEqual([
      'hash-session-2',
      'hash-session-2b',
    ]);
    for (const call of creates) {
      expect(call.data).toMatchObject({
        userId: USER_ID,
        reason: 'Revoke all other sessions',
      });
    }
    // Only the current session survives, and the audit saw the committed state.
    expect(rowsAtAudit).toEqual([CURRENT_SESSION]);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: '2 session(s) revoked.',
        data: { revokedCount: 2 },
      }),
    );
  });

  it('rolls back the bulk delete when one blacklist insert fails', async () => {
    v7.store.RefreshToken.push(session('session-2'), session('session-2b'));
    const next = vi.fn();
    let created = 0;
    v7.failOn = ({ model, op }) => {
      if (model === 'BlacklistedToken' && op === 'create' && ++created === 2) {
        return new Error('blacklist insert failed');
      }
      return undefined;
    };

    await AuthController.revokeAllOtherSessions(makeReq(), makeRes(), next);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'blacklist insert failed' }),
    );
    // The bulk delete was undone: every session is still there.
    expect(v7.store.RefreshToken.map((row) => row.id).sort()).toEqual([
      'session-2',
      'session-2b',
      CURRENT_SESSION,
    ]);
    expect(AuditService.log).not.toHaveBeenCalled();
  });

  it('returns early without a transaction when no other session exists', async () => {
    const res = makeRes();

    await AuthController.revokeAllOtherSessions(makeReq(), res, vi.fn());

    expect(dbOps()).toEqual(['RefreshToken.findMany']);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'No other sessions to revoke.',
        data: { revokedCount: 0 },
      }),
    );
    expect(AuditService.log).not.toHaveBeenCalled();
  });
});

describe('AuthController MFA recovery', () => {
  it('requestMfaEmailRecovery reads only id/email/mfaEnabled and stays silent for ineligible accounts', async () => {
    v7.store.User = [{ id: USER_ID, email: 'a@b.c', mfaEnabled: false }];
    const res = makeRes();

    await AuthController.requestMfaEmailRecovery(
      makeReq({ body: { userId: USER_ID } }),
      res,
      vi.fn(),
    );

    const read = opCall('User', 'findUnique');
    expect(read.where).toEqual({ id: USER_ID });
    expect(read.select).toEqual({ id: true, email: true, mfaEnabled: true });
    expect(MfaService.requestEmailRecovery).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'success' }),
    );
  });

  it('requestMfaEmailRecovery hands the narrowed user to the MFA service when eligible', async () => {
    v7.store.User = [{ id: USER_ID, email: 'a@b.c', mfaEnabled: true }];
    const req = makeReq({ body: { userId: USER_ID } });
    const res = makeRes();

    await AuthController.requestMfaEmailRecovery(req, res, vi.fn());

    expect(MfaService.requestEmailRecovery).toHaveBeenCalledWith(
      { id: USER_ID, email: 'a@b.c', mfaEnabled: true },
      req,
    );
    expect(AuditService.log).toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Recovery email sent.' }),
    );
  });

  it('verifyMfaRecoveryToken disables MFA, wipes authenticators, then emails and audits', async () => {
    v7.store.User = [
      { id: USER_ID, email: 'a@b.c', mfaEnabled: false, mfaSecret: null },
    ];
    v7.store.Authenticator = [
      { id: 'auth-1', userId: USER_ID },
      { id: 'auth-2', userId: 'user-2' },
    ];
    const res = makeRes();

    await AuthController.verifyMfaRecoveryToken(
      makeReq({ body: { userId: USER_ID, token: 'tok' } }),
      res,
      vi.fn(),
    );

    expect(dbOps()).toEqual([
      'User.update',
      'Authenticator.deleteMany',
      'User.findUnique',
    ]);
    const update = opCall('User', 'update');
    expect(update.where).toEqual({ id: USER_ID });
    expect(update.data).toEqual({ mfaEnabled: false, mfaSecret: null });
    const wipe = opCall('Authenticator', 'deleteMany');
    expect(wipe.where).toEqual({ userId: USER_ID });
    // Only this user's authenticator was removed.
    expect(v7.store.Authenticator.map((row) => row.id)).toEqual(['auth-2']);
    // The full row is read for the address only; the mail carries no secret.
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'a@b.c' }),
    );
    expect(AuditService.log).toHaveBeenCalled();
  });
});
