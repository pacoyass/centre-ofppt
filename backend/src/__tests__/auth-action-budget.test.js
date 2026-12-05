import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { config } from '../core/config/index.js';
import { clientIdentity } from '../core/middlewares/client-identity.middleware.js';
import {
  authActionLimiter,
  createRateLimiter,
} from '../core/middlewares/distributed-limiter.middleware.js';
import {
  CLIENT_IP_HEADER,
  CLIENT_SIG_HEADER,
  CLIENT_TS_HEADER,
  signClientIdentity,
} from '../core/utils/client-identity.js';

/**
 * The per-client budget on the password-reset pair (D3(a)).
 *
 * The account bucket on `/forgot-password` and the token bucket on
 * `/reset-password` bound what one *victim* can be made to receive. They say
 * nothing about how many different resources one caller may touch, which is what
 * this limiter bounds: 10 requests per hour per client, keyed on the signed,
 * verified client address.
 *
 * Identity comes from `clientKey`, never from the account or the token. The
 * tests below pin that, because keying this limiter on the resource would make
 * it a duplicate of the limiters it sits in front of rather than a ceiling over
 * them.
 */
const SECRET = config.internalActionSecret;

/** Distinct client addresses per test, so one singleton's bucket cannot leak. */
const RUN = `${Date.now().toString(36)}`;
const address = (n) => `203.0.113.${n}`;
const account = (n) => `client-budget-${n}-${RUN}@example.test`;

/** The real verifier, then the limiter under test. */
function appWithBudget() {
  const app = express();
  app.use(express.json());
  app.use(clientIdentity);
  app.post('/forgot-password', authActionLimiter, (_req, res) =>
    res.status(200).json({ status: 'success' }),
  );
  return app;
}

/** Signs the address the same way the Next.js sender does. */
const signedHeaders = (ip) => {
  const signed = signClientIdentity(ip, SECRET);
  return {
    [CLIENT_IP_HEADER]: signed.ip,
    [CLIENT_TS_HEADER]: String(signed.issuedAt),
    [CLIENT_SIG_HEADER]: signed.signature,
  };
};

describe('the per-client budget', () => {
  it('allows ten and refuses the eleventh', async () => {
    const app = appWithBudget();
    const headers = signedHeaders(address(11));

    for (let n = 0; n < 10; n += 1) {
      const res = await request(app)
        .post('/forgot-password')
        .set(headers)
        .send({ email: account(n) });
      expect(res.status, `request ${n + 1}`).toBe(200);
    }

    const refused = await request(app)
      .post('/forgot-password')
      .set(headers)
      .send({ email: account(99) });
    expect(refused.status).toBe(429);
    expect(refused.body.code).toBe('RATE_LIMITED');
  });

  it('counts the client, not the account named in the body', async () => {
    // Ten *different* accounts from one client exhaust one budget: if this
    // limiter were keyed on the account it would never trip here.
    const app = appWithBudget();
    const headers = signedHeaders(address(12));

    for (let n = 0; n < 10; n += 1) {
      await request(app)
        .post('/forgot-password')
        .set(headers)
        .send({ email: account(n) });
    }

    const eleventh = await request(app)
      .post('/forgot-password')
      .set(headers)
      .send({ email: account(10) });
    expect(eleventh.status).toBe(429);
  });

  it('gives each signed client its own budget', async () => {
    const app = appWithBudget();
    const spent = signedHeaders(address(13));

    for (let n = 0; n < 10; n += 1) {
      await request(app)
        .post('/forgot-password')
        .set(spent)
        .send({ email: account(n) });
    }
    expect(
      (
        await request(app)
          .post('/forgot-password')
          .set(spent)
          .send({ email: account(50) })
      ).status,
    ).toBe(429);

    // A different verified address is a different bucket, even though it names
    // an account the first client already tried.
    const fresh = await request(app)
      .post('/forgot-password')
      .set(signedHeaders(address(14)))
      .send({ email: account(0) });
    expect(fresh.status).toBe(200);
  });
});

describe('the collision that would have made this limiter useless', () => {
  it('refuses to build a limiter without a store prefix', () => {
    // `rate-limit-redis` defaults to the `"rl:"` namespace and this module's key
    // generator is `sha256(clientKey(req))` for every caller - the same string
    // `globalApiLimiter` produces. Two limiters built without a prefix share one
    // Redis counter, so the 10/hour budget and the 2000/15 min global budget
    // would read the same number. The in-memory store hides it completely, which
    // is why this throws instead of defaulting.
    expect(() => createRateLimiter(60_000, 5)).toThrow(
      /requires a store prefix/,
    );
    expect(() => createRateLimiter(60_000, 5, '')).toThrow(
      /requires a store prefix/,
    );
    expect(() => createRateLimiter(60_000, 5, 'ok')).not.toThrow();
  });
});

describe('it is mounted on exactly the two endpoints it was approved for', () => {
  const SRC = path.resolve(import.meta.dirname, '..');
  const ROUTES = 'modules/auth/routes/auth.routes.js';

  const routesSource = () => fs.readFileSync(path.join(SRC, ROUTES), 'utf8');

  /** Every `router.<verb>(... )` registration, as one string per route. */
  const routeBlocks = () =>
    routesSource()
      .split('router.')
      .filter((block) => /^(get|post|put|patch|delete)\(/.test(block));

  it('guards the reset pair and nothing else', () => {
    const guarded = routeBlocks().filter((block) =>
      block.includes('authActionLimiter'),
    );

    // Two registrations, and each names its path. A third would be an endpoint
    // that never went through the approval this limiter documents.
    expect(guarded).toHaveLength(2);
    expect(guarded.some((block) => block.includes("'/forgot-password'"))).toBe(
      true,
    );
    expect(guarded.some((block) => block.includes("'/reset-password'"))).toBe(
      true,
    );
  });

  it('is the outer gate: the client budget runs before the resource ceiling', () => {
    // A caller already over its own budget must not spend the named account's
    // three-per-hour allowance on a request that was going to be refused.
    for (const [path, resource] of [
      ["'/forgot-password'", 'forgotPasswordLimiter'],
      ["'/reset-password'", 'resetPasswordLimiter'],
    ]) {
      const block = routeBlocks().find((candidate) => candidate.includes(path));
      expect(block, path).toBeDefined();
      expect(block.indexOf('authActionLimiter'), path).toBeLessThan(
        block.indexOf(resource),
      );
    }
  });

  it('appears in no other route file', () => {
    // Comments are stripped first: `rate-limit.middleware.js` names this limiter
    // in prose when explaining why the reset route has a shape gate, and a
    // mention is not a mount.
    const code = (file) =>
      fs
        .readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');

    const mountedIn = fs
      .readdirSync(SRC, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
      .map((entry) => path.join(entry.parentPath ?? entry.path, entry.name))
      .filter((file) => !file.includes('__tests__'))
      .filter((file) => code(file).includes('authActionLimiter'))
      .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
      .sort();

    // Its definition, and the one router that mounts it.
    expect(mountedIn).toEqual([
      'core/middlewares/distributed-limiter.middleware.js',
      ROUTES,
    ]);
  });
});
