import crypto from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { config } from '../core/config/index.js';
import {
  DEVELOPMENT_RATE_LIMIT_KEY_SECRET,
  resolveRateLimitKeySecret,
} from '../core/config/rate-limit-key-secret.js';
import { clientIdentity } from '../core/middlewares/client-identity.middleware.js';
import {
  forgotPasswordLimiter,
  resetPasswordLimiter,
} from '../core/middlewares/rate-limit.middleware.js';
import {
  CLIENT_IP_HEADER,
  CLIENT_SIG_HEADER,
  CLIENT_TS_HEADER,
  signClientIdentity,
} from '../core/utils/client-identity.js';
import {
  deriveForgotPasswordRateLimitKey,
  derivePasswordResetTokenRateLimitKey,
} from '../core/utils/rate-limit-key.js';

/**
 * The two password-reset endpoints used to share one limiter, one 3-per-hour
 * counter and one store namespace, keyed on an address every caller shares. These
 * tests pin the replacement: two independent limiters, each partitioned by the
 * resource it protects.
 *
 *   POST /forgot-password -> `reset-account:HMAC-SHA-256(secret, normalised email)`
 *   POST /reset-password  -> `reset-token:HMAC-SHA-256(secret, reset token)`
 * with an `ip:<sha256>` fallback when the partition cannot be read from the body.
 *
 * Three things are deliberately NOT claimed here:
 *
 * 1. Redis. These tests use the limiter's default in-memory store. A shared Redis
 *    store is what makes two API instances agree on a bucket; nothing below
 *    proves cross-instance behaviour. Determinism of the derivation (same value,
 *    same secret, same key) is what makes agreement possible.
 * 2. Deployment topology. The forwarding-header assertions hold under the
 *    documented default `TRUST_PROXY=false`, where `req.ip` is the socket
 *    address. They are source-level statements about this configuration.
 * 3. The database digest. `password_reset_tokens.token` stays an unkeyed SHA-256
 *    of the raw token; only the Redis bucket is keyed. One test below pins that
 *    the two digests are different, because conflating them is the whole risk.
 */

const WINDOW_LIMIT = 3;
const HOUR_SECONDS = 60 * 60 * 1000;

const SECRET_A = 'kA9!f3Qz7Lm2Xr8Tv4Bn6Hs1Wp5Yd0Jc'; // 32 chars
const SECRET_B = 'zB8!g2Py6Kn1Wq7Su3Cm5Gr0Vo4Xe9Id'; // 32 chars, different

/** Deliberately not hex, and not a token the service would ever issue. */
const TOKEN = 'reset-raw-token-4f2a9c-not-hex';
const ACCOUNT = 'reset-account-subject@example.com';

/**
 * Mounts both production limiters on the paths they are mounted on, and echoes
 * the key the limiter actually computed (`req.rateLimit.key`, set by
 * express-rate-limit) so the partition can be asserted instead of inferred. The
 * echo exists only in this test app — production never returns a limiter key.
 */
function appWithBothLimiters() {
  const app = express();
  app.use(express.json());

  const echoKey = (req, res) => {
    res.status(200).json({ ok: true, key: req.rateLimit?.key ?? null });
  };

  app.post('/forgot-password', forgotPasswordLimiter, echoKey);
  app.post('/reset-password', resetPasswordLimiter, echoKey);
  return app;
}

/**
 * The same two limiters, behind the real identity verifier.
 *
 * Used by the shape-gate tests: they deliberately fall back to the address
 * bucket, and that bucket is shared by every request from one address in the
 * same file. Signing a distinct address per test is what keeps them from
 * spending the allowance the fallback tests below rely on.
 */
function appWithClientIdentity() {
  const app = express();
  app.use(express.json());
  app.use(clientIdentity);
  app.post('/reset-password', resetPasswordLimiter, (req, res) =>
    res.status(200).json({ ok: true, key: req.rateLimit?.key ?? null }),
  );
  return app;
}

/** Headers the Next.js sender produces, for one address. */
function signedHeaders(ip) {
  const signed = signClientIdentity(ip, config.internalActionSecret);
  return {
    [CLIENT_IP_HEADER]: signed.ip,
    [CLIENT_TS_HEADER]: String(signed.issuedAt),
    [CLIENT_SIG_HEADER]: signed.signature,
  };
}

const RUN = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const account = (n) => `pwd-reset-${n}-${RUN}@example.com`;
/**
 * A token shaped like a real one: `generateRandomToken(32)` is
 * `randomBytes(32).toString('hex')`, i.e. exactly 64 lowercase hex characters.
 * The route now refuses to mint a token bucket for anything else, so a fixture
 * that only looked the right length would exercise the address fallback instead
 * of the partition under test.
 */
const token = (n) =>
  crypto.createHash('sha256').update(`reset-${n}-${RUN}`).digest('hex');

function attempt(app, path, body, headers = {}) {
  const req = request(app).post(path);
  for (const [name, value] of Object.entries(headers)) req.set(name, value);
  return req.send(body);
}

const RETRY_AFTER_IN_WINDOW = (res) => {
  const seconds = Number.parseInt(res.headers['retry-after'], 10);
  return seconds > HOUR_SECONDS / 1000 - 60 && seconds <= HOUR_SECONDS / 1000;
};

describe('password-reset rate-limit key derivation', () => {
  it('derives the same key for the same reset token', () => {
    expect(derivePasswordResetTokenRateLimitKey(TOKEN, SECRET_A)).toBe(
      derivePasswordResetTokenRateLimitKey(TOKEN, SECRET_A),
    );
  });

  it('is exactly HMAC-SHA-256 of the token under the configured secret', () => {
    const digest = crypto
      .createHmac('sha256', config.rateLimit.keySecret)
      .update(TOKEN)
      .digest('hex');

    // The default argument must be the configured secret, not a second copy of
    // the derivation rules.
    expect(derivePasswordResetTokenRateLimitKey(TOKEN)).toBe(
      `reset-token:${digest}`,
    );
  });

  it('derives different keys for different reset tokens', () => {
    expect(derivePasswordResetTokenRateLimitKey('reset-a', SECRET_A)).not.toBe(
      derivePasswordResetTokenRateLimitKey('reset-b', SECRET_A),
    );
  });

  it('derives different keys for the same token under different secrets', () => {
    expect(derivePasswordResetTokenRateLimitKey(TOKEN, SECRET_A)).not.toBe(
      derivePasswordResetTokenRateLimitKey(TOKEN, SECRET_B),
    );
  });

  it('is not the unkeyed SHA-256 digest the database stores', () => {
    // `password_reset_tokens.token` holds sha256(raw token); the bucket must not
    // be that value, or a Redis reader could match a live bucket to a row.
    const storedDigest = crypto
      .createHash('sha256')
      .update(TOKEN)
      .digest('hex');
    const bucket = derivePasswordResetTokenRateLimitKey(TOKEN, SECRET_A);

    expect(bucket).not.toBe(storedDigest);
    expect(bucket).not.toContain(storedDigest);
  });

  it('never contains the raw reset token, and only hex after the scope', () => {
    const bucket = derivePasswordResetTokenRateLimitKey(TOKEN, SECRET_A);

    expect(bucket.startsWith('reset-token:')).toBe(true);
    expect(bucket).not.toContain(TOKEN);
    expect(bucket.slice('reset-token:'.length)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('never contains the raw account address, and only hex after the scope', () => {
    const bucket = deriveForgotPasswordRateLimitKey(ACCOUNT, SECRET_A);

    expect(bucket.startsWith('reset-account:')).toBe(true);
    expect(bucket).not.toContain(ACCOUNT);
    expect(bucket).not.toContain('example.com');
    expect(bucket.slice('reset-account:'.length)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('separates the two scopes for the same input value', () => {
    // Same string, two limiters: the scope, not luck, keeps the buckets apart.
    expect(deriveForgotPasswordRateLimitKey(TOKEN, SECRET_A)).not.toBe(
      derivePasswordResetTokenRateLimitKey(TOKEN, SECRET_A),
    );
  });

  it('uses the same resolver and configuration as the invitation bucket', () => {
    // The one secret, from the one resolver: `config.rateLimit.keySecret` is
    // exactly what `resolveRateLimitKeySecret` returns for this environment.
    expect(config.rateLimit.keySecret).toBe(
      resolveRateLimitKeySecret(process.env.RATE_LIMIT_KEY_SECRET, config.env),
    );
    expect(resolveRateLimitKeySecret(undefined, 'test')).toBe(
      DEVELOPMENT_RATE_LIMIT_KEY_SECRET,
    );
  });

  it('refuses to derive a key without a secret, without echoing the value', () => {
    for (const derive of [
      derivePasswordResetTokenRateLimitKey,
      deriveForgotPasswordRateLimitKey,
    ]) {
      expect(() => derive(TOKEN, '')).toThrow(
        'Rate-limit key secret is not configured.',
      );
      try {
        derive(TOKEN, '');
      } catch (error) {
        expect(error.message).not.toContain(TOKEN);
      }
    }
  });
});

describe('password-reset limiters — independent partitions and quotas', () => {
  it('does not let one endpoint consume the other endpoint quota', async () => {
    const app = appWithBothLimiters();
    const address = account('exhaust-forgot');

    for (let i = 0; i < WINDOW_LIMIT; i += 1) {
      expect(
        (await attempt(app, '/forgot-password', { email: address })).status,
      ).toBe(200);
    }

    const blocked = await attempt(app, '/forgot-password', { email: address });
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');
    expect(RETRY_AFTER_IN_WINDOW(blocked)).toBe(true);

    // The previous single-limiter arrangement made this request 429 as well.
    const other = await attempt(app, '/reset-password', {
      token: token('after-forgot-cap'),
    });
    expect(other.status).toBe(200);
    expect(other.body.key).toMatch(/^reset-token:/);
  });

  it('does not let the reset endpoint consume the forgot endpoint quota', async () => {
    const app = appWithBothLimiters();
    const resetToken = token('exhaust-reset');

    for (let i = 0; i < WINDOW_LIMIT; i += 1) {
      expect(
        (await attempt(app, '/reset-password', { token: resetToken })).status,
      ).toBe(200);
    }
    expect(
      (await attempt(app, '/reset-password', { token: resetToken })).status,
    ).toBe(429);

    const other = await attempt(app, '/forgot-password', {
      email: account('after-reset-cap'),
    });
    expect(other.status).toBe(200);
    expect(other.body.key).toMatch(/^reset-account:/);
  });

  it('gives each account its own forgot-password allowance', async () => {
    const app = appWithBothLimiters();
    const first = account('per-account-a');
    const second = account('per-account-b');

    const keys = [];
    for (let i = 0; i < WINDOW_LIMIT; i += 1) {
      const res = await attempt(app, '/forgot-password', { email: first });
      expect(res.status).toBe(200);
      keys.push(res.body.key);
    }
    expect(new Set(keys).size).toBe(1); // one account, one bucket
    expect(
      (await attempt(app, '/forgot-password', { email: first })).status,
    ).toBe(429);

    // An address-keyed bucket would have denied this account too.
    const neighbour = await attempt(app, '/forgot-password', { email: second });
    expect(neighbour.status).toBe(200);
    expect(neighbour.body.key).not.toBe(keys[0]);
  });

  it('treats case and surrounding whitespace as the same account', async () => {
    const app = appWithBothLimiters();
    const canonical = account('normalised');

    const first = await attempt(app, '/forgot-password', {
      email: canonical,
    });
    const second = await attempt(app, '/forgot-password', {
      email: `  ${canonical.toUpperCase()}  `,
    });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.key).toBe(first.body.key);

    // Padding cannot buy a fresh bucket: the third request exhausts the account.
    expect(
      (await attempt(app, '/forgot-password', { email: canonical })).status,
    ).toBe(200);
    expect(
      (await attempt(app, '/forgot-password', { email: canonical })).status,
    ).toBe(429);
  });

  it('gives each reset token its own allowance', async () => {
    const app = appWithBothLimiters();
    const first = token('per-token-a');
    const second = token('per-token-b');

    for (let i = 0; i < WINDOW_LIMIT; i += 1) {
      expect(
        (await attempt(app, '/reset-password', { token: first })).status,
      ).toBe(200);
    }
    expect(
      (await attempt(app, '/reset-password', { token: first })).status,
    ).toBe(429);

    const neighbour = await attempt(app, '/reset-password', { token: second });
    expect(neighbour.status).toBe(200);
  });

  it('treats a padded reset token as the same token', async () => {
    const app = appWithBothLimiters();
    const raw = token('normalised');

    for (let i = 0; i < WINDOW_LIMIT; i += 1) {
      expect(
        (await attempt(app, '/reset-password', { token: `  ${raw}  ` })).status,
      ).toBe(200);
    }

    // Normalisation happens in the limiter before derivation; the HMAC must not
    // have moved it, and the raw token must not appear in the key at any step.
    const blocked = await attempt(app, '/reset-password', { token: raw });
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');
    expect(RETRY_AFTER_IN_WINDOW(blocked)).toBe(true);
  });
});

describe('password-reset limiters — address fallback', () => {
  it('refuses a token bucket to a string the service could not have issued', async () => {
    // B3: a token-scoped partition cannot tell a real token from an invented
    // one, so without a shape gate any string mints a bucket and a caller can
    // mint as many as it likes. An invented value now collapses into the
    // caller's address bucket, which has the same 3/hour ceiling.
    const app = appWithClientIdentity();
    const headers = signedHeaders('198.51.100.41');

    const invented = [
      `reset-a-${'a'.repeat(56)}`,
      `reset-b-${'b'.repeat(56)}`,
      'f'.repeat(63),
      'f'.repeat(65),
      'F'.repeat(64),
    ];

    for (const candidate of invented) {
      expect(candidate, 'fixture must not be a valid shape').not.toMatch(
        /^[0-9a-f]{64}$/,
      );
    }

    // Four distinct invented values, one bucket between them: the fourth is
    // refused, which could not happen if each had been given its own.
    const statuses = [];
    for (const candidate of invented.slice(0, 4)) {
      statuses.push(
        (await attempt(app, '/reset-password', { token: candidate }, headers))
          .status,
      );
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it('still gives a real-shaped token its own bucket', async () => {
    const app = appWithClientIdentity();
    const headers = signedHeaders('198.51.100.42');
    const real = token('b3-real');

    for (let n = 0; n < 3; n += 1) {
      await attempt(app, '/reset-password', { token: real }, headers);
    }
    // The real token's own ceiling is exhausted...
    expect(
      (await attempt(app, '/reset-password', { token: real }, headers)).status,
    ).toBe(429);

    // ...while a different real-shaped token is untouched by it.
    expect(
      (
        await attempt(
          app,
          '/reset-password',
          { token: token('b3-other') },
          headers,
        )
      ).status,
    ).toBe(200);
  });

  it('bounds requests that carry no usable reset token', async () => {
    const app = appWithBothLimiters();

    const bodies = [
      {},
      { token: '' },
      { token: '   ' },
      { token: { nested: true } },
      { token: ['not', 'a', 'string'] },
      { token: 42 },
    ];

    // Every unusable body shares the caller's address bucket, so a caller cannot
    // dodge the cap by sending a body the token partition cannot read.
    const keys = new Set();
    for (let i = 0; i < WINDOW_LIMIT; i += 1) {
      const res = await attempt(app, '/reset-password', bodies[i]);
      expect(res.status).toBe(200);
      expect(res.body.key).toMatch(/^ip:/);
      keys.add(res.body.key);
    }
    expect(keys.size).toBe(1);

    // The remaining shapes are different bodies, and still cannot mint a bucket.
    for (const body of bodies.slice(WINDOW_LIMIT)) {
      const blocked = await attempt(app, '/reset-password', body);
      expect(blocked.status).toBe(429);
      expect(blocked.body.code).toBe('RATE_LIMITED');
    }

    // The address bucket and the token bucket are separate partitions, so an
    // exhausted fallback does not lock out a caller holding a real token.
    const withToken = await attempt(app, '/reset-password', {
      token: token('after-fallback-cap'),
    });
    expect(withToken.status).toBe(200);
    expect(withToken.body.key).toMatch(/^reset-token:/);
  });

  it('bounds requests that carry no usable account identifier', async () => {
    const app = appWithBothLimiters();

    const bodies = [
      {},
      { email: '' },
      { email: '   ' },
      { email: 42 },
      { email: null },
    ];

    for (let i = 0; i < WINDOW_LIMIT; i += 1) {
      const res = await attempt(app, '/forgot-password', bodies[i]);
      expect(res.status).toBe(200);
      expect(res.body.key).toMatch(/^ip:/);
    }

    for (const body of bodies.slice(WINDOW_LIMIT)) {
      expect((await attempt(app, '/forgot-password', body)).status).toBe(429);
    }

    // A real account is still served: the fallback bucket is its own partition.
    const withAccount = await attempt(app, '/forgot-password', {
      email: account('after-fallback-cap'),
    });
    expect(withAccount.status).toBe(200);
    expect(withAccount.body.key).toMatch(/^reset-account:/);
  });

  it('ignores forwarding headers on a token-scoped bucket', async () => {
    const app = appWithBothLimiters();
    const resetToken = token('header-inert-with-token');

    for (let i = 0; i < WINDOW_LIMIT; i += 1) {
      expect(
        (
          await attempt(
            app,
            '/reset-password',
            { token: resetToken },
            { 'X-Forwarded-For': `10.0.0.${i + 1}` },
          )
        ).status,
      ).toBe(200);
    }

    // The token partition never reads the address, so this holds whatever
    // `TRUST_PROXY` is set to.
    const blocked = await attempt(
      app,
      '/reset-password',
      { token: resetToken },
      { 'X-Forwarded-For': '203.0.113.250' },
    );
    expect(blocked.status).toBe(429);
  });

  it.skipIf(config.trustProxy !== false)(
    'cannot choose the fallback identity with a forwarding header',
    async () => {
      const app = appWithBothLimiters();

      // Verified only where `req.ip` is the socket address, which is the
      // documented default (`TRUST_PROXY=false`). If a deployment sets
      // `TRUST_PROXY=true` on a directly reachable API, a forwarding header does
      // become the address — that is a deployment decision this test cannot
      // assert, and it is why the resource-scoped partitions are the primary
      // defence and the address is only a fallback.
      expect(config.trustProxy).toBe(false);

      // The caller's address bucket is shared by every tokenless request in this
      // file, so drain it rather than assume it is empty, and collect the keys
      // each spoofed header produced.
      const keys = new Set();
      for (let i = 0; i < WINDOW_LIMIT; i += 1) {
        const res = await attempt(
          app,
          '/reset-password',
          {},
          { 'X-Forwarded-For': `198.51.100.${i + 1}` },
        );
        if (res.status === 429) break;
        expect(res.status).toBe(200);
        keys.add(res.body.key);
      }

      // Three different X-Forwarded-For values, at most one bucket: the header
      // does not partition anything.
      expect(keys.size).toBeLessThanOrEqual(1);

      for (const header of [
        { 'X-Forwarded-For': '203.0.113.9' },
        { 'X-Real-IP': '203.0.113.9' },
        { Forwarded: 'for=203.0.113.9' },
        { 'X-Forwarded-For': '203.0.113.9', 'X-Real-IP': '203.0.113.10' },
      ]) {
        const blocked = await attempt(app, '/reset-password', {}, header);
        expect(blocked.status).toBe(429);
        expect(blocked.body.code).toBe('RATE_LIMITED');
      }
    },
  );
});
