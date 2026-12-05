/**
 * Stage D's retry policy, in one place and with no imports.
 *
 * Two transports carry every backend mutation — `backendFetch` (server actions)
 * and `apiRequest` (the DALs) — and they must agree on when a CSRF rejection is
 * worth retrying. Keeping the rule here, free of `next/headers`, is also what
 * makes it testable without a request context.
 *
 * Every mutation re-handshakes immediately before it runs, so a rejection is not
 * a forged request: it means the session identity changed between the handshake
 * and the call. Logging in does exactly that — the identifier moves from the
 * anonymous cookie to the refresh-token hash — so one re-handshake and one retry
 * turn a confusing failure into a served request.
 */

/** The backend's code for a CSRF rejection (`backend/src/index.js`). */
export const CSRF_REJECTION_CODE = "EBADCSRFTOKEN";

/**
 * The routes that are CSRF-exempt and reject on the *origin* check instead
 * (`backend/src/index.js:141-143`). A fresh token cannot fix a 403 there, so a
 * retry would only spend a handshake.
 */
export const CSRF_EXEMPT_PATHS = ["/auth/refresh", "/auth/logout"];

/**
 * Whether a rejection is the retryable kind, for a request to `path`.
 *
 * @param {string} path request path or absolute URL
 * @param {string|null|undefined} code the response's `code` field
 * @returns {boolean}
 */
export const isRetryableCsrfRejection = (path, code) =>
  code === CSRF_REJECTION_CODE &&
  !CSRF_EXEMPT_PATHS.some((exempt) => String(path ?? "").includes(exempt));
