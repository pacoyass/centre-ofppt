import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  authLimiter,
  invitationCompletionLimiter,
} from '../core/middlewares/rate-limit.middleware.js';

/**
 * The invitation-completion limiter is keyed on the invitation, not on the
 * caller's address.
 *
 * Why that matters: the browser never calls this API directly — the Next.js
 * server does. An address-keyed limiter therefore sees one address for the
 * whole platform, and ten attempts by one invitee deny every other invitee for
 * the rest of the window. These tests pin the property that replaced it, and
 * pin the negative: a forwarding header must not be able to mint a new bucket.
 */

const WINDOW_LIMIT = 10;

/** Mounts one limiter on a route that echoes success, with a JSON body parser. */
function appWith(limiter, path = '/complete') {
  const app = express();
  app.use(express.json());
  app.post(path, limiter, (_req, res) => {
    res.status(200).json({ ok: true });
  });
  return app;
}

/** Distinct invitations per test, so the shared store cannot leak across them. */
const RUN = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const token = (n) => `invitation-${n}-${RUN}-`.padEnd(48, 'x');

async function attempt(app, body, headers = {}) {
  const req = request(app).post('/complete');
  for (const [name, value] of Object.entries(headers)) {
    req.set(name, value);
  }
  return req.send(body);
}

describe('invitation completion limiter — one bucket per invitation', () => {
  it(`allows ${WINDOW_LIMIT} attempts on one invitation and refuses the next`, async () => {
    const app = appWith(invitationCompletionLimiter);
    const body = { token: token('exhaust') };

    for (let i = 0; i < WINDOW_LIMIT; i += 1) {
      const res = await attempt(app, body);
      expect(res.status).toBe(200);
    }

    const blocked = await attempt(app, body);
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');
    expect(blocked.headers['retry-after']).toBeDefined();
  });

  it('does not share one bucket between separate invitations', async () => {
    const app = appWith(invitationCompletionLimiter);

    // Exhaust the first invitation completely.
    for (let i = 0; i < WINDOW_LIMIT; i += 1) {
      await attempt(app, { token: token('first') });
    }
    expect((await attempt(app, { token: token('first') })).status).toBe(429);

    // A different invitation is untouched. This is the regression that a shared
    // address-keyed bucket produced: it would answer 429 here.
    const second = await attempt(app, { token: token('second') });
    expect(second.status).toBe(200);
  });

  it('keys on the token value, not on the order invitations were seen', async () => {
    const app = appWith(invitationCompletionLimiter);

    await attempt(app, { token: token('alpha') });
    await attempt(app, { token: token('beta') });
    await attempt(app, { token: token('alpha') });

    // Both remain usable; a single shared bucket would now be at 3 of 10 for
    // both, and both would still pass, so also prove the counts are separate by
    // exhausting one of them.
    expect((await attempt(app, { token: token('alpha') })).status).toBe(200);

    for (let i = 0; i < 10; i += 1) {
      await attempt(app, { token: token('beta') });
    }
    expect((await attempt(app, { token: token('beta') })).status).toBe(429);
    expect((await attempt(app, { token: token('alpha') })).status).toBe(200);
  });

  it('treats a padded token as the same invitation', async () => {
    const app = appWith(invitationCompletionLimiter);
    const raw = token('padded');

    for (let i = 0; i < WINDOW_LIMIT; i += 1) {
      await attempt(app, { token: `  ${raw}  ` });
    }

    expect((await attempt(app, { token: raw })).status).toBe(429);
  });
});

describe('invitation completion limiter — forwarding headers are inert', () => {
  it('cannot bypass the limit by varying X-Forwarded-For', async () => {
    const app = appWith(invitationCompletionLimiter);
    const body = { token: token('spoof') };

    for (let i = 0; i < WINDOW_LIMIT; i += 1) {
      const res = await attempt(app, body, {
        'X-Forwarded-For': `203.0.113.${i}`,
      });
      expect(res.status).toBe(200);
    }

    // A new forged address must not be a new bucket.
    const blocked = await attempt(app, body, {
      'X-Forwarded-For': '203.0.113.250',
    });
    expect(blocked.status).toBe(429);

    // Nor may a spoofer escape by switching header name.
    expect(
      (
        await attempt(app, body, {
          'X-Real-IP': '198.51.100.7',
          Forwarded: 'for=198.51.100.7',
        })
      ).status,
    ).toBe(429);
  });

  it('cannot bypass the address fallback by varying X-Forwarded-For', async () => {
    const app = appWith(invitationCompletionLimiter);

    for (let i = 0; i < WINDOW_LIMIT; i += 1) {
      const res = await attempt(
        app,
        {},
        { 'X-Forwarded-For': `203.0.113.${i}` },
      );
      expect(res.status).toBe(200);
    }

    // No token means the fallback bucket, and the fallback reads the socket
    // address, which the same supertest agent holds constant.
    expect(
      (await attempt(app, {}, { 'X-Forwarded-For': '203.0.113.250' })).status,
    ).toBe(429);

    // A body whose token is not a usable string must not crash the limiter; it
    // is treated as tokenless, so it shares the caller's exhausted bucket.
    expect((await attempt(app, { token: { nested: true } })).status).toBe(429);
    expect((await attempt(app, { token: ['a', 'b'] })).status).toBe(429);
  });
});

describe('the strict auth limiter is unchanged', () => {
  it('still caps a single address at ten attempts', async () => {
    const app = appWith(authLimiter);

    // The bucket belongs to the address, so it may already be partly consumed by
    // another suite in a Redis-backed run; what must hold is the ceiling.
    for (let i = 0; i < WINDOW_LIMIT; i += 1) {
      await attempt(app, { token: token('unrelated') });
    }
    // Address-keyed, so an unrelated invitation shares the same bucket: that is
    // exactly why it is no longer mounted on invitation completion.
    expect((await attempt(app, { token: token('other') })).status).toBe(429);
  });
});
