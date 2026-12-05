import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Multi-instance evidence for the password-reset limiters.
 *
 * The Turn 318 suite proved the derivation and the partitioning inside one
 * process against the in-memory store. It could not prove the thing that matters
 * in production: that **two separate API processes share one counter** through
 * Redis, so a caller cannot get three attempts per instance.
 *
 * This file boots two real child processes. Each imports the production
 * `rate-limit.middleware.js`, builds a minimal Express app around the two real
 * limiters, and listens on its own port. Both point at the same Redis URL, so
 * they are two instances of the same application in the only sense that matters
 * to a rate limiter: separate heap, separate memory store, one shared Redis.
 *
 * Preconditions, stated so a skip is never mistaken for a pass:
 *   - Redis must be reachable at 127.0.0.1:6399 (`docker run --rm -d
 *     --name topos-rl-6399 -p 127.0.0.1:6399:6379 redis:7-alpine`).
 *   - `REDIS_REQUIRED=true` is forced in the children so `createStore` picks the
 *     Redis store deterministically instead of racing `isRedisAvailable()`.
 *
 * Without Redis the suite skips; the skip is reported, never counted as success.
 */

const REDIS_HOST = '127.0.0.1';
const REDIS_PORT = 6399;
const REDIS_URL = `redis://${REDIS_HOST}:${REDIS_PORT}`;

/** Valid under the production rules: 32 chars, four character classes. */
const SECRET = 'aB3!kL9#pQ2$wE5%rT8&yU1*zX4(cV7)';

const BACKEND_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
const MIDDLEWARE_URL = pathToFileURL(
  path.join(BACKEND_ROOT, 'src/core/middlewares/rate-limit.middleware.js'),
).href;

const RUN = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const account = (n) => `multi-${n}-${RUN}@example.com`;
/** Shaped like a real token: `randomBytes(32).toString('hex')`, 64 hex chars. */
const token = (n) =>
  createHash('sha256').update(`multi-${n}-${RUN}`).digest('hex');

function probeRedis() {
  return new Promise((resolve) => {
    const socket = net.connect({ host: REDIS_HOST, port: REDIS_PORT });
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(1500);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

const redisReachable = await probeRedis();

/**
 * The child instance. Deliberately minimal: the real limiter module, a real
 * HTTP listener, and nothing else — no router, no database, no auth — so a
 * failure here can only be the limiter or its store.
 */
const INSTANCE_SCRIPT = `
const express = (await import('express')).default;
const { forgotPasswordLimiter, resetPasswordLimiter } = await import(
  process.env.MIDDLEWARE_URL
);

const app = express();
app.use(express.json());
const echo = (req, res) =>
  res.status(200).json({ ok: true, key: req.rateLimit?.key ?? null });

app.post('/forgot-password', forgotPasswordLimiter, echo);
app.post('/reset-password', resetPasswordLimiter, echo);

const server = app.listen(0, '127.0.0.1', () => {
  process.stdout.write('READY ' + server.address().port + '\\n');
});
`;

const instances = [];

async function startInstance() {
  const child = spawn(
    process.execPath,
    ['--input-type=module', '-e', INSTANCE_SCRIPT],
    {
      cwd: BACKEND_ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        REDIS_URL,
        REDIS_REQUIRED: 'true',
        RATE_LIMIT_KEY_SECRET: SECRET,
        MIDDLEWARE_URL,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  const port = await new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(
      () => reject(new Error(`instance did not start: ${stderr || stdout}`)),
      30_000,
    );

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      const match = stdout.match(/READY (\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve(Number.parseInt(match[1], 10));
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(
        new Error(`instance exited early (code ${code}): ${stderr || stdout}`),
      );
    });
  });

  const instance = { child, port, base: `http://127.0.0.1:${port}` };
  instances.push(instance);
  return instance;
}

function post(instance, route, body) {
  return fetch(`${instance.base}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then(async (res) => ({
    status: res.status,
    body: await res.json().catch(() => ({})),
  }));
}

describe.skipIf(!redisReachable)(
  'password-reset limiters across two instances',
  () => {
    let first;
    let second;

    beforeAll(async () => {
      first = await startInstance();
      second = await startInstance();
    }, 120_000);

    afterAll(() => {
      for (const instance of instances) {
        instance.child.kill('SIGKILL');
      }
    });

    it('derives the identical key in two separate processes', async () => {
      const email = account('same-key');
      const a = await post(first, '/forgot-password', { email });
      const b = await post(second, '/forgot-password', { email });

      expect(a.status).toBe(200);
      expect(b.status).toBe(200);
      expect(a.body.key).toBe(b.body.key);
      expect(a.body.key).toMatch(/^reset-account:[0-9a-f]{64}$/);
    });

    it('shares one forgot-password counter through Redis', async () => {
      const email = account('shared-forgot');

      for (let i = 0; i < 3; i += 1) {
        expect((await post(first, '/forgot-password', { email })).status).toBe(
          200,
        );
      }

      // The fourth request goes to the *other* process. With per-process memory
      // stores it would be a fresh 200; sharing Redis, it must be 429.
      const crossed = await post(second, '/forgot-password', { email });
      expect(crossed.status).toBe(429);
      expect(crossed.body.code).toBe('RATE_LIMITED');
    });

    it('shares one reset-token counter through Redis', async () => {
      const resetToken = token('shared-reset');

      for (let i = 0; i < 3; i += 1) {
        expect(
          (await post(first, '/reset-password', { token: resetToken })).status,
        ).toBe(200);
      }

      const crossed = await post(second, '/reset-password', {
        token: resetToken,
      });
      expect(crossed.status).toBe(429);
      expect(crossed.body.code).toBe('RATE_LIMITED');
    });

    it('keeps the two endpoints independent across processes', async () => {
      const exhaustedAccount = account('cross-endpoint');
      for (let i = 0; i < 3; i += 1) {
        await post(first, '/forgot-password', { email: exhaustedAccount });
      }
      expect(
        (await post(second, '/forgot-password', { email: exhaustedAccount }))
          .status,
      ).toBe(429);

      // A reset token on the other endpoint, in the other process, is untouched.
      const other = await post(second, '/reset-password', {
        token: token('cross-endpoint'),
      });
      expect(other.status).toBe(200);
      expect(other.body.key).toMatch(/^reset-token:/);
    });

    it('keeps distinct accounts independent across processes', async () => {
      const one = account('distinct-a');
      const two = account('distinct-b');
      for (let i = 0; i < 3; i += 1) {
        await post(first, '/forgot-password', { email: one });
      }
      expect(
        (await post(first, '/forgot-password', { email: one })).status,
      ).toBe(429);
      expect(
        (await post(second, '/forgot-password', { email: two })).status,
      ).toBe(200);
    });

    it('matches the key derived locally from the same secret', async () => {
      const { deriveForgotPasswordRateLimitKey } = await import(
        '../core/utils/rate-limit-key.js'
      );
      const email = account('local-match');
      const fromInstance = await post(first, '/forgot-password', { email });

      expect(fromInstance.body.key).toBe(
        deriveForgotPasswordRateLimitKey(email, SECRET),
      );
    });
  },
);

describe('multi-instance suite preconditions', () => {
  it('reports whether Redis was reachable', () => {
    // Always runs, so a skipped multi-instance suite is visible in the output
    // rather than silently absent.
    expect(typeof redisReachable).toBe('boolean');
    if (!redisReachable) {
      console.warn(
        `[rate-limit] Redis not reachable at ${REDIS_URL}: the multi-instance assertions were SKIPPED, not passed.`,
      );
    }
  });
});
