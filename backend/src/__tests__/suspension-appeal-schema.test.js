import { describe, expect, it } from 'vitest';
import {
  suspensionAppealGrantSchema,
  suspensionAppealTokenSchema,
} from '../modules/auth/schemas/suspension-appeal.schemas.js';

/**
 * The appeal-link schemas against the shape `validate()` actually parses.
 *
 * `validate()` parses the **whole request** as one object — `{ body, query,
 * params }` — so every schema must tolerate all three keys. The first version of
 * these schemas used `z.strictObject` at the top level, which rejected `query`
 * and `params` as unrecognized and made the endpoints answer
 * `VALIDATION_FAILED` with `Unrecognized keys: "query", "params"` for every
 * request, before the controller ran.
 *
 * That failure was invisible to the controller and rate-limit tests because they
 * never went through `validate()` — they called the controller directly or
 * mocked the middleware. The request shape is therefore what these tests pin:
 * parsing a realistic full request must succeed.
 *
 * Strictness on the body itself is asserted too, so the fix cannot have been
 * "make everything permissive".
 */
const fullRequest = (body) => ({ body, query: {}, params: {} });

describe('the appeal-token schema accepts the real request shape', () => {
  it('parses a body alongside the query and params that validate() always adds', () => {
    const parsed = suspensionAppealTokenSchema.parse(
      fullRequest({ token: 'opaque-mail-token' }),
    );
    expect(parsed.body.token).toBe('opaque-mail-token');
  });

  it('parses when query and params carry values, not just empty objects', () => {
    const parsed = suspensionAppealTokenSchema.parse({
      body: { token: 'opaque-mail-token' },
      query: { page: '1' },
      params: { id: 'abc' },
    });
    expect(parsed.body.token).toBe('opaque-mail-token');
  });
});

describe('the appeal-grant schema accepts the real request shape', () => {
  it('parses a grant body alongside query and params', () => {
    const parsed = suspensionAppealGrantSchema.parse(
      fullRequest({ grantToken: 'opaque-grant-token' }),
    );
    expect(parsed.body.grantToken).toBe('opaque-grant-token');
  });
});

describe('strictness is kept on the payload itself', () => {
  it('rejects an unexpected body field on the token schema', () => {
    expect(() =>
      suspensionAppealTokenSchema.parse(
        fullRequest({ token: 'opaque-mail-token', isActive: true }),
      ),
    ).toThrow();
  });

  it('rejects an unexpected body field on the grant schema', () => {
    expect(() =>
      suspensionAppealGrantSchema.parse(
        fullRequest({ grantToken: 'opaque-grant-token', userId: 'someone' }),
      ),
    ).toThrow();
  });

  it('rejects an empty, missing or oversized token', () => {
    for (const bad of [{}, { token: '' }, { token: 'x'.repeat(257) }]) {
      expect(() =>
        suspensionAppealTokenSchema.parse(fullRequest(bad)),
      ).toThrow();
    }
  });

  it('rejects a missing body entirely', () => {
    expect(() =>
      suspensionAppealTokenSchema.parse({ query: {}, params: {} }),
    ).toThrow();
  });
});
