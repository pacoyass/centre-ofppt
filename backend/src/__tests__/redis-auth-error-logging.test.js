import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * How the shared Redis client reports a credentials failure.
 *
 * `NOAUTH`/`WRONGPASS` fail identically on every attempt, so retrying is right
 * and the retry loop stays exactly as it was - `redis-recovery.test.js` pins that
 * `retryStrategy` never returns null. What is not right is one `warn` per
 * attempt: at the configured backoff that is a line every couple of seconds
 * forever, which turns a one-line configuration mistake into a flood that
 * buries everything else and reads like a mysterious outage.
 *
 * The client is a fake `ioredis` here, so this suite needs no Redis and no
 * server: it registers the handlers the module installs and dispatches events
 * into them directly.
 */
const state = vi.hoisted(() => ({ handlers: {} }));

vi.mock('ioredis', () => ({
  default: class FakeRedis {
    constructor() {
      this.status = 'connecting';
      this.options = { retryStrategy: () => 100 };
    }

    on(event, handler) {
      state.handlers[event] = handler;
      return this;
    }

    quit() {
      return Promise.resolve();
    }

    disconnect() {}
  },
}));

// Redis enabled through a URL, exactly as the project's `.env` does it.
vi.mock('../core/config/index.js', () => ({
  config: {
    redis: {
      enabled: true,
      required: false,
      url: 'redis://:local-development-only@127.0.0.1:6379',
      host: '127.0.0.1',
      port: 6379,
      password: undefined,
    },
  },
}));

vi.mock('../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

/**
 * Loads the module fresh, so the once-per-episode latch starts clear, and
 * returns the logger instance that load installed.
 */
async function boot() {
  vi.resetModules();
  const mod = await import('../core/config/redis.js');
  const { logger } = await import('../core/utils/logger.js');
  mod.getRedisClient();
  return { logger };
}

beforeEach(() => {
  // `resetModules` clears the module-level latch, but the mocked logger is one
  // object shared by every load, so its call counts have to be cleared too or
  // each test inherits the previous one's calls.
  vi.clearAllMocks();
  state.handlers = {};
});

describe('a credentials failure is reported once per episode', () => {
  it('logs the first NOAUTH and drops the repeats', async () => {
    const { logger } = await boot();

    for (let attempt = 0; attempt < 5; attempt += 1) {
      state.handlers.error(new Error('NOAUTH Authentication required.'));
    }

    expect(logger.error).toHaveBeenCalledTimes(1);
    // Not routed through the per-attempt warning path at all.
    expect(logger.warn).not.toHaveBeenCalled();

    const [message] = logger.error.mock.calls[0];
    expect(message).toMatch(/Authentication failed/);
    // The message has to say what to change, or the operator sees a flood with
    // no next step.
    expect(message).toMatch(/REDIS_URL/);
    expect(message).toMatch(/ignored while REDIS_URL is set/);
  });

  it('treats a wrong password the same way', async () => {
    const { logger } = await boot();

    state.handlers.error(
      new Error(
        'WRONGPASS invalid username-password pair or user is disabled.',
      ),
    );
    state.handlers.error(
      new Error(
        'WRONGPASS invalid username-password pair or user is disabled.',
      ),
    );

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('never puts the password in the log line', async () => {
    const { logger } = await boot();

    state.handlers.error(new Error('NOAUTH Authentication required.'));

    const logged = JSON.stringify([
      logger.error.mock.calls,
      logger.warn.mock.calls,
      logger.info.mock.calls,
    ]);
    expect(logged).not.toContain('local-development-only');
  });
});

describe('an outage is reported once per episode too', () => {
  it('logs the first unreachable error and drops the retries', async () => {
    const { logger } = await boot();

    // The retry strategy is capped at five seconds, so an outage produced a line
    // a second - measured at 32 lines in 35 seconds - which crowds out every
    // other message the process has to give. The first line already said it.
    for (let attempt = 0; attempt < 20; attempt += 1) {
      state.handlers.error(new Error('connect ECONNREFUSED 127.0.0.1:6379'));
    }

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('[Redis] Unreachable'),
    );
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('reports a later outage again after a working connection', async () => {
    const { logger } = await boot();

    state.handlers.error(new Error('connect ECONNREFUSED 127.0.0.1:6379'));
    expect(logger.warn).toHaveBeenCalledTimes(1);

    state.handlers.ready();

    state.handlers.error(new Error('connect ECONNREFUSED 127.0.0.1:6379'));
    expect(logger.warn).toHaveBeenCalledTimes(2);
    state.handlers.error(new Error('connect ECONNREFUSED 127.0.0.1:6379'));
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it('keeps logging an unrecognised error every time, because each is distinct', async () => {
    const { logger } = await boot();

    // Not an outage and not a credential problem, so the latch must not hide it:
    // a problem the loop cannot explain is exactly what an operator needs to see
    // repeatedly until it is fixed.
    state.handlers.error(
      new Error('READONLY You cannot write against a read only replica'),
    );
    state.handlers.error(
      new Error('READONLY You cannot write against a read only replica'),
    );

    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});

describe('a recovered connection re-arms both episodes', () => {
  it('reports a credentials failure again after a working connection', async () => {
    const { logger } = await boot();

    state.handlers.error(new Error('NOAUTH Authentication required.'));
    expect(logger.error).toHaveBeenCalledTimes(1);

    // Recovering ends the episode...
    state.handlers.ready();
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining('[Redis] Ready'),
    );

    // ...so credentials failing again is a new problem, not a repeat.
    state.handlers.error(new Error('NOAUTH Authentication required.'));
    expect(logger.error).toHaveBeenCalledTimes(2);

    // And it is still only once for that new episode.
    state.handlers.error(new Error('NOAUTH Authentication required.'));
    expect(logger.error).toHaveBeenCalledTimes(2);
  });
});
