import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * C2 — which channel carries the refresh token.
 *
 * The body is now the primary source and the cookie the fallback. That ordering
 * is what lets the frontend stop setting the cookie at all (Stage C, step 5)
 * without a flag day: a caller that still sends only the cookie keeps working,
 * and a caller that sends the body no longer depends on the cookie at all.
 */
const authService = vi.hoisted(() => ({
  refresh: vi.fn(),
  refreshAccessOnly: vi.fn(),
  logout: vi.fn(),
}));

vi.mock('../services/auth.service.js', () => ({ AuthService: authService }));

vi.mock('../../../core/config/prisma.js', () => {
  const noop = vi.fn().mockResolvedValue({});
  const model = new Proxy({}, { get: () => noop });
  return { default: new Proxy({}, { get: () => model }) };
});

vi.mock('../../../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { AuthController } from '../controllers/auth.controller.js';

const ROTATED = {
  accessToken: 'access-new',
  refreshToken: 'refresh-new',
  rememberMe: false,
  user: { id: 'user-1' },
};

function makeRes() {
  return {
    cookie: vi.fn(),
    clearCookie: vi.fn(),
    json: vi.fn(),
  };
}

const makeReq = ({ body = {}, cookies = {} } = {}) => ({
  body,
  cookies,
  // `refresh` reads a fingerprint header, so the stub needs the bag as well as
  // `get`; without it the handler throws before reaching the service.
  headers: {},
  ip: '127.0.0.1',
  get: () => 'vitest',
});

beforeEach(() => {
  vi.clearAllMocks();
  authService.refresh.mockResolvedValue(ROTATED);
  authService.refreshAccessOnly.mockResolvedValue(ROTATED);
});

describe('AuthController.refresh — the body is the primary channel', () => {
  it('reads the token from the body when no cookie is present', async () => {
    const req = makeReq({ body: { refreshToken: 'from-body' } });
    const next = vi.fn();

    await AuthController.refresh(req, makeRes(), next);

    expect(authService.refresh).toHaveBeenCalledWith(
      'from-body',
      expect.any(Object),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('still accepts a cookie-only caller', async () => {
    // The fallback exists so nothing breaks between this change and the removal
    // of the cookie writers.
    const req = makeReq({ cookies: { refreshToken: 'from-cookie' } });
    const next = vi.fn();

    await AuthController.refresh(req, makeRes(), next);

    expect(authService.refresh).toHaveBeenCalledWith(
      'from-cookie',
      expect.any(Object),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('prefers the body when both channels are present', async () => {
    const req = makeReq({
      body: { refreshToken: 'from-body' },
      cookies: { refreshToken: 'from-cookie' },
    });

    await AuthController.refresh(req, makeRes(), vi.fn());

    expect(authService.refresh).toHaveBeenCalledWith(
      'from-body',
      expect.any(Object),
    );
  });

  it('routes access_only to the access-only path with the body token', async () => {
    const req = makeReq({
      body: { refreshToken: 'from-body', mode: 'access_only' },
    });

    await AuthController.refresh(req, makeRes(), vi.fn());

    expect(authService.refreshAccessOnly).toHaveBeenCalledWith(
      'from-body',
      expect.any(Object),
    );
    expect(authService.refresh).not.toHaveBeenCalled();
  });

  it('rejects a request that carries neither channel', async () => {
    const next = vi.fn();

    await AuthController.refresh(makeReq(), makeRes(), next);

    expect(authService.refresh).not.toHaveBeenCalled();
    const [error] = next.mock.calls[0];
    expect(error.statusCode ?? error.status).toBe(401);
    expect(String(error.message)).toMatch(/No refresh token/i);
  });
});

describe('AuthController.logout — the body is the primary channel', () => {
  it('revokes the session named by the body', async () => {
    const req = makeReq({ body: { refreshToken: 'from-body' } });
    const res = makeRes();

    await AuthController.logout(req, res, vi.fn());

    expect(authService.logout).toHaveBeenCalledWith(
      'from-body',
      expect.any(Object),
    );
    expect(res.json).toHaveBeenCalled();
  });

  it('still accepts a cookie-only caller', async () => {
    await AuthController.logout(
      makeReq({ cookies: { refreshToken: 'from-cookie' } }),
      makeRes(),
      vi.fn(),
    );

    expect(authService.logout).toHaveBeenCalledWith(
      'from-cookie',
      expect.any(Object),
    );
  });

  it('answers success without revoking when neither channel is present', async () => {
    // Logout stays idempotent: there is nothing to revoke, and that is not an
    // error the caller can act on.
    const res = makeRes();
    const next = vi.fn();

    await AuthController.logout(makeReq(), res, next);

    expect(authService.logout).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'success' }),
    );
    expect(next).not.toHaveBeenCalled();
  });
});
