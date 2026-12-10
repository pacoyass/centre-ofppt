/**
 * The one size budget the Packet Tracer feature derives every ceiling from.
 *
 * ## Why these constants exist as a domain module
 *
 * Three ceilings previously disagreed: the artifact store accepted 64 MB, the
 * report schema advertised a Base64 cap of `maxDevices × 4 MB` = 160 MB, and
 * Express parsed every JSON body at 1 MB. The consequence was not a rejection at
 * the boundary but a dead feature. The adapter sends the whole `.pka`
 * Base64-encoded inside the report body, so the registered 803,328-byte activity
 * became 1,071,104 bytes of Base64 and body-parser answered `413` before the route
 * ran — verified at runtime.
 *
 * They live in `domain/` rather than in the store or the schema because three
 * layers need them and none of the three owns the others: the store enforces the
 * raw ceiling, the schema caps the encoded string, and `index.js` sizes a body
 * parser. A `schemas/ → services/` import (or the reverse) would invert the
 * layering the rest of this module keeps.
 *
 * ## Why 8 MiB
 *
 * It is roughly ten times the largest activity observed in the investigation (the
 * registered `mqttdemo.pka` is 803 KB; the largest generated sample 177 KB), so no
 * plausible exam is refused — while a 64 MiB body would let an *unauthenticated*
 * caller make the process buffer and parse 64 MB per request. The report parser
 * now sits behind `authenticateAdapter`, so only the adapter can reach the large
 * limit at all, and this ceiling still bounds the damage of a leaked credential.
 * Raising it is a deliberate decision with a memory cost; the arithmetic below is
 * what makes that cost visible.
 */

/** The single documented maximum size of one artifact, in bytes. */
export const MAX_ARTIFACT_BYTES = 8 * 1024 * 1024;

/**
 * Base64 length of {@link MAX_ARTIFACT_BYTES}, i.e. `4·⌈n/3⌉`.
 *
 * Computed rather than written out so the two can never drift: the report schema
 * caps the encoded string at exactly this, and the body parser is sized from it.
 */
export const MAX_ARTIFACT_BASE64_CHARS = 4 * Math.ceil(MAX_ARTIFACT_BYTES / 3);

/**
 * Headroom for the rest of the report JSON above the Base64 payload.
 *
 * The payload dominates, but the envelope is not free: `report` carries the
 * per-check measurements and `diagnostics.debug`, which the adapter caps at 4,000
 * characters. 1 MiB is deliberately generous — the body parser needs a bound, and
 * a bound that is too tight turns a legitimate report into a `413` in production.
 */
export const REPORT_BODY_OVERHEAD_BYTES = 1024 * 1024;

/**
 * The JSON body limit for `POST /api/packet-tracer/runs/:runId/report` only.
 *
 * Every other route keeps the global 1 MB limit.
 */
export const REPORT_JSON_LIMIT_BYTES =
  MAX_ARTIFACT_BASE64_CHARS + REPORT_BODY_OVERHEAD_BYTES;
