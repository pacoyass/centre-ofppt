import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

/**
 * The API's Sentry redaction, guarded at the source.
 *
 * `instrument.js` configures Sentry and its `beforeSend` is the only thing
 * between a caught request error and a third party receiving the cookies, the
 * bearer token, the internal action secret and the request body that produced
 * it. Nothing else exercises it: the redaction suites that exist
 * (`logger.test.js`, `logger-serialization.test.js`, `request-id-p2.test.js`)
 * cover the Winston transport, which is a different mechanism with a different
 * key list.
 *
 * ## Why this guard is kept now that a behavioural suite exists
 *
 * The hook used to live inside `index.js`, which binds a port and needs roughly
 * ten modules stubbed before it can be imported, so this could only ever assert
 * that the statements were present. It now lives in `instrument.js` -- three
 * imports, no application code -- and `sentry-instrument.test.js` calls the real
 * `beforeSend` against a synthetic event.
 *
 * This file still earns its place: it catches deletion or reordering of the
 * wiring itself, which a behavioural test only notices if it happens to exercise
 * the same field. The two together are the point -- one asserts the statements
 * exist, the other that they behave.
 */
const SRC = path.resolve(import.meta.dirname, '..');
const INSTRUMENT = path.join(SRC, 'instrument.js');

const source = () => fs.readFileSync(INSTRUMENT, 'utf8');

/**
 * The `beforeSend` hook, from its signature to the close of `Sentry.init`.
 *
 * It is the last key in the options object, so the first `\n});` after it ends
 * the call. Slicing this way keeps the assertions below inside the hook rather
 * than matching the same words anywhere in the file.
 */
const beforeSendHook = () => {
  const text = source();
  const start = text.indexOf('beforeSend(event) {');
  expect(
    start,
    'instrument.js must still define a beforeSend hook',
  ).toBeGreaterThan(-1);

  const end = text.indexOf('\n});', start);
  expect(end, 'the hook must sit inside Sentry.init').toBeGreaterThan(start);

  return text.slice(start, end);
};

/** Headers whose value is a credential the API accepts. */
const CREDENTIAL_HEADERS = ['authorization', 'x-action-secret', 'x-csrf-token'];

/**
 * The signed client identity added in Turn 333.
 *
 * Not credentials: `x-client-ip` is the caller's address in clear, which is
 * personal data. `sendDefaultPii: false` states this process does not send any,
 * so the header must be removed or that statement is false on every event.
 */
const IDENTITY_HEADERS = [
  'x-client-ip',
  'x-client-ip-signature',
  'x-client-ip-issued-at',
];

/**
 * The request header that repeats what `request.cookies` holds.
 *
 * Deleting the `request.cookies` object does **not** delete this: the header is a
 * separate field and `httpRequestToRequestData` attaches it. The SDK's own
 * filtering matches cookie *names* against a snippet list, so a cookie whose name
 * contains no sensitive term (`g_state`) travels in clear - this is the deletion
 * that closes that path.
 *
 * `set-cookie` is NOT in this list: it is a *response* header and a request never
 * carries it. Deleting it here was a no-op that read like protection. It is
 * asserted on the response context below instead.
 */
const COOKIE_HEADERS = ['cookie'];

/** Either `headers.name` or `headers['name']` is a valid deletion. */
const deletesHeader = (hook, header) =>
  hook.includes(`delete event.request.headers.${header};`) ||
  hook.includes(`delete event.request.headers['${header}'];`) ||
  hook.includes(`delete event.request.headers["${header}"];`);

describe('the API redacts before an event leaves the process', () => {
  it('is registered on Sentry.init, not merely defined', () => {
    const text = source();
    const initStart = text.indexOf('Sentry.init({');
    expect(initStart).toBeGreaterThan(-1);

    const initEnd = text.indexOf('\n});', initStart);
    expect(text.slice(initStart, initEnd)).toContain('beforeSend(event) {');
  });

  it('deletes every cookie, without naming which', () => {
    // The session cookies are `refreshToken`, `accessToken`, `ps-anon-id` and
    // `ps-csrf-token`. Deleting the container covers all of them and keeps
    // working when another is added, which naming them one by one would not.
    expect(beforeSendHook()).toContain('delete event.request.cookies;');
  });

  it.each(CREDENTIAL_HEADERS)('deletes the %s header', (header) => {
    // Either spelling is a valid deletion, and which one is used is a
    // formatting choice: a hyphen needs brackets, `authorization` does not.
    // Asserting the deletion rather than the syntax keeps this from failing the
    // day someone reformats the file.
    expect(
      deletesHeader(beforeSendHook(), header),
      `${header} must be deleted`,
    ).toBe(true);
  });

  it.each(IDENTITY_HEADERS)('deletes the %s header', (header) => {
    // The caller's address in clear is personal data. `sendDefaultPii: false`
    // above is a promise that no event carries it.
    expect(
      deletesHeader(beforeSendHook(), header),
      `${header} must be deleted`,
    ).toBe(true);
  });

  it.each(COOKIE_HEADERS)('deletes the %s header', (header) => {
    // Deleting `event.request.cookies` alone left this path open, which is how
    // cookie values reached a real event even though the object was removed.
    expect(
      deletesHeader(beforeSendHook(), header),
      `${header} must be deleted`,
    ).toBe(true);
  });

  it('clears the response context, which is a separate object', () => {
    // `Event` has no `response` field (`event.d.ts` exposes `request` and
    // `contexts` only), so response data lives under `contexts.response` with its
    // own `headers` and its own `cookies`. A source guard is all that fits here:
    // the hook lives inside `index.js`, which needs a stubbed environment to
    // import. The frontend configs cover the same behaviour by execution.
    const hook = beforeSendHook();

    expect(hook).toContain('event.contexts');
    expect(hook).toContain('delete response.cookies;');
    expect(hook).toContain("delete response.headers['set-cookie'];");
    expect(hook).toContain('delete response.headers.cookie;');
  });

  it('is a no-op-free shape: set-cookie is not deleted from request headers', () => {
    // A request never carries `set-cookie`. Leaving that line in read as coverage
    // while protecting nothing, so it is asserted absent rather than ignored.
    const hook = beforeSendHook();

    expect(hook).not.toContain("event.request.headers['set-cookie']");
  });

  it('replaces the request body instead of uploading it', () => {
    // A body can carry a password, a reset token or a temporary credential.
    expect(beforeSendHook()).toContain("event.request.data = '[REDACTED]';");
  });

  it('returns the event, so the hook is a transform and not a drop', () => {
    expect(beforeSendHook()).toContain('return event;');
  });

  it('refuses default PII at init', () => {
    // Without this the SDK attaches cookies, headers and the remote address on
    // its own, before the hook above ever runs.
    const text = source();
    const initStart = text.indexOf('Sentry.init({');
    const initEnd = text.indexOf('\n});', initStart);

    expect(text.slice(initStart, initEnd)).toContain('sendDefaultPii: false');
  });
});

describe('the redaction is what the guard depends on', () => {
  it('would notice a deleted hook', () => {
    // Proves the extraction is load-bearing: with the hook gone, the slice that
    // every assertion above reads would be empty and the first one would fail.
    const text = source().replace(
      /beforeSend\(event\) \{[\s\S]*?\n {2}\},/,
      '',
    );
    const start = text.indexOf('beforeSend(event) {');

    expect(start).toBe(-1);
  });
});

describe('the guard itself', () => {
  it('reads the real file', () => {
    // A guard that silently reads nothing passes for the wrong reason.
    expect(source().length).toBeGreaterThan(1000);
    vi.resetModules();
  });
});

/**
 * The environment tag.
 *
 * `@sentry/core` ships `DEFAULT_ENVIRONMENT = "production"`
 * (`build/esm/constants.js`) and applies it in `utils/prepareEvent.js`:
 * `event.environment = event.environment || environment || DEFAULT_ENVIRONMENT`.
 * With no `environment` option the API therefore reported itself as production
 * from a development process - observed in a real event, not theorised.
 *
 * Source guard rather than execution, for the reason recorded on the redaction
 * guard above: `index.js` binds a port and needs roughly ten modules stubbed
 * before it can be imported. This asserts the option is present and wired to the
 * validated config; that it reaches the SDK is the SDK's own contract.
 */
describe('the Sentry environment is stated explicitly', () => {
  const initOptions = () => {
    const text = source();
    const start = text.indexOf('Sentry.init({');
    expect(start, 'instrument.js must still call Sentry.init').toBeGreaterThan(
      -1,
    );

    const end = text.indexOf('\n});', start);
    expect(end, 'the options block must close').toBeGreaterThan(start);

    return text.slice(start, end);
  };

  it('passes the validated config, not the raw variable', () => {
    // `config.env` is the Zod-validated `NODE_ENV` (`core/config/index.js:205`),
    // so it cannot be undefined the way a raw lookup could.
    expect(initOptions()).toContain('environment: config.env');
  });

  it('does not fall back to the raw process variable', () => {
    // Reading `process.env.NODE_ENV` here would bypass the schema that this file
    // depends on elsewhere, and would be `undefined` under any runner that does
    // not set it - which the SDK treats as "use the default".
    expect(initOptions()).not.toContain('environment: process.env.NODE_ENV');
  });

  it('does not hard-code an environment', () => {
    // A literal would silently win over `config.env` if both ever appeared.
    expect(initOptions()).not.toMatch(/environment:\s*['"]/);
  });
});
