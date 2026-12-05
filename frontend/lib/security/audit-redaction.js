/**
 * Display-layer redaction for audit-log metadata.
 *
 * `mapToAuditLogDTO` forwards `details` from the backend verbatim, so the UI
 * cannot assume the payload contains only safe fields. This helper walks the
 * value and blanks any entry whose KEY looks like a credential, so a future
 * backend change that starts logging a token cannot turn this screen into a
 * secret-display surface.
 *
 * It is a defensive display filter only: it does not change what is stored, it
 * does not replace backend-side guarantees, and it is deliberately reported as
 * a behaviour change rather than presented as an existing feature.
 */

const SENSITIVE_KEY_PATTERN =
  /(pass(word|wd)?|secret|token|hash|api[_-]?key|authorization|cookie|session|otp|pepper|csrf|private[_-]?key|recovery[_-]?code|credential)/i;

export const REDACTED = "[redacted]";
export const TRUNCATED = "[truncated]";

const MAX_DEPTH = 6;

export function isSensitiveKey(key) {
  return SENSITIVE_KEY_PATTERN.test(String(key));
}

export function redactSensitive(value, depth = 0) {
  if (depth > MAX_DEPTH) return TRUNCATED;

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item, depth + 1));
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        isSensitiveKey(key) ? REDACTED : redactSensitive(item, depth + 1),
      ]),
    );
  }

  return value;
}

/**
 * `details` arrives as arbitrary JSON. Returns pretty-printed, redacted text,
 * or `null` when there is nothing to show.
 */
export function formatRedactedDetails(details) {
  if (details === null || details === undefined) return null;
  return JSON.stringify(redactSensitive(details), null, 2);
}
