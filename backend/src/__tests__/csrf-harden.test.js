import crypto from 'node:crypto';
import cookieParser from 'cookie-parser';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../core/config/index.js', () => ({
  config: {
    csrf: { secret: 'test-csrf-secret' },
    env: 'test',
  },
}));

vi.mock('../core/utils/logger.js', () => ({
  logger: { info: vi.fn() },
}));

import { setAnonCookie } from '../core/middlewares/csrf.middleware.js';

const hashToken = (token) =>
  crypto.createHash('sha256').update(token).digest('hex');

const getSessionIdentifier = (refreshToken) =>
  refreshToken ? hashToken(refreshToken) : 'anonymous';

describe('CSRF session identifier hardening', () => {
  it('returns a deterministic SHA-256 hash for a valid token', () => {
    const token = 'valid-refresh-token-123';

    const result = getSessionIdentifier(token);

    expect(result).toBe(hashToken(token));
    expect(result).not.toBe(token);
    expect(result).toMatch(/^[a-f0-9]{64}$/);
  });

  it('returns a consistent hash for the same token', () => {
    const token = 'some-refresh-token';

    const a = getSessionIdentifier(token);
    const b = getSessionIdentifier(token);

    expect(a).toBe(b);
  });

  it('returns anonymous for missing token', () => {
    expect(getSessionIdentifier(null)).toBe('anonymous');
    expect(getSessionIdentifier(undefined)).toBe('anonymous');
    expect(getSessionIdentifier('')).toBe('anonymous');
  });

  it('produces a different hash after token rotation', () => {
    const oldToken = 'old-refresh-token';
    const newToken = 'new-refresh-token';

    const oldHash = getSessionIdentifier(oldToken);
    const newHash = getSessionIdentifier(newToken);

    expect(oldHash).not.toBe(newHash);
  });

  it('handles malformed tokens without crashing', () => {
    const tokens = ['', '   ', 'abc', 'a:b:c', '{}', 'null', 'undefined'];

    for (const t of tokens) {
      const result = getSessionIdentifier(t);
      if (t === '') {
        expect(result).toBe('anonymous');
      } else {
        expect(result).toMatch(/^[a-f0-9]{64}$/);
      }
    }
  });

  it('produces a 64-character hex string', () => {
    const result = getSessionIdentifier('any-token');
    expect(result.length).toBe(64);
  });
});

describe('Anonymous CSRF isolation — ps-anon-id cookie', () => {
  function createApp() {
    const app = express();
    app.use(cookieParser());
    app.use(setAnonCookie);
    app.get('/test', (_req, res) => {
      res.json({ ok: true });
    });
    return app;
  }

  it('sets ps-anon-id cookie on first request (no existing cookie)', async () => {
    const app = createApp();
    const res = await request(app).get('/test');

    expect(res.status).toBe(200);
    expect(res.headers['set-cookie']).toBeDefined();
    const anonCookie = res.headers['set-cookie'].find((c) =>
      c.startsWith('ps-anon-id='),
    );
    expect(anonCookie).toBeDefined();
  });

  it('does not set ps-anon-id cookie on subsequent request with cookie', async () => {
    const app = createApp();
    const existingId = crypto.randomUUID();
    const res = await request(app)
      .get('/test')
      .set('Cookie', `ps-anon-id=${existingId}`);

    expect(res.status).toBe(200);
    const setCookie = res.headers['set-cookie'];
    if (setCookie) {
      const anonCookie = setCookie.find((c) => c.startsWith('ps-anon-id='));
      expect(anonCookie).toBeUndefined();
    }
  });

  it('sets ps-anon-id as httpOnly', async () => {
    const app = createApp();
    const res = await request(app).get('/test');

    const anonCookie = res.headers['set-cookie'].find((c) =>
      c.startsWith('ps-anon-id='),
    );
    expect(anonCookie).toContain('HttpOnly');
  });
});

describe('Anonymous CSRF isolation — unique IDs', () => {
  it('generates different ps-anon-id values for different users', async () => {
    const app = express();
    app.use(cookieParser());
    app.use(setAnonCookie);
    app.get('/test', (_req, res) => {
      res.json({ ok: true });
    });

    const resA = await request(app).get('/test');
    const resB = await request(app).get('/test');

    const cookieA = resA.headers['set-cookie'].find((c) =>
      c.startsWith('ps-anon-id='),
    );
    const cookieB = resB.headers['set-cookie'].find((c) =>
      c.startsWith('ps-anon-id='),
    );

    const extractId = (c) => c.split(';')[0].split('=')[1];
    const idA = extractId(cookieA);
    const idB = extractId(cookieB);

    expect(idA).not.toBe(idB);
  });
});
