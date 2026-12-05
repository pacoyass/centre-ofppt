import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * AuditService's strict opt-in, and the guarantee that an audit insert failure
 * is never described to a client.
 *
 * Two properties are pinned here:
 *
 * 1. **Strict is per call, never per module.** `AuditService.log` keeps
 *    swallowing an insert failure unless this exact call passes
 *    `{ strict: true }`. The last suite calls the same mocked-to-fail method
 *    both ways in one test, so a change that made strict global would fail.
 * 2. **The failure is retold to nobody.** The status a client receives is the
 *    masked `500 INTERNAL_ERROR` envelope, with no audit, driver or SQL detail —
 *    in any environment, because the masking branch that governs shipped
 *    behaviour is asserted directly rather than inferred from the test runner.
 */

const { prismaMock, loggerMock } = vi.hoisted(() => ({
  prismaMock: { auditLog: { create: vi.fn() } },
  loggerMock: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../core/config/prisma.js', () => ({ default: prismaMock }));
vi.mock('../core/utils/logger.js', () => ({ logger: loggerMock }));
// Pinned to the production branch so the client-facing assertions below do not
// depend on the runner's NODE_ENV. In `development` the central handler is
// documented to echo an unexpected error's own message for local debugging; that
// pre-existing policy is not the shipped behaviour and is not what is asserted.
vi.mock('../core/config/index.js', () => ({ config: { env: 'production' } }));

const { AuditService } = await import('../core/utils/audit.service.js');
const { errorHandler } = await import(
  '../core/middlewares/error.middleware.js'
);

const TEACHER_ID = 'teacher-0000-0000-0000-000000000001';
const ENROLLMENT_ID = 'enrollment-0000-0000-0000-000000000001';

const auditData = () => ({
  userId: TEACHER_ID,
  action: 'ENROLLMENT_WITHDRAWN',
  ipAddress: '203.0.113.7',
  userAgent: 'vitest',
  details: { enrollmentId: ENROLLMENT_ID },
});

beforeEach(() => {
  prismaMock.auditLog.create.mockReset();
  loggerMock.info.mockReset();
  loggerMock.warn.mockReset();
  loggerMock.error.mockReset();
});

describe('default behaviour is unchanged', () => {
  it('swallows an insert failure and still records it on the server', async () => {
    const failure = new Error('insert into "audit_logs" failed');
    prismaMock.auditLog.create.mockRejectedValueOnce(failure);

    await expect(AuditService.log(auditData())).resolves.toBeUndefined();

    expect(loggerMock.error).toHaveBeenCalledWith(
      '[Audit] Failed to create audit log entry',
      failure,
    );
  });

  it('swallows the failure when an options bag is passed without strict', async () => {
    prismaMock.auditLog.create.mockRejectedValueOnce(new Error('down'));

    await expect(
      AuditService.log(auditData(), undefined, {}),
    ).resolves.toBeUndefined();
  });

  it('writes through the global client and logs the action', async () => {
    prismaMock.auditLog.create.mockResolvedValueOnce({ id: 'audit-1' });

    await AuditService.log(auditData());

    expect(prismaMock.auditLog.create).toHaveBeenCalledWith({
      data: {
        userId: TEACHER_ID,
        action: 'ENROLLMENT_WITHDRAWN',
        ipAddress: '203.0.113.7',
        userAgent: 'vitest',
        details: { enrollmentId: ENROLLMENT_ID },
      },
    });
    expect(loggerMock.info).toHaveBeenCalledWith(
      `[Audit] ENROLLMENT_WITHDRAWN - User: ${TEACHER_ID}`,
    );
    expect(loggerMock.error).not.toHaveBeenCalled();
  });

  it('defaults a missing details object instead of rejecting the write', async () => {
    prismaMock.auditLog.create.mockResolvedValueOnce({ id: 'audit-1' });

    await AuditService.log({ userId: TEACHER_ID, action: 'LOGOUT' });

    expect(prismaMock.auditLog.create.mock.calls[0][0].data.details).toEqual(
      {},
    );
  });
});

describe('strict mode', () => {
  it('rejects with the original insertion error', async () => {
    const failure = new Error('audit insert failed');
    prismaMock.auditLog.create.mockRejectedValueOnce(failure);

    // Identity, not merely "some error": the caller's transaction must see the
    // same object so the driver decides the status, and no wrapper can hide it.
    await expect(
      AuditService.log(auditData(), null, { strict: true }),
    ).rejects.toBe(failure);
  });

  it('logs the failure before propagating it, so the diagnostic survives', async () => {
    const failure = new Error('audit insert failed');
    prismaMock.auditLog.create.mockRejectedValueOnce(failure);

    await expect(
      AuditService.log(auditData(), null, { strict: true }),
    ).rejects.toBe(failure);

    expect(loggerMock.error).toHaveBeenCalledWith(
      '[Audit] Failed to create audit log entry',
      failure,
    );
  });

  it('resolves normally when the insert succeeds', async () => {
    prismaMock.auditLog.create.mockResolvedValueOnce({ id: 'audit-1' });

    await expect(
      AuditService.log(auditData(), null, { strict: true }),
    ).resolves.toBeUndefined();

    expect(prismaMock.auditLog.create).toHaveBeenCalledTimes(1);
    expect(loggerMock.info).toHaveBeenCalledTimes(1);
  });

  it('writes through the transaction client, not the global one', async () => {
    const txCreate = vi.fn().mockResolvedValue({ id: 'audit-tx' });

    await AuditService.log(
      auditData(),
      { auditLog: { create: txCreate } },
      {
        strict: true,
      },
    );

    expect(txCreate).toHaveBeenCalledTimes(1);
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
  });
});

describe('strict is opt-in per call', () => {
  it('leaves the default behaviour intact for every other caller', async () => {
    const failure = new Error('audit insert failed');
    // Both calls fail identically; only the opt-in one may reject. A change that
    // made strict global would break the second expectation.
    prismaMock.auditLog.create.mockRejectedValue(failure);

    await expect(
      AuditService.log(auditData(), null, { strict: true }),
    ).rejects.toBe(failure);

    await expect(AuditService.log(auditData())).resolves.toBeUndefined();
    await expect(
      AuditService.log(auditData(), null, { strict: false }),
    ).resolves.toBeUndefined();
  });
});

describe('client-facing masking', () => {
  const responseStub = () => {
    const res = {
      statusCode: null,
      body: null,
      status(code) {
        res.statusCode = code;
        return res;
      },
      json(payload) {
        res.body = payload;
        return res;
      },
    };

    return res;
  };

  it('answers the masked 500 envelope, never the audit detail', () => {
    // The worst case: driver text, SQL and a credential-bearing connection
    // string all hang off the thrown error.
    const failure = new Error(
      'relation "audit_logs" does not exist; password authentication failed',
    );
    failure.sql = 'INSERT INTO "audit_logs" ("userId") VALUES ($1)';
    failure.meta = { target: ['audit_logs_userId_key'] };
    failure.details = {
      connectionString: 'postgresql://topos:s3cret@127.0.0.1:5432/ofppt-issam',
    };

    const res = responseStub();
    errorHandler(
      failure,
      {
        method: 'PATCH',
        originalUrl: `/api/enrollments/${ENROLLMENT_ID}?token=leaked-token`,
        requestId: 'req-audit-1',
        user: { userId: TEACHER_ID },
      },
      res,
      () => {},
    );

    expect(res.statusCode).toBe(500);
    expect(res.body.code).toBe('INTERNAL_ERROR');
    expect(res.body.message).toBe('Internal Server Error');
    // Exactly the documented envelope — no `errors`, no stack, no extra field.
    expect(Object.keys(res.body).sort()).toEqual([
      'code',
      'message',
      'requestId',
      'status',
    ]);
    expect(res.body.requestId).toBe('req-audit-1');

    const serialized = JSON.stringify(res.body);
    for (const forbidden of [
      'audit_logs',
      'password authentication',
      'INSERT INTO',
      'postgresql://',
      's3cret',
      'ofppt-issam',
      'leaked-token',
      'does not exist',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('keeps the request context out of the log line it writes', () => {
    const res = responseStub();
    errorHandler(
      new Error('audit insert failed'),
      {
        method: 'PATCH',
        originalUrl: `/api/enrollments/${ENROLLMENT_ID}?token=leaked-token`,
        requestId: 'req-audit-2',
        user: { userId: TEACHER_ID },
      },
      res,
      () => {},
    );

    // The operator gets identifiers, never the query string, the body or the
    // credentials a request may carry.
    const [logged, context] = loggerMock.error.mock.calls.at(-1);
    expect(logged.message).toBe('audit insert failed');
    expect(context).toMatchObject({
      requestId: 'req-audit-2',
      method: 'PATCH',
      path: `/api/enrollments/${ENROLLMENT_ID}`,
      status: 500,
      code: 'INTERNAL_ERROR',
      userId: TEACHER_ID,
    });
    expect(JSON.stringify(context)).not.toContain('leaked-token');
  });
});
