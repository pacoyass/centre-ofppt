import crypto from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { config } from '../core/config/index.js';
import {
  DEVELOPMENT_RATE_LIMIT_KEY_SECRET,
  resolveRateLimitKeySecret,
} from '../core/config/rate-limit-key-secret.js';
import { invitationCompletionLimiter } from '../core/middlewares/rate-limit.middleware.js';
import { deriveInvitationRateLimitKey } from '../core/utils/rate-limit-key.js';

/**
 * The invitation-completion bucket is `invite:HMAC-SHA-256(secret, token)`.
 *
 * These tests pin the derivation itself (deterministic, secret-dependent,
 * token-hiding, algorithm-exact), the production refusal to start on a missing
 * or weak secret, the explicit development strategy, and the two HTTP-level
 * properties that must survive the change: invitations stay isolated from each
 * other and the 10-per-15-minutes policy is untouched.
 *
 * They do NOT prove anything about Redis. A Redis-backed multi-instance run
 * needs a live Redis on `127.0.0.1:6399`; when none is listening those suites
 * skip, and the cross-instance property is covered here only as the pure
 * determinism of the derivation, which is what makes identical keys possible.
 * That limitation is reported rather than papered over.
 */

const SECRET_A = 'kA9!f3Qz7Lm2Xr8Tv4Bn6Hs1Wp5Yd0Jc'; // 32 chars
const SECRET_B = 'zB8!g2Py6Kn1Wq7Su3Cm5Gr0Vo4Xe9Id'; // 32 chars, different
const TOKEN = 'invitation-raw-token-4f2a9c-not-hex';

/** Mounts the real limiter on a route that echoes success. */
function appWithLimiter() {
  const app = express();
  app.use(express.json());
  app.post('/complete', invitationCompletionLimiter, (_req, res) => {
    res.status(200).json({ ok: true });
  });
  return app;
}

const RUN = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const token = (n) => `invitation-${n}-${RUN}-`.padEnd(48, 'x');

function attempt(app, body) {
  return request(app).post('/complete').send(body);
}

describe('invitation rate-limit key derivation', () => {
  it('derives the same key for the same token and the same secret', () => {
    const first = deriveInvitationRateLimitKey(TOKEN, SECRET_A);
    const second = deriveInvitationRateLimitKey(TOKEN, SECRET_A);

    expect(first).toBe(second);
  });

  it('is exactly HMAC-SHA-256 of the token under the secret', () => {
    const digest = crypto
      .createHmac('sha256', SECRET_A)
      .update(TOKEN)
      .digest('hex');

    expect(deriveInvitationRateLimitKey(TOKEN, SECRET_A)).toBe(
      `invite:${digest}`,
    );
  });

  it('derives different keys for different tokens', () => {
    const first = deriveInvitationRateLimitKey('invitation-a', SECRET_A);
    const second = deriveInvitationRateLimitKey('invitation-b', SECRET_A);

    expect(first).not.toBe(second);
  });

  it('derives different keys for the same token under different secrets', () => {
    const first = deriveInvitationRateLimitKey(TOKEN, SECRET_A);
    const second = deriveInvitationRateLimitKey(TOKEN, SECRET_B);

    expect(first).not.toBe(second);
  });

  it('replaces the previous SHA-256-of-token bucket', () => {
    const legacy = `invite:${crypto
      .createHash('sha256')
      .update(TOKEN)
      .digest('hex')}`;

    expect(deriveInvitationRateLimitKey(TOKEN, SECRET_A)).not.toBe(legacy);
  });

  it('never contains the raw token, and only hex after the prefix', () => {
    const key = deriveInvitationRateLimitKey(TOKEN, SECRET_A);

    expect(key.startsWith('invite:')).toBe(true);
    // The digest half is hex, so a token carrying any other character cannot
    // appear in it — the shape alone rules out leaking the token.
    expect(key.slice('invite:'.length)).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toContain(TOKEN);
    expect(key.toLowerCase()).not.toContain(TOKEN.toLowerCase());
  });

  it('refuses to derive a key from an empty secret', () => {
    expect(() => deriveInvitationRateLimitKey(TOKEN, '')).toThrow(
      /not configured/i,
    );
  });

  it('falls back to the configured secret when none is passed', () => {
    // The default parameter is what wires `config.rateLimit.keySecret` into the
    // limiter. That configuration resolves to the documented development constant
    // only when `RATE_LIMIT_KEY_SECRET` is unset, and a developer `.env` may
    // legitimately set a real secret instead, so this pins the *wiring* rather
    // than the constant. A default parameter that stopped passing the secret
    // would still fail here, by throwing "not configured" or deriving nothing.
    expect(deriveInvitationRateLimitKey(TOKEN)).toBe(
      deriveInvitationRateLimitKey(TOKEN, config.rateLimit.keySecret),
    );
  });

  it('derives identical keys from independent module instances', async () => {
    // Two instances of the API are two module registries. With the same secret
    // they must agree on every key, or the same invitation would get a fresh
    // allowance from each instance sharing the Redis store.
    const instanceA = await import('../core/utils/rate-limit-key.js');
    vi.resetModules();
    const instanceB = await import('../core/utils/rate-limit-key.js');

    expect(instanceA.deriveInvitationRateLimitKey(TOKEN, SECRET_A)).toBe(
      instanceB.deriveInvitationRateLimitKey(TOKEN, SECRET_A),
    );
  });
});

describe('resolving RATE_LIMIT_KEY_SECRET', () => {
  const strong = SECRET_A;

  it('accepts a strong secret in production', () => {
    expect(resolveRateLimitKeySecret(strong, 'production')).toBe(strong);
  });

  it('accepts a hex secret, which draws on only two character classes', () => {
    const hex = crypto.randomBytes(32).toString('hex');

    expect(resolveRateLimitKeySecret(hex, 'production')).toBe(hex);
  });

  it('refuses to start in production without a secret', () => {
    for (const missing of [undefined, '', '   ']) {
      expect(() => resolveRateLimitKeySecret(missing, 'production')).toThrow(
        /RATE_LIMIT_KEY_SECRET is required in production/,
      );
    }
  });

  it('refuses the development placeholder in production', () => {
    expect(() =>
      resolveRateLimitKeySecret(
        DEVELOPMENT_RATE_LIMIT_KEY_SECRET,
        'production',
      ),
    ).toThrow(/development placeholder/);
  });

  it('refuses placeholder values in production', () => {
    const placeholders = [
      'generate_a_separate_32_plus_char_string_here',
      'changeme-changeme-changeme-changeme-1234',
      'your_secret_goes_right_here_padded_to_32_chars',
      'placeholder-value-for-local-development-only',
    ];

    for (const value of placeholders) {
      expect(() => resolveRateLimitKeySecret(value, 'production')).toThrow(
        /placeholder/i,
      );
    }
  });

  it('refuses a secret shorter than 32 characters in every environment', () => {
    for (const nodeEnv of ['development', 'test', 'production']) {
      expect(() =>
        resolveRateLimitKeySecret('short-But-Str0ng!', nodeEnv),
      ).toThrow(/at least 32 characters/);
    }
  });

  it('refuses a secret that draws on a single character class', () => {
    expect(() =>
      resolveRateLimitKeySecret(
        'abcdefghijklmnopqrstuvwxyzabcdef',
        'production',
      ),
    ).toThrow(/two character classes/);
  });

  it('refuses a secret that is a short block repeated', () => {
    expect(() =>
      resolveRateLimitKeySecret('a1b2c3d4'.repeat(4), 'production'),
    ).toThrow(/repeated/);
  });

  it('uses the documented development constant when unset', () => {
    for (const nodeEnv of ['development', 'test']) {
      const resolved = resolveRateLimitKeySecret(undefined, nodeEnv);

      expect(resolved).toBe(DEVELOPMENT_RATE_LIMIT_KEY_SECRET);
      // Deterministic: a second call cannot invent a new key space, or every
      // restart would reset every counter.
      expect(resolveRateLimitKeySecret(undefined, nodeEnv)).toBe(resolved);
    }
  });

  it('uses an explicitly configured value in development', () => {
    expect(resolveRateLimitKeySecret(`  ${strong}  `, 'development')).toBe(
      strong,
    );
  });

  it('keeps development usable when the example placeholder is copied', () => {
    const copied = 'generate_a_separate_32_plus_char_string_here';

    // Accepted locally — the example file is meant to be copied — and refused in
    // production a few assertions above.
    expect(resolveRateLimitKeySecret(copied, 'development')).toBe(copied);
  });
});

describe('invitation isolation and policy survive the change', () => {
  it('keeps invitation A and invitation B in separate buckets', async () => {
    const app = appWithLimiter();

    for (let i = 0; i < 10; i += 1) {
      expect((await attempt(app, { token: token('isolated-a') })).status).toBe(
        200,
      );
    }

    // A is exhausted, B is untouched: the HMAC partition must still be per
    // invitation, not per secret.
    expect((await attempt(app, { token: token('isolated-a') })).status).toBe(
      429,
    );
    expect((await attempt(app, { token: token('isolated-b') })).status).toBe(
      200,
    );
  });

  it('keeps the 10 per 15 minutes policy', async () => {
    const app = appWithLimiter();
    const body = { token: token('policy') };

    for (let i = 0; i < 10; i += 1) {
      expect((await attempt(app, body)).status).toBe(200);
    }

    const blocked = await attempt(app, body);
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');

    // `Retry-After` is the remaining window, so a fresh bucket reports ~900s.
    // That is what pins the window at 15 minutes without reading limiter
    // internals.
    const retryAfter = Number.parseInt(blocked.headers['retry-after'], 10);
    expect(retryAfter).toBeGreaterThan(880);
    expect(retryAfter).toBeLessThanOrEqual(900);
  });

  it('still treats a padded token as the same invitation', async () => {
    const app = appWithLimiter();
    const raw = token('normalised');

    for (let i = 0; i < 10; i += 1) {
      expect((await attempt(app, { token: `  ${raw}  ` })).status).toBe(200);
    }

    // Normalisation happens in the limiter before the key is derived; the HMAC
    // must not have moved it.
    expect((await attempt(app, { token: raw })).status).toBe(429);
  });
});
