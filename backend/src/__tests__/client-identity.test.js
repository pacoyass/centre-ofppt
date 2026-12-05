import crypto from 'node:crypto';
import express from 'express';
import rateLimit from 'express-rate-limit';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../core/config/index.js';
import { clientIdentity } from '../core/middlewares/client-identity.middleware.js';
import {
  CLIENT_IDENTITY_MAX_SKEW_MS,
  CLIENT_IP_HEADER,
  CLIENT_SIG_HEADER,
  CLIENT_TS_HEADER,
  clientKey,
  signClientIdentity,
  verifyClientIdentity,
} from '../core/utils/client-identity.js';

/**
 * Turn 319 D1/D2, Option A′: the address is signed by the Next.js server
 * instead of being read from a forwarding header.
 *
 * These tests prove the three properties the design rests on:
 *   1. a valid signature yields the signed address;
 *   2. every tampered, expired or foreign-secret variant yields nothing;
 *   3. two clients sharing one socket peer (the production case, where the
 *      caller is the Next.js container) get independent buckets.
 *
 * Signing uses the same secret the middleware verifies against, so a wrong
 * wiring fails here instead of passing on a test-only constant.
 */

const SECRET = config.internalActionSecret;
const CLIENT_A = '203.0.113.5';
const CLIENT_B = '198.51.100.9';

describe('signClientIdentity / verifyClientIdentity', () => {
  /**
   * The skew tests judge a signature against an instant the test computes. Both
   * sides used to read `Date.now()` separately - the signature is stamped by the
   * implementation, the instant by the test - so the two readings were a
   * millisecond or more apart. Under load that gap ate the whole margin of the
   * "signature from the future" case: the stamp stopped being later than the
   * instant the verifier was handed, and a correctly rejected signature verified.
   * The test failed on how long the machine took, not on behaviour.
   *
   * One frozen clock removes the second reading. The assertions are untouched,
   * and `signClientIdentity`/`verifyClientIdentity` still run their real
   * `Date.now()` default - a frozen clock is still a clock, so what is exercised
   * is the production path rather than an injected value.
   *
   * Scoped to this block: the middleware suite below drives supertest and a real
   * rate-limit window and must keep real timers.
   */
  const FIXED_NOW = 1_700_000_000_000;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads a clock the tests control, so the skew cases do not race', () => {
    // The guard on the guard: if the freeze ever stops applying, this fails
    // here instead of surfacing as an intermittent failure three tests down.
    expect(Date.now()).toBe(FIXED_NOW);
    expect(signClientIdentity(CLIENT_A, SECRET).issuedAt).toBe(
      String(FIXED_NOW),
    );
  });

  it('round-trips a signed address', () => {
    const signed = signClientIdentity(CLIENT_A, SECRET);
    expect(signed).not.toBeNull();
    expect(verifyClientIdentity(signed, SECRET)).toBe(CLIENT_A);
  });

  it('refuses to sign a non-IP value', () => {
    expect(signClientIdentity('not-an-ip', SECRET)).toBeNull();
    expect(signClientIdentity('', SECRET)).toBeNull();
    expect(signClientIdentity(undefined, SECRET)).toBeNull();
  });

  it('refuses to sign with a missing or too-short secret', () => {
    expect(signClientIdentity(CLIENT_A, undefined)).toBeNull();
    expect(signClientIdentity(CLIENT_A, 'too-short')).toBeNull();
  });

  it('rejects an address swapped under a valid signature', () => {
    const signed = signClientIdentity(CLIENT_A, SECRET);
    expect(
      verifyClientIdentity({ ...signed, ip: CLIENT_B }, SECRET),
    ).toBeNull();
  });

  it('rejects a tampered signature', () => {
    const signed = signClientIdentity(CLIENT_A, SECRET);
    const last = signed.signature.at(-1);
    const flipped = `${signed.signature.slice(0, -1)}${last === '0' ? '1' : '0'}`;
    expect(
      verifyClientIdentity({ ...signed, signature: flipped }, SECRET),
    ).toBeNull();
  });

  it('rejects a signature made with another secret', () => {
    const signed = signClientIdentity(CLIENT_A, `${SECRET}-other`);
    expect(verifyClientIdentity(signed, SECRET)).toBeNull();
  });

  it('rejects a stale signature', () => {
    const signed = signClientIdentity(CLIENT_A, SECRET);
    const later = Date.now() + CLIENT_IDENTITY_MAX_SKEW_MS + 1;
    expect(verifyClientIdentity(signed, SECRET, later)).toBeNull();
  });

  it('rejects a signature from the future', () => {
    const signed = signClientIdentity(CLIENT_A, SECRET);
    const earlier = Date.now() - CLIENT_IDENTITY_MAX_SKEW_MS - 1;
    expect(verifyClientIdentity(signed, SECRET, earlier)).toBeNull();

    // The margin is exactly one millisecond: the stamp sits that far past the
    // boundary the verifier applies. Any elapsed time between stamping and
    // reading the clock erases it, which is why this case needs a frozen clock
    // rather than a fast machine.
    expect(Number(signed.issuedAt) - earlier).toBe(
      CLIENT_IDENTITY_MAX_SKEW_MS + 1,
    );
  });

  it('accepts a signature inside the skew window', () => {
    const signed = signClientIdentity(CLIENT_A, SECRET);
    const within = Date.now() + CLIENT_IDENTITY_MAX_SKEW_MS - 1_000;
    expect(verifyClientIdentity(signed, SECRET, within)).toBe(CLIENT_A);
  });

  it('rejects a replayed timestamp with the wrong pairing', () => {
    // Two distinct instants, so the only variable is which timestamp is paired
    // with which signature — the timestamp is bound into the MAC.
    const t0 = 1_700_000_000_000;
    const first = signClientIdentity(CLIENT_A, SECRET, t0);
    const second = signClientIdentity(CLIENT_B, SECRET, t0 + 1);
    expect(
      verifyClientIdentity(
        { ip: CLIENT_B, issuedAt: first.issuedAt, signature: second.signature },
        SECRET,
        t0 + 1,
      ),
    ).toBeNull();
  });

  it('rejects malformed input without throwing', () => {
    expect(verifyClientIdentity(undefined, SECRET)).toBeNull();
    expect(verifyClientIdentity({}, SECRET)).toBeNull();
    expect(
      verifyClientIdentity(
        { ip: CLIENT_A, issuedAt: 'abc', signature: 'ff' },
        SECRET,
      ),
    ).toBeNull();
    expect(
      verifyClientIdentity(
        { ip: CLIENT_A, issuedAt: '1', signature: 'zzzz' },
        SECRET,
      ),
    ).toBeNull();
  });

  it('produces a signature that does not contain the address in clear', () => {
    const signed = signClientIdentity(CLIENT_A, SECRET);
    expect(signed.signature).not.toContain(CLIENT_A);
    expect(signed.signature).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is deterministic for the same address, secret and instant', () => {
    const now = 1_700_000_000_000;
    expect(signClientIdentity(CLIENT_A, SECRET, now).signature).toBe(
      signClientIdentity(CLIENT_A, SECRET, now).signature,
    );
  });

  it('differs across addresses at the same instant', () => {
    const now = 1_700_000_000_000;
    expect(signClientIdentity(CLIENT_A, SECRET, now).signature).not.toBe(
      signClientIdentity(CLIENT_B, SECRET, now).signature,
    );
  });

  it('never lets a signature survive a secret rotation', () => {
    const signed = signClientIdentity(CLIENT_A, SECRET);
    const rotated = crypto.randomBytes(32).toString('hex');
    expect(verifyClientIdentity(signed, rotated)).toBeNull();
  });
});

describe('clientIdentity middleware + clientKey', () => {
  // Mirrors the production chain: identity first, then a limiter keyed on it.
  const buildApp = (max = 2) => {
    const app = express();
    app.use(clientIdentity);
    app.use(
      rateLimit({
        windowMs: 60_000,
        max,
        standardHeaders: true,
        legacyHeaders: false,
        keyGenerator: clientKey,
      }),
    );
    app.get('/probe', (req, res) =>
      res.json({ clientIp: req.clientIp ?? null }),
    );
    return app;
  };

  const signedHeaders = (ip, secret = SECRET) => {
    const signed = signClientIdentity(ip, secret);
    return {
      [CLIENT_IP_HEADER]: signed.ip,
      [CLIENT_TS_HEADER]: signed.issuedAt,
      [CLIENT_SIG_HEADER]: signed.signature,
    };
  };

  it('attaches the verified address', async () => {
    const res = await request(buildApp())
      .get('/probe')
      .set(signedHeaders(CLIENT_A));
    expect(res.status).toBe(200);
    expect(res.body.clientIp).toBe(CLIENT_A);
  });

  it('ignores an unsigned address header', async () => {
    const res = await request(buildApp())
      .get('/probe')
      .set({ [CLIENT_IP_HEADER]: CLIENT_A });
    expect(res.status).toBe(200);
    expect(res.body.clientIp).toBeNull();
  });

  it('ignores an address whose signature belongs to another address', async () => {
    const res = await request(buildApp())
      .get('/probe')
      .set({ ...signedHeaders(CLIENT_A), [CLIENT_IP_HEADER]: CLIENT_B });
    expect(res.body.clientIp).toBeNull();
  });

  it('gives two signed clients independent buckets behind one socket peer', async () => {
    // Every request below has the same remote address, exactly as in
    // production where the Next.js container is the caller.
    const app = buildApp(2);

    expect(
      (await request(app).get('/probe').set(signedHeaders(CLIENT_A))).status,
    ).toBe(200);
    expect(
      (await request(app).get('/probe').set(signedHeaders(CLIENT_A))).status,
    ).toBe(200);
    expect(
      (await request(app).get('/probe').set(signedHeaders(CLIENT_A))).status,
    ).toBe(429);

    // Client B is untouched by A exhausting its own budget.
    expect(
      (await request(app).get('/probe').set(signedHeaders(CLIENT_B))).status,
    ).toBe(200);
  });

  it('falls back to the socket peer when no identity is presented', async () => {
    const app = buildApp(1);
    expect((await request(app).get('/probe')).status).toBe(200);
    // Same socket peer, no signature: the second request shares that bucket.
    expect((await request(app).get('/probe')).status).toBe(429);
  });

  it('returns a string key, never the request object', async () => {
    // Regression: `ipKeyGenerator` takes an address, not a request. Passing the
    // request made every bucket `String(request)` === "[object Object]", i.e.
    // one bucket for the whole platform.
    const key = await clientKey({ ip: CLIENT_A, headers: {} });
    expect(typeof key).toBe('string');
    expect(key).not.toBe('[object Object]');
    expect(key).toBe(CLIENT_A);
  });

  it('keeps distinct peers in distinct buckets', async () => {
    const a = await clientKey({ ip: CLIENT_A, headers: {} });
    const b = await clientKey({ ip: CLIENT_B, headers: {} });
    expect(a).not.toBe(b);
  });

  it('normalises an IPv4-mapped IPv6 peer onto the same bucket', async () => {
    expect(await clientKey({ ip: `::ffff:${CLIENT_A}` })).toBe(
      await clientKey({ ip: CLIENT_A }),
    );
  });

  it('prefers a verified identity over the peer address', async () => {
    expect(await clientKey({ clientIp: CLIENT_B, ip: CLIENT_A })).toBe(
      CLIENT_B,
    );
  });
});
