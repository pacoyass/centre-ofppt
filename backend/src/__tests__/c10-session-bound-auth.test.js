import { randomUUID } from 'node:crypto';
import 'dotenv/config';
import express from 'express';
import { V4 } from 'paseto';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * C-10: an authenticated request is accepted only when the presented token is a
 * valid access token AND its session exists, is not revoked and has not
 * expired. These are integration tests against the real PostgreSQL database:
 * no Prisma mocks, real middleware, real HTTP responses.
 *
 * Every fixture is unique and removed in afterAll; existing rows are untouched.
 */

const dbUrl = process.env.DATABASE_URL;

async function canConnect() {
  if (!dbUrl) return false;
  const client = new Client({ connectionString: dbUrl });
  try {
    await client.connect();
    await client.query('select 1');
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}

const dbUp = await canConnect();

describe.skipIf(!dbUp)(
  'C-10 session-bound authentication (real PostgreSQL)',
  () => {
    const suffix = randomUUID().slice(0, 8);
    const userIds = [];

    let prisma;
    let app;
    let authenticate;
    let authorize;
    let errorHandler;
    let generateAccessToken;
    let issuer;
    let audience;
    let privateKey;

    const liveSession = () => new Date(Date.now() + 60 * 60 * 1000);

    async function createUser(tag) {
      const user = await prisma.user.create({
        data: {
          email: `c10-${tag}-${suffix}@test.invalid`,
          name: `C10 ${tag}`,
          password: 'not-a-real-hash',
          isActive: true,
          emailVerified: new Date(),
        },
      });
      userIds.push(user.id);
      return user;
    }

    async function createSession(userId, expiresAt) {
      const id = randomUUID();
      await prisma.refreshToken.create({
        data: {
          id,
          tokenHash: `c10-${id}`,
          userId,
          expiresAt,
        },
      });
      return id;
    }

    function tokenFor(userId, sessionId) {
      return generateAccessToken(
        sessionId ? { userId, sessionId } : { userId },
      );
    }

    async function expiredAccessToken(userId, sessionId) {
      const { sign } = V4;
      return sign(
        {
          userId,
          sessionId,
          iss: issuer,
          aud: audience,
          exp: new Date(Date.now() - 60_000).toISOString(),
          iat: new Date(Date.now() - 120_000).toISOString(),
          nonce: randomUUID(),
        },
        privateKey,
      );
    }

    beforeAll(async () => {
      prisma = (await import('../core/config/prisma.js')).default;
      authenticate = (await import('../core/middlewares/auth.middleware.js'))
        .authenticate;
      authorize = (await import('../core/middlewares/auth.middleware.js'))
        .authorize;
      errorHandler = (await import('../core/middlewares/error.middleware.js'))
        .errorHandler;
      const authUtils = await import('../core/utils/auth.js');
      generateAccessToken = authUtils.generateAccessToken;
      const { config } = await import('../core/config/index.js');
      issuer = config.token.issuer;
      audience = config.token.audience;
      privateKey = config.paseto.privateKey;

      app = express();
      app.use(express.json());
      app.get('/protected', authenticate, (req, res) => {
        res.json({ ok: true, userId: req.user.userId });
      });
      app.get('/admin-only', authenticate, authorize('ADMIN'), (_req, res) => {
        res.json({ ok: true });
      });
      app.use(errorHandler);
    });

    afterAll(async () => {
      if (!dbUp) return;
      await prisma.refreshToken.deleteMany({
        where: { userId: { in: userIds } },
      });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    });

    async function setupUserWithSession(tag, expiresAt = liveSession()) {
      const user = await createUser(tag);
      const sessionId = await createSession(user.id, expiresAt);
      const token = await tokenFor(user.id, sessionId);
      return { user, sessionId, token };
    }

    it('rejects a request with no credentials as AUTH_MISSING', async () => {
      const res = await request(app).get('/protected');

      expect(res.status).toBe(401);
      expect(res.body.code).toBe('AUTH_MISSING');
    });

    it('rejects a malformed token as AUTH_INVALID', async () => {
      const res = await request(app)
        .get('/protected')
        .set('Authorization', 'Bearer not-a-paseto-token');

      expect(res.status).toBe(401);
      expect(res.body.code).toBe('AUTH_INVALID');
    });

    it('rejects an expired access token as AUTH_INVALID', async () => {
      const { user, sessionId } = await setupUserWithSession('expired-token');
      const token = await expiredAccessToken(user.id, sessionId);

      const res = await request(app)
        .get('/protected')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(401);
      expect(res.body.code).toBe('AUTH_INVALID');
    });

    it('rejects a valid token that carries no sessionId as AUTH_NO_SESSION', async () => {
      const user = await createUser('no-session');
      const token = await tokenFor(user.id);

      const res = await request(app)
        .get('/protected')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(401);
      expect(res.body.code).toBe('AUTH_NO_SESSION');
    });

    it('accepts a valid access token whose session is active', async () => {
      const { user, token } = await setupUserWithSession('active');

      const res = await request(app)
        .get('/protected')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.body.userId).toBe(user.id);
    });

    it('rejects a revoked session as SESSION_REVOKED', async () => {
      const { user, sessionId, token } = await setupUserWithSession('revoked');

      // Logout and device revocation delete the row (optionally blacklisting it);
      // from the request's point of view the session is gone.
      await prisma.refreshToken.delete({ where: { id: sessionId } });

      const res = await request(app)
        .get('/protected')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(401);
      expect(res.body.code).toBe('SESSION_REVOKED');
      expect(user.id).toBeDefined();
    });

    it('rejects a revoked session even though the access token is still valid', async () => {
      const { sessionId, token } = await setupUserWithSession('revoked-valid');

      await prisma.refreshToken.delete({ where: { id: sessionId } });

      const res = await request(app)
        .get('/protected')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(401);
      expect(res.body.code).toBe('SESSION_REVOKED');
    });

    it('rejects an expired but still-present session as SESSION_EXPIRED', async () => {
      const { token } = await setupUserWithSession(
        'expired-session',
        new Date(Date.now() - 60_000),
      );

      const res = await request(app)
        .get('/protected')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(401);
      expect(res.body.code).toBe('SESSION_EXPIRED');
    });

    it('enforces the expiry boundary (expiresAt === now is expired)', async () => {
      const user = await createUser('boundary');
      const now = new Date();
      const sessionId = await createSession(user.id, now);
      const token = await tokenFor(user.id, sessionId);

      const res = await request(app)
        .get('/protected')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(401);
      expect(res.body.code).toBe('SESSION_EXPIRED');
    });

    it('never accepts an expired session even after cleanup deletes its row', async () => {
      const { user, token } = await setupUserWithSession(
        'cleanup',
        new Date(Date.now() - 60_000),
      );

      // Simulate the periodic cleanup job exactly as token-cleanup.js does, but
      // scoped to this fixture user so no other row is ever touched.
      await prisma.refreshToken.deleteMany({
        where: { userId: user.id, expiresAt: { lt: new Date() } },
      });

      const res = await request(app)
        .get('/protected')
        .set('Authorization', `Bearer ${token}`);

      // The session row is gone, so the cause is no longer recoverable from the
      // data model; the request is still rejected (documented limitation: a
      // deleted row reports SESSION_REVOKED, never success).
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('SESSION_REVOKED');
    });

    it('returns 403 (not 401) for an authorization failure after successful authentication', async () => {
      const { token } = await setupUserWithSession('forbidden');

      const res = await request(app)
        .get('/admin-only')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(403);
      // `api_contracts.md` §1.4 (code table) and `error-contract-p1.test.js`
      // both pin the role-versus-permission split: `authorize()` answers
      // ROLE_NOT_ALLOWED, `requirePermission()` answers PERMISSION_DENIED.
      expect(res.body.code).toBe('ROLE_NOT_ALLOWED');
    });
  },
);
