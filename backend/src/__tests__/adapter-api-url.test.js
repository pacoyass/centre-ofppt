import { describe, expect, it } from 'vitest';

import { resolveAdapterApiUrl } from '../core/config/adapter-api-url.js';

/**
 * The adapter's callback origin.
 *
 * This value is the reason the first real end-to-end attempt produced a run that
 * died with `ADAPTER_NOT_CONFIGURED`: it was documented only under the adapter's
 * own heading in `.env.example`, with the wrong port (3001 while `PORT` is 5000),
 * and the backend process therefore never had it. The properties pinned here are
 * the ones that decide whether that can silently happen again:
 *
 *   1. outside production a missing value resolves to the **loopback of the port
 *      this process binds** — correct by construction, not guessed;
 *   2. in production, with the feature enabled, a missing value refuses the boot
 *      instead of letting a teacher discover it at the Test button;
 *   3. a value that is not an origin is refused, because the adapter appends
 *      `/api/packet-tracer/...` itself and a wrong base 404s on every call.
 */

const DEV = (overrides = {}) =>
  resolveAdapterApiUrl({
    value: undefined,
    nodeEnv: 'development',
    port: 5000,
    enabled: true,
    ...overrides,
  });

describe('the development default', () => {
  it('derives the loopback of the port this process binds', () => {
    expect(DEV()).toEqual({
      apiUrl: 'http://127.0.0.1:5000',
      source: 'development-default',
    });
  });

  it('follows PORT rather than a hardcoded number', () => {
    expect(DEV({ port: 5001 }).apiUrl).toBe('http://127.0.0.1:5001');
  });

  it('applies whether or not the adapter is configured', () => {
    // Outside production the default is harmless and makes a fresh checkout run.
    expect(DEV({ enabled: false }).apiUrl).toBe('http://127.0.0.1:5000');
  });

  it('applies in test as well, so a suite never needs the variable', () => {
    expect(DEV({ nodeEnv: 'test' }).source).toBe('development-default');
  });
});

describe('a configured value', () => {
  it('is accepted as-is when it is already an origin', () => {
    expect(DEV({ value: 'https://topos.example' })).toEqual({
      apiUrl: 'https://topos.example',
      source: 'env',
    });
  });

  it('strips a trailing slash, because it is the same origin', () => {
    expect(DEV({ value: 'http://127.0.0.1:5000/' }).apiUrl).toBe(
      'http://127.0.0.1:5000',
    );
  });

  it('trims surrounding whitespace', () => {
    expect(DEV({ value: '  http://127.0.0.1:5000  ' }).apiUrl).toBe(
      'http://127.0.0.1:5000',
    );
  });

  it('normalises the origin (case and default port)', () => {
    expect(DEV({ value: 'HTTP://LOCALHOST:80' }).apiUrl).toBe(
      'http://localhost',
    );
  });

  it('is required in production when the adapter is configured', () => {
    expect(() =>
      DEV({ value: '', nodeEnv: 'production', enabled: true }),
    ).toThrow(/PACKET_TRACER_API_URL is required in production/);
  });

  it('is not required in production when the feature is not configured', () => {
    // A deployment that does not run Packet Tracer must not be forced to set an
    // origin for a feature it does not use.
    expect(
      DEV({ value: undefined, nodeEnv: 'production', enabled: false }),
    ).toEqual({
      apiUrl: 'http://127.0.0.1:5000',
      source: 'development-default',
    });
  });

  it('is accepted in production when provided', () => {
    expect(
      DEV({ value: 'https://topos.example', nodeEnv: 'production' }).apiUrl,
    ).toBe('https://topos.example');
  });
});

describe('values that are not an origin are refused', () => {
  const expectRejected = (value, pattern) => {
    expect(() => DEV({ value })).toThrow(pattern);
  };

  it('rejects a value with no scheme, and suggests the fix', () => {
    // `new URL('localhost:5000')` parses `localhost:` as a scheme rather than
    // throwing, so the check is explicit — and the message names the value the
    // operator probably meant.
    expectRejected('localhost:5000', /absolute URL including its scheme/);
    expect(() => DEV({ value: 'localhost:5000' })).toThrow(
      /did you mean "http:\/\/localhost:5000"/,
    );
  });

  it('rejects a non-http scheme', () => {
    expectRejected('ftp://127.0.0.1:5000', /must use http:\/\/ or https:\/\//);
  });

  it('rejects credentials in the URL', () => {
    // A secret in a URL ends up in process listings and logs, and the adapter
    // already has a dedicated credential.
    expectRejected(
      'http://user:pass@127.0.0.1:5000',
      /must not contain credentials/,
    );
  });

  it('rejects the /api prefix with a targeted message', () => {
    expectRejected('http://127.0.0.1:5000/api', /without the \/api prefix/);
    // The suggestion it prints is the usable value.
    expect(() => DEV({ value: 'http://127.0.0.1:5000/api' })).toThrow(
      /Use "http:\/\/127\.0\.0\.1:5000" instead/,
    );
  });

  it('rejects any other path', () => {
    expectRejected('http://127.0.0.1:5000/backend', /must be an origin only/);
  });

  it('rejects a query string', () => {
    expectRejected('http://127.0.0.1:5000?x=1', /must be an origin only/);
  });

  it('rejects a fragment', () => {
    expectRejected('http://127.0.0.1:5000#x', /must be an origin only/);
  });

  it('rejects a non-string, which is a caller bug rather than "absent"', () => {
    expect(() => DEV({ value: 42 })).toThrow(/must be a string when provided/);
  });

  it('never echoes a credential it refuses', () => {
    const secret = 'super-secret-value';
    const error = (() => {
      try {
        DEV({ value: `http://${secret}:${secret}@127.0.0.1:5000` });
      } catch (thrown) {
        return thrown;
      }
      throw new Error('expected a rejection');
    })();

    expect(error.message).not.toContain(secret);
  });
});
