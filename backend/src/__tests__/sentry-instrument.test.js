import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

/**
 * The API's Sentry initialisation, exercised rather than read.
 *
 * This suite only became possible when the `Sentry.init` call moved out of
 * `index.js` into `instrument.js`. While it lived in `index.js`, importing it
 * meant binding a port and stubbing roughly ten modules, so the redaction hook
 * could only be guarded as source text -- `sentry-redaction.test.js` still does
 * that, deliberately. `instrument.js` has three imports and no application code,
 * so the real options object and the real `beforeSend` can be called here.
 *
 * The two suites answer different questions. That one asks "are the statements
 * still there"; this one asks "do they do what they say".
 */
const sentry = vi.hoisted(() => ({
  init: vi.fn(),
  captureException: vi.fn(),
  setupExpressErrorHandler: vi.fn(),
}));

vi.mock('@sentry/node', () => sentry);
vi.mock('@sentry/profiling-node', () => ({
  nodeProfilingIntegration: () => ({ name: 'ProfilingIntegration' }),
}));

/** Imports the module freshly and returns the options it handed to `init`. */
async function initOptions() {
  vi.resetModules();
  sentry.init.mockClear();

  await import('../instrument.js');

  expect(sentry.init).toHaveBeenCalledTimes(1);
  return sentry.init.mock.calls[0][0];
}

/** A request carrying every value the hook exists to remove, plus safe ones. */
const SECRET = 'SECRET-CANARY';

const sensitiveEvent = () => ({
  request: {
    cookies: { accessToken: 'a', refreshToken: 'r' },
    headers: {
      authorization: `Bearer ${SECRET}`,
      'x-action-secret': SECRET,
      'x-csrf-token': SECRET,
      cookie: `accessToken=${SECRET}`,
      'x-client-ip': SECRET,
      'x-client-ip-signature': SECRET,
      'x-client-ip-issued-at': SECRET,
      // Kept: these describe the client, not the account.
      'user-agent': 'Mozilla/5.0 (test)',
      accept: 'application/json',
    },
    data: { password: SECRET },
  },
  contexts: {
    response: {
      status_code: 500,
      cookies: [['ps-csrf-token', SECRET]],
      headers: {
        'set-cookie': `refreshToken=${SECRET}`,
        cookie: `refreshToken=${SECRET}`,
        // Kept: an ordinary response header says nothing about an account.
        'content-type': 'application/json',
      },
    },
  },
});

const REQUEST_HEADERS_REMOVED = [
  'authorization',
  'x-action-secret',
  'x-csrf-token',
  'cookie',
  'x-client-ip',
  'x-client-ip-signature',
  'x-client-ip-issued-at',
];

describe('what the API tells Sentry about itself', () => {
  it('states the environment from the validated config, not the raw variable', async () => {
    const options = await initOptions();

    // `config.env` is the Zod-parsed `NODE_ENV` (`core/config/index.js`). Without
    // this option the SDK falls back to `production` (`@sentry/core`
    // `constants.js`), which is how development events were once filed.
    expect(options.environment).toBe(process.env.NODE_ENV);
    expect(options.environment).toBeDefined();
    expect(options.environment).not.toBe('');
  });

  it('sends no personal data by default', async () => {
    const options = await initOptions();

    // The hook below relies on this: the comments say the address is withheld
    // because this option promises no personal data.
    expect(options.sendDefaultPii).toBe(false);
  });

  it('turns on the pieces the deployment expects', async () => {
    const options = await initOptions();

    expect(typeof options.dsn).toBe('string');
    expect(options.enableLogs).toBe(true);
    expect(options.integrations).toHaveLength(1);
    expect(options.integrations[0]).toEqual({ name: 'ProfilingIntegration' });
    expect(options.tracesSampleRate).toBeGreaterThan(0);
    expect(options.tracesSampleRate).toBeLessThanOrEqual(1);
    expect(options.profilesSampleRate).toBeGreaterThan(0);
    expect(options.profilesSampleRate).toBeLessThanOrEqual(1);
  });
});

describe('the redaction hook, called for real', () => {
  it('removes every credential-shaped field from the request', async () => {
    const { beforeSend } = await initOptions();

    const event = beforeSend(sensitiveEvent());

    expect(event.request.cookies).toBeUndefined();
    for (const header of REQUEST_HEADERS_REMOVED) {
      expect(
        event.request.headers[header],
        `${header} must not survive`,
      ).toBeUndefined();
    }
  });

  it('replaces the body instead of forwarding it', async () => {
    const { beforeSend } = await initOptions();

    const event = beforeSend(sensitiveEvent());

    expect(event.request.data).toBe('[REDACTED]');
  });

  it('clears the response context, which is a different object', async () => {
    const { beforeSend } = await initOptions();

    const event = beforeSend(sensitiveEvent());

    // `Event` has no `response` field; response data lives under
    // `contexts.response` with its own cookies and headers, so deleting anything
    // on `event.request` could never reach it.
    expect(event.contexts.response.cookies).toBeUndefined();
    expect(event.contexts.response.headers['set-cookie']).toBeUndefined();
    expect(event.contexts.response.headers.cookie).toBeUndefined();
  });

  it('keeps what does not describe an account, and returns the event', async () => {
    const { beforeSend } = await initOptions();

    const event = beforeSend(sensitiveEvent());

    // A hook that returned undefined, or emptied the event, would be a silent
    // outage of error reporting rather than a redaction.
    expect(event).toBeDefined();
    expect(event.request.headers['user-agent']).toBe('Mozilla/5.0 (test)');
    expect(event.request.headers.accept).toBe('application/json');
    expect(event.contexts.response.headers['content-type']).toBe(
      'application/json',
    );
    expect(event.contexts.response.status_code).toBe(500);
  });

  it('leaves no canary anywhere in what would be sent', async () => {
    const { beforeSend } = await initOptions();

    // The whole-object check: a field added to the fixture later cannot pass by
    // being overlooked, because it is searched for in the serialised result.
    const serialised = JSON.stringify(beforeSend(sensitiveEvent()));

    expect(serialised).not.toContain(SECRET);
  });

  it('survives an event with no request and no response', async () => {
    const { beforeSend } = await initOptions();

    // Capture paths exist that carry neither, and a hook that throws would drop
    // the event entirely.
    expect(() => beforeSend({ event_id: 'x' })).not.toThrow();
    expect(beforeSend({ event_id: 'x' })).toEqual({ event_id: 'x' });
  });
});

describe('the module stays importable before the application graph', () => {
  it('imports nothing from the application except config', () => {
    // This is the property the whole `--import` arrangement rests on. Importing
    // express, Prisma or the route tree here would evaluate them before
    // `Sentry.init` and bring `missing_instrumentation: express` straight back.
    const source = fs.readFileSync(
      path.resolve(import.meta.dirname, '../instrument.js'),
      'utf8',
    );
    const imports = [...source.matchAll(/^import .* from '([^']+)';$/gm)].map(
      (match) => match[1],
    );

    expect(imports.sort()).toEqual([
      './core/config/index.js',
      '@sentry/node',
      '@sentry/profiling-node',
    ]);
  });
});
