import Redis from 'ioredis';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { MfaChallengeStore } from '../core/security/mfa-challenge-store.js';

// Disposable Redis for this suite (docker run --rm -p 6399:6379 redis:7-alpine).
// Redis-backed tests skip cleanly when the container is not running.
const REDIS_PORT = 6399;
let redisUp = false;

const factoryState = vi.hoisted(() => ({
  redisConfig: { enabled: false },
  redisClient: { value: null },
}));

vi.mock('../core/config/index.js', () => ({
  config: {
    get redis() {
      return factoryState.redisConfig;
    },
  },
}));

vi.mock('../core/config/redis.js', () => ({
  getRedisClient: () => factoryState.redisClient.value,
}));

const probe = new Redis({
  port: REDIS_PORT,
  host: '127.0.0.1',
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  retryStrategy: () => null,
  connectTimeout: 2000,
});

beforeAll(async () => {
  try {
    await probe.connect();
    redisUp = true;
  } catch {
    redisUp = false;
  }
});

afterAll(async () => {
  probe.disconnect();
});

describe('MfaChallengeStore — memory mode (single-instance dev)', () => {
  let store;
  beforeEach(() => {
    store = new MfaChallengeStore({ mode: 'memory' });
  });

  it('issues a 64-hex challenge and consumes it exactly once', async () => {
    const challenge = await store.issue('u1');
    expect(challenge).toMatch(/^[a-f0-9]{64}$/);

    await expect(store.consume('u1', challenge)).resolves.toBe(true);
    // Replay of a successful consumption is impossible.
    await expect(store.consume('u1', challenge)).resolves.toBe(false);
  });

  it('rejects a wrong value but preserves the legitimate retry flow', async () => {
    const challenge = await store.issue('u1');

    await expect(store.consume('u1', 'f'.repeat(64))).resolves.toBe(false);
    // A mistyped TOTP must not burn the challenge; correct value still works.
    await expect(store.consume('u1', challenge)).resolves.toBe(true);
  });

  it('never accepts a challenge issued for a different user', async () => {
    const challenge = await store.issue('user-a');

    await expect(store.consume('user-b', challenge)).resolves.toBe(false);
    await expect(store.consume('user-a', challenge)).resolves.toBe(true);
  });

  it('expires challenges after the TTL', async () => {
    await store.issue('u1');
    // Fast-forward past expiry without sleeping.
    const entry = store.memory.get('u1');
    entry.expiresAt = Date.now() - 1;

    await expect(store.consume('u1', entry.challenge)).resolves.toBe(false);
    expect(store.memory.has('u1')).toBe(false);
  });

  it('concurrent consumption with the same challenge succeeds exactly once', async () => {
    const challenge = await store.issue('u1');

    const results = await Promise.all(
      Array.from({ length: 6 }, () => store.consume('u1', challenge)),
    );

    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('documents the fail-before: memory mode cannot share challenges across instances', async () => {
    // The pre-audit implementation was memory-only, so in any multi-instance
    // (or rolling-restart) deployment the instance that issued the challenge
    // and the instance that received the verify request never saw the same
    // store — legitimate logins failed. This test pins that fact: it is the
    // reason config.redis.enabled deployments MUST use the Redis mode.
    const instanceA = new MfaChallengeStore({ mode: 'memory' });
    const instanceB = new MfaChallengeStore({ mode: 'memory' });

    const challenge = await instanceA.issue('u1');

    await expect(instanceB.consume('u1', challenge)).resolves.toBe(false);
  });
});

describe('MfaChallengeStore — Redis mode (shared across instances)', () => {
  const clients = [];

  const makeClient = () => {
    const client = new Redis({
      port: REDIS_PORT,
      host: '127.0.0.1',
      maxRetriesPerRequest: 1,
      retryStrategy: () => null,
    });
    clients.push(client);
    return client;
  };

  const makeStore = (client, ttlSeconds) =>
    new MfaChallengeStore({
      mode: 'redis',
      client,
      ...(ttlSeconds ? { ttlSeconds } : {}),
    });

  beforeAll(async () => {
    if (redisUp) await probe.flushdb();
  });

  beforeEach(async () => {
    if (redisUp) await probe.flushdb();
  });

  afterAll(async () => {
    await Promise.all(clients.map((c) => c.quit().catch(() => {})));
  });

  it('issues with a TTL and consumes exactly once', async (ctx) => {
    if (!redisUp) ctx.skip();
    const store = makeStore(makeClient());
    const challenge = await store.issue('u1');
    expect(challenge).toMatch(/^[a-f0-9]{64}$/);

    const ttl = await probe.ttl('mfa:challenge:u1');
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(5 * 60);

    await expect(store.consume('u1', challenge)).resolves.toBe(true);
    await expect(store.consume('u1', challenge)).resolves.toBe(false);
    expect(await probe.exists('mfa:challenge:u1')).toBe(0);
  });

  it('a wrong value does not burn the challenge; correct value still passes', async (ctx) => {
    if (!redisUp) ctx.skip();
    const store = makeStore(makeClient());
    const challenge = await store.issue('u1');

    await expect(store.consume('u1', 'a'.repeat(64))).resolves.toBe(false);
    expect(await probe.exists('mfa:challenge:u1')).toBe(1);
    await expect(store.consume('u1', challenge)).resolves.toBe(true);
  });

  it('consumption is atomic under concurrent same-value attempts', async (ctx) => {
    if (!redisUp) ctx.skip();
    const store = makeStore(makeClient());
    const challenge = await store.issue('u1');

    const results = await Promise.all(
      Array.from({ length: 12 }, () => store.consume('u1', challenge)),
    );

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await probe.exists('mfa:challenge:u1')).toBe(0);
  });

  it('challenges issued on one instance verify on another and replay nowhere', async (ctx) => {
    if (!redisUp) ctx.skip();
    // Two independent connections model two backend instances sharing Redis.
    const instanceA = makeStore(makeClient());
    const instanceB = makeStore(makeClient());

    const challenge = await instanceA.issue('u1');

    // Cross-instance consumption: instance B can verify a challenge from A.
    await expect(instanceB.consume('u1', challenge)).resolves.toBe(true);
    // Replay on either instance fails.
    await expect(instanceB.consume('u1', challenge)).resolves.toBe(false);
    await expect(instanceA.consume('u1', challenge)).resolves.toBe(false);
  });

  it('concurrent cross-instance consumption yields at most one success', async (ctx) => {
    if (!redisUp) ctx.skip();
    const instanceA = makeStore(makeClient());
    const instanceB = makeStore(makeClient());

    const challenge = await instanceA.issue('u1');
    const results = await Promise.all([
      instanceA.consume('u1', challenge),
      instanceB.consume('u1', challenge),
      instanceA.consume('u1', challenge),
      instanceB.consume('u1', challenge),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('expires challenges server-side via Redis TTL', async (ctx) => {
    if (!redisUp) ctx.skip();
    const store = makeStore(makeClient(), 1);
    const challenge = await store.issue('u1');

    await new Promise((r) => setTimeout(r, 1100));

    await expect(store.consume('u1', challenge)).resolves.toBe(false);
  });

  it('fails closed when Redis is unavailable: issue 503, consume denies', async () => {
    const failing = {
      set: async () => {
        throw new Error('Connection closed');
      },
      get: async () => {
        throw new Error('Connection closed');
      },
      del: async () => {
        throw new Error('Connection closed');
      },
    };
    const store = makeStore(failing);

    await expect(store.issue('u1')).rejects.toMatchObject({
      statusCode: 503,
    });
    // Consumption fails closed — never a memory fallback.
    await expect(store.consume('u1', 'x'.repeat(64))).resolves.toBe(false);
  });
});

describe('MfaChallengeStore — factory policy (fail-closed, no silent fallback)', () => {
  it('returns a memory store when Redis is not enabled (single-instance dev)', () => {
    factoryState.redisConfig.enabled = false;

    const store = MfaChallengeStore.create();
    expect(store.mode).toBe('memory');
  });

  it('throws 503 when Redis is enabled but the client is unavailable', () => {
    factoryState.redisConfig.enabled = true;
    factoryState.redisClient.value = null;

    expect(() => MfaChallengeStore.create()).toThrowError(
      expect.objectContaining({ statusCode: 503 }),
    );
  });

  it('uses the shared Redis client when enabled and available', () => {
    factoryState.redisConfig.enabled = true;
    factoryState.redisClient.value = { fake: true };

    const store = MfaChallengeStore.create();
    expect(store.mode).toBe('redis');
    expect(store.redis).toBe(factoryState.redisClient.value);
  });
});
