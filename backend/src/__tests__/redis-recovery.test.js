import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../core/config/index.js', () => ({
  config: {
    redis: {
      enabled: true,
      required: true,
      url: 'redis://127.0.0.1:6399',
      host: '127.0.0.1',
      port: 6399,
      password: undefined,
    },
  },
}));

vi.mock('../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { Redis } from 'ioredis';
import {
  closeRedisClient,
  getRedisClient,
  isRedisAvailable,
} from '../core/config/redis.js';

// Disposable Redis on :6399 (docker run --rm -p 6399:6379 redis:7-alpine).
// When it is not running, tests that need a live server skip cleanly so the
// suite still passes on machines without docker (mirroring
// mfa-challenge-store.test.js conventions).
async function redisUp() {
  try {
    const probe = new Redis('redis://127.0.0.1:6399', {
      lazyConnect: true,
      retryStrategy: () => null,
      maxRetriesPerRequest: 1,
    });
    probe.on('error', () => {});
    await probe.connect();
    await probe.ping();
    probe.disconnect();
    return true;
  } catch {
    return false;
  }
}

// Probe once at module scope: it.skipIf needs a boolean, not a function.
const upstream = await redisUp();

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(async () => {
  await closeRedisClient();
});

describe('shared Redis client lifecycle (post-fix semantics)', () => {
  it('returns null and never touches ioredis when redis is not enabled', async () => {
    vi.resetModules();
    vi.doMock('../core/config/index.js', () => ({
      config: {
        redis: {
          enabled: false,
          required: false,
          url: null,
          host: '127.0.0.1',
          port: 6379,
          password: undefined,
        },
      },
    }));
    vi.doMock('../core/utils/logger.js', () => ({
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    }));
    const mod = await import('../core/config/redis.js');
    expect(mod.getRedisClient()).toBeNull();
    expect(mod.isRedisAvailable()).toBe(false);
    await expect(mod.closeRedisClient()).resolves.toBeUndefined();
    vi.doUnmock('../core/config/index.js');
    vi.resetModules();
  });

  it('creates exactly one client (singleton identity across calls)', async () => {
    const a = getRedisClient();
    const b = getRedisClient();
    expect(a).toBe(b);
    expect(a).toBeInstanceOf(Redis);
  });

  it.skipIf(!upstream)(
    'becomes ready and isRedisAvailable() flips true',
    async () => {
      const client = getRedisClient();
      await vi.waitFor(
        () => {
          expect(client.status).toBe('ready');
          expect(isRedisAvailable()).toBe(true);
        },
        { timeout: 10000, interval: 100 },
      );
    },
  );

  it.skipIf(!upstream)(
    'recovers automatically after a temporary disconnection (CLIENT KILL)',
    async () => {
      const client = getRedisClient();
      await vi.waitFor(() => expect(client.status).toBe('ready'), {
        timeout: 10000,
        interval: 100,
      });

      const killer = new Redis('redis://127.0.0.1:6399');
      killer.on('error', () => {});
      const clientId = await client.call('CLIENT', 'ID');
      // The 'close' event fires deterministically when the server drops the
      // connection — polling for a transient non-ready status would race the
      // immediate reconnect (retryStrategy times===1 → 0ms delay).
      const closed = new Promise((resolve) => client.once('close', resolve));
      const killed = await killer.call(
        'CLIENT',
        'KILL',
        'ID',
        String(clientId),
      );
      expect(Number(killed)).toBe(1);
      killer.disconnect();

      // Connection dropped: the client must NOT land in the terminal 'end'
      // status the pre-fix retryStrategy could reach, and readiness must
      // reflect the outage immediately after the close.
      await closed;
      expect(client.status).not.toBe('end');
      expect(isRedisAvailable()).toBe(false);

      // retryStrategy keeps firing: the same client object must come back.
      await vi.waitFor(() => expect(client.status).toBe('ready'), {
        timeout: 20000,
        interval: 100,
      });
      expect(isRedisAvailable()).toBe(true);
      const pong = await client.ping();
      expect(pong).toBe('PONG');
    },
  );

  it('retryStrategy never returns null (no terminal end state by design)', () => {
    const client = getRedisClient();
    for (let times = 1; times <= 50; times++) {
      const delay = client.options.retryStrategy(times);
      expect(delay).not.toBeNull();
      expect(delay).toBeGreaterThanOrEqual(0);
      expect(delay).toBeLessThanOrEqual(5000);
    }
  });

  it('does not log misleading memory-fallback messages', async () => {
    const { logger } = await import('../core/utils/logger.js');
    const client = getRedisClient();
    await vi
      .waitFor(() => expect(client.status).not.toBe('connecting'), {
        timeout: 10000,
        interval: 100,
      })
      .catch(() => {});
    const allMessages = JSON.stringify([
      logger.warn.mock.calls,
      logger.error.mock.calls,
      logger.info.mock.calls,
    ]);
    expect(allMessages).not.toContain('falling back to memory store');
    expect(allMessages).not.toContain('will use memory store');
  });

  it('dead endpoint at first touch must not end up in terminal end status', async () => {
    vi.resetModules();
    vi.doMock('../core/config/index.js', () => ({
      config: {
        redis: {
          enabled: true,
          required: true,
          url: 'redis://127.0.0.1:6397',
          host: '127.0.0.1',
          port: 6397,
          password: undefined,
        },
      },
    }));
    vi.doMock('../core/utils/logger.js', () => ({
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    }));
    const mod = await import('../core/config/redis.js');

    const client = mod.getRedisClient();
    await vi.waitFor(
      () => {
        // Retries are in progress (reconnecting/waiting) — and crucially
        // the client is NOT in the unrecoverable 'end' state, which was
        // the production blocker.
        expect(['end']).not.toContain(client.status);
      },
      { timeout: 8000, interval: 100 },
    );
    expect(client.status).not.toBe('end');
    expect(mod.isRedisAvailable()).toBe(false);
    vi.doUnmock('../core/config/index.js');
    vi.resetModules();
  });
});
