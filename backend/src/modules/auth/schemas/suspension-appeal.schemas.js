import { z } from 'zod';

const opaqueToken = z.string().min(1).max(256);

/**
 * The appeal-link request schemas.
 *
 * The outer `z.object` is deliberate and load-bearing. `validate()` parses the
 * **whole request** as one object — `{ body, query, params }` — so a schema that
 * declares only `body` must tolerate its two siblings. `z.object` strips unknown
 * keys, which is exactly right here. An earlier version used `z.strictObject` at
 * this level, which rejected `query` and `params` as unrecognized and answered
 * every request with `VALIDATION_FAILED` (`Unrecognized keys: "query", "params"`)
 * before the controller was ever reached.
 *
 * Strictness belongs on the `body`, where it is kept: an unexpected field in the
 * payload still fails. That is the part an attacker controls.
 */
export const suspensionAppealTokenSchema = z.object({
  body: z.strictObject({ token: opaqueToken }),
});

export const suspensionAppealGrantSchema = z.object({
  body: z.strictObject({ grantToken: opaqueToken }),
});
