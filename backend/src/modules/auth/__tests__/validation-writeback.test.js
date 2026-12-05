import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../core/config/index.js', () => ({
  config: {
    csrf: { secret: 'test-csrf-secret' },
    env: 'test',
    paseto: {
      privateKey: 'k.test.private.seti',
      publicKey: 'k.test.public.seti',
    },
    token: { issuer: 'test-issuer', audience: 'test-audience' },
    email: { host: 'smtp.test', port: 587, auth: null },
  },
}));
vi.mock('../../../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { z } from 'zod';
import { BadRequestError } from '../../../core/errors/errors.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { loginSchema, refreshTokenSchema } from '../schemas/auth.schemas.js';
import { addToBlacklistSchema } from '../schemas/superadmin.schemas.js';
import {
  updateEmailPreferencesSchema,
  updateProfileSchema,
} from '../schemas/user.schemas.js';

const errorHandler = (err, _req, res, _next) => {
  const status = err.statusCode || (err instanceof BadRequestError ? 400 : 500);
  res.status(status).json({ status: 'error', message: err.message });
};

const buildApp = (schema, capture, { withParamsRoute } = {}) => {
  const app = express();
  app.use(express.json());
  if (withParamsRoute) {
    app.patch(
      '/things/:id',
      validate(schema),
      (req, res) => {
        capture.push({ body: req.body, params: req.params, query: req.query });
        res.json({ status: 'success' });
      },
      errorHandler,
    );
  } else {
    app.post(
      '/probe',
      validate(schema),
      (req, res) => {
        capture.push({ body: req.body, params: req.params, query: req.query });
        res.json({ status: 'success' });
      },
      errorHandler,
    );
  }
  return app;
};

describe('validate middleware writes parsed result back to req', () => {
  const probeSchema = z.object({
    body: z.object({
      email: z.string().email(),
      name: z.string().max(10).optional(),
    }),
  });

  it('strips unknown keys from the body the controller receives', async () => {
    const capture = [];
    const app = buildApp(probeSchema, capture);
    const res = await request(app)
      .post('/probe')
      .send({
        email: 'a@b.com',
        name: 'ok',
        roleId: { set: null },
        extra: 'x',
      });
    expect(res.status).toBe(200);
    expect(capture[0].body).toEqual({ email: 'a@b.com', name: 'ok' });
    expect(capture[0].body.roleId).toBeUndefined();
    expect(capture[0].body.extra).toBeUndefined();
  });

  it('rejects object/operator-shaped values instead of passing them through', async () => {
    const capture = [];
    const app = buildApp(probeSchema, capture);
    const res = await request(app)
      .post('/probe')
      .send({ email: { not: null }, name: 'x' });
    expect(res.status).toBe(400);
    expect(capture).toHaveLength(0);
  });

  it('exposes schema transforms/defaults to the controller', async () => {
    const schema = z.object({
      body: z.object({
        page: z.coerce.number().int().default(1),
      }),
    });
    const capture = [];
    const app = buildApp(schema, capture);
    const res = await request(app).post('/probe').send({ page: '3' });
    expect(res.status).toBe(200);
    expect(capture[0].body.page).toBe(3);
    expect(typeof capture[0].body.page).toBe('number');
  });

  it('writes parsed params back without clobbering unvalidated req.query', async () => {
    const schema = z.object({
      params: z.object({ id: z.string().min(1) }),
    });
    const capture = [];
    const app = buildApp(schema, capture, { withParamsRoute: true });
    const res = await request(app)
      .patch('/things/abc?search=injected')
      .send({});
    expect(res.status).toBe(200);
    expect(capture[0].params).toEqual({ id: 'abc' });
    expect(capture[0].query.search).toBe('injected');
  });

  it('returns 400 with the same error shape for schema violations', async () => {
    const capture = [];
    const app = buildApp(probeSchema, capture);
    const res = await request(app).post('/probe').send({ email: 'nope' });
    expect(res.status).toBe(400);
    expect(res.body.status).toBe('error');
    expect(typeof res.body.message).toBe('string');
    expect(capture).toHaveLength(0);
  });
});

describe('aligned schema contracts (existing client payloads must pass)', () => {
  it('loginSchema accepts fingerprint and rememberMe sent by the frontend', async () => {
    const capture = [];
    const app = buildApp(loginSchema, capture);
    const res = await request(app).post('/probe').send({
      email: 'a@b.com',
      password: 'whatever',
      rememberMe: true,
      fingerprint: 'fp-123',
    });
    expect(res.status).toBe(200);
    expect(capture[0].body.rememberMe).toBe(true);
    expect(capture[0].body.fingerprint).toBe('fp-123');
  });

  it('refreshTokenSchema accepts the mode field the controller reads', async () => {
    const capture = [];
    const app = buildApp(refreshTokenSchema, capture);
    const res = await request(app)
      .post('/probe')
      .send({ refreshToken: 'r', mode: 'access_only' });
    expect(res.status).toBe(200);
    expect(capture[0].body.mode).toBe('access_only');
  });

  it('updateProfileSchema accepts the full ProfileForm payload', async () => {
    const capture = [];
    const app = buildApp(updateProfileSchema, capture);
    const res = await request(app).post('/probe').send({
      name: 'New Name',
      bio: 'hello',
      location: 'Berlin',
      website: 'https://example.com',
    });
    expect(res.status).toBe(200);
    expect(capture[0].body).toEqual({
      name: 'New Name',
      bio: 'hello',
      location: 'Berlin',
      website: 'https://example.com',
    });
  });

  it('updateProfileSchema rejects object-shaped bio (operator injection)', async () => {
    const capture = [];
    const app = buildApp(updateProfileSchema, capture);
    const res = await request(app)
      .post('/probe')
      .send({ bio: { not: null }, name: 'x' });
    expect(res.status).toBe(400);
  });

  it('updateProfileSchema accepts long bio/location (DB TEXT columns are unbounded)', async () => {
    // Profiles.bio/location are TEXT with no product-defined limit; the schema
    // must not impose invented caps that reject legitimate stored-style data.
    const capture = [];
    const app = buildApp(updateProfileSchema, capture);
    const res = await request(app)
      .post('/probe')
      .send({ bio: 'b'.repeat(5000), location: 'L'.repeat(500) });
    expect(res.status).toBe(200);
    expect(capture[0].body.bio).toHaveLength(5000);
    expect(capture[0].body.location).toHaveLength(500);
  });

  it('updateProfileSchema accepts null bio/location/website (clearing fields)', async () => {
    const capture = [];
    const app = buildApp(updateProfileSchema, capture);
    const res = await request(app)
      .post('/probe')
      .send({ bio: null, location: null, website: null });
    expect(res.status).toBe(200);
    expect(capture[0].body).toEqual({
      bio: null,
      location: null,
      website: null,
    });
  });

  it('updateProfileSchema rejects non-URL website values', async () => {
    const capture = [];
    const app = buildApp(updateProfileSchema, capture);
    const res = await request(app)
      .post('/probe')
      .send({ website: 'not-a-url' });
    expect(res.status).toBe(400);
    expect(capture).toHaveLength(0);
  });
  it('updateEmailPreferencesSchema accepts the real preference keys', async () => {
    const capture = [];
    const app = buildApp(updateEmailPreferencesSchema, capture);
    const res = await request(app)
      .post('/probe')
      .send({
        emailPreferences: { new_login: true, mfa_changes: false },
      });
    expect(res.status).toBe(200);
    expect(capture[0].body.emailPreferences.new_login).toBe(true);
  });

  it('legacy flat preference shape is an inert no-op (no consumer sends it)', async () => {
    // No supported consumer sends the legacy flat shape ({marketingEmails}).
    // With the wrapped schema + .default({}) it parses to an empty prefs
    // update, which (with the service merge) preserves stored values —
    // strictly safer than the pre-fix behavior where it wiped all prefs.
    const capture = [];
    const app = buildApp(updateEmailPreferencesSchema, capture);
    const res = await request(app)
      .post('/probe')
      .send({ marketingEmails: true, securityEmails: true });
    expect(res.status).toBe(200);
    expect(capture[0].body.emailPreferences).toEqual({});
  });

  it('updateEmailPreferencesSchema defaults to empty object when emailPreferences omitted', async () => {
    const capture = [];
    const app = buildApp(updateEmailPreferencesSchema, capture);
    const res = await request(app).post('/probe').send({});
    expect(res.status).toBe(200);
    expect(capture[0].body.emailPreferences).toEqual({});
  });

  it('addToBlacklistSchema accepts the optional expiresAt the controller forwards', async () => {
    const capture = [];
    const app = buildApp(addToBlacklistSchema, capture);
    const res = await request(app).post('/probe').send({
      type: 'IP',
      value: '1.2.3.4',
      expiresAt: '2026-12-31T00:00:00.000Z',
    });
    expect(res.status).toBe(200);
    expect(capture[0].body.expiresAt).toBe('2026-12-31T00:00:00.000Z');
  });
});

describe('UserService.updateProfile persists whitelisted fields', () => {
  it('writes bio/location/website/avatarUrl through prisma.profile.upsert', async () => {
    // `upsert`, not `update`: an account created before the provisioning
    // contract has no Profile row, and a plain `update` answers P2025 — a 500 on
    // saving a bio for an account that can otherwise sign in.
    const upsertMock = vi.fn().mockResolvedValue({ id: 'p1', bio: 'hello' });
    vi.doMock('../../../core/config/prisma.js', () => ({
      default: { profile: { upsert: upsertMock } },
    }));
    const { UserService } = await import('../services/user.service.js');
    const AuditService = await import('../../../core/utils/audit.service.js');
    const ActivityLogService = await import(
      '../../../core/utils/activity.service.js'
    );
    vi.spyOn(AuditService.AuditService, 'log').mockResolvedValue(undefined);
    vi.spyOn(ActivityLogService.ActivityLogService, 'log').mockResolvedValue(
      undefined,
    );

    await UserService.updateProfile('u1', {
      bio: 'hello',
      location: 'Berlin',
      website: 'https://example.com',
      avatarUrl: null,
      name: 'should-not-touch-user-table',
    });
    expect(upsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'u1' },
        update: expect.objectContaining({
          bio: 'hello',
          location: 'Berlin',
          website: 'https://example.com',
        }),
        // The create branch carries the same values plus the key, so a missing
        // row is created complete rather than empty.
        create: expect.objectContaining({
          userId: 'u1',
          bio: 'hello',
          location: 'Berlin',
          website: 'https://example.com',
        }),
      }),
    );
    vi.doUnmock('../../../core/config/prisma.js');
    vi.resetModules();
  });

  it('updateEmailPreferences preserves stored keys omitted from a subset update', async () => {
    // GET /email-preferences merges stored prefs with DEFAULTS, and email
    // gating treats absent keys as enabled — so a replace-on-subset-write
    // would silently re-enable notifications the user turned off.
    const updateMock = vi.fn().mockResolvedValue({});
    vi.doMock('../../../core/config/prisma.js', () => ({
      default: {
        user: {
          findUnique: vi.fn().mockResolvedValue({
            emailPreferences: { new_login: false, mfa_changes: true },
          }),
          update: updateMock,
        },
      },
    }));
    const { UserService } = await import('../services/user.service.js');
    const ActivityLogService = await import(
      '../../../core/utils/activity.service.js'
    );
    vi.spyOn(ActivityLogService.ActivityLogService, 'log').mockResolvedValue(
      undefined,
    );

    await UserService.updateEmailPreferences('u1', { account_status: false });

    const persisted = updateMock.mock.calls[0][0].data.emailPreferences;
    expect(persisted.account_status).toBe(false); // the requested change
    expect(persisted.new_login).toBe(false); // previously stored, must survive
    expect(persisted.mfa_changes).toBe(true); // previously stored, must survive
    vi.doUnmock('../../../core/config/prisma.js');
    vi.resetModules();
  });
});
