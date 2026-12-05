import "server-only";

import { getCsrfConfig } from "@/lib/actions";
import { config } from "@/lib/config";
import { isRetryableCsrfRejection } from "@/lib/csrf-retry";
import { clientIdentityHeaders } from "@/lib/security/client-identity";

/**
 * Shared thin backend client — Roadmap item 1.6.
 *
 * `system_architecture.md` § 3 defines this helper as centralising five concerns
 * for the DAL layer: base URL, auth-header injection, error mapping
 * (`{ status: 'error', message }` → typed result), a `no-store` default, and
 * Decimal/Date JSON normalisation. It is **additive**: no existing DAL file is
 * changed by it.
 *
 * The access token is always supplied by the caller from the *existing* session
 * layer (`data-access/auth/dal.js` `verifySession()`). This module never mints,
 * refreshes, stores or logs a token, so the application keeps exactly one
 * session and refresh mechanism (`proxy.js` + `verifySession()`).
 *
 * Authorization is enforced only in Express (`system_architecture.md` § 2, rule
 * 4); a result from this client is data, never a permission decision.
 */

/** Matches the `no-store` default the architecture specifies for DAL reads. */
export const DEFAULT_CACHE = "no-store";

/**
 * A typed failure returned by {@link apiRequest}. Extends `Error` so it can be
 * thrown by callers that prefer exceptions, but `apiRequest` itself returns it
 * rather than throwing, which is what makes the failure explicit at the call
 * site instead of an unhandled rejection.
 *
 * Every field is normalized before a consumer sees it, so a caller can rely on
 * the type instead of on the server's honesty. The backend contract this
 * mirrors is `docs/architecture/api_contracts.md` § 1.4–§ 1.6.
 *
 * - `status` — the real HTTP status; `null` only when no response existed.
 * - `code` — the backend application code when it was a non-empty string. For a
 *   documented envelope with no code it stays `null` (that is the contract); for
 *   a response that was not an envelope it becomes a stable fallback derived
 *   from the status.
 * - `message` — always a safe, displayable string. Never HTML, never a stack,
 *   never raw driver or proxy output.
 * - `errors` — always an array of `{ field, message }`; `[]` when the backend
 *   sent no field-level detail. Only `VALIDATION_FAILED` carries these today.
 * - `requestId` — the correlation id, read from the body then from the
 *   `X-Request-ID` header; `null` when neither was present.
 * - `retryAfter` — seconds to wait, parsed from `Retry-After`; `null` when the
 *   header was absent or unreadable. It is exposed for display only: nothing in
 *   this module retries, re-sends or backs off on its own.
 */
export class ApiError extends Error {
  /**
   * @param {string} message safe, human-readable reason
   * @param {{ status?: number|null, code?: string|null, cause?: unknown,
   *   errors?: Array<{ field: string, message: string }>|null,
   *   requestId?: string|null, retryAfter?: number|null }} [options]
   */
  constructor(
    message,
    {
      status = null,
      code = null,
      cause,
      errors = [],
      requestId = null,
      retryAfter = null,
    } = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.errors = Array.isArray(errors) ? errors : [];
    this.requestId = requestId;
    this.retryAfter = retryAfter;
    if (cause !== undefined) this.cause = cause;
  }
}

/**
 * Joins a resource path to the configured backend base URL.
 *
 * @param {string} path resource path, with or without a leading slash
 * @returns {string} the absolute backend URL
 */
export function buildApiUrl(path) {
  const base = String(config.API_BASE_URL).replace(/\/+$/, "");
  const suffix = String(path ?? "").startsWith("/") ? path : `/${path}`;
  return `${base}${suffix}`;
}

/**
 * Fallback code and message per HTTP status, for the case where the backend's
 * own words are not available — a non-JSON body, a proxy page, an empty body.
 *
 * The codes are **not** invented here: they are exactly the status→code
 * defaults the backend documents and applies itself (`api_contracts.md`
 * § 1.4.3), so the client never invents a vocabulary the server does not speak.
 * `HTTP_ERROR` is likewise the backend's own documented fallback for a status
 * it has no specific code for, and is reused for every unmapped status.
 *
 * The messages are client-side display fallbacks. They are used only when no
 * usable backend message exists, so they never overwrite one.
 */
const STATUS_FALLBACKS = new Map([
  [400, { code: "BAD_REQUEST", message: "The request was rejected." }],
  [
    401,
    { code: "UNAUTHORIZED", message: "You are not signed in. Sign in again." },
  ],
  [
    403,
    { code: "FORBIDDEN", message: "You do not have permission to do that." },
  ],
  [
    404,
    { code: "NOT_FOUND", message: "The requested resource was not found." },
  ],
  [
    409,
    {
      code: "CONFLICT",
      message: "That conflicts with the current state of this resource.",
    },
  ],
  [413, { code: "PAYLOAD_TOO_LARGE", message: "The request was too large." }],
  [
    415,
    {
      code: "UNSUPPORTED_MEDIA_TYPE",
      message: "That format is not supported.",
    },
  ],
  [
    422,
    {
      code: "UNPROCESSABLE_ENTITY",
      message: "The request could not be processed.",
    },
  ],
  [
    429,
    {
      code: "RATE_LIMITED",
      message: "Too many requests. Please try again later.",
    },
  ],
  [
    500,
    { code: "INTERNAL_ERROR", message: "Something went wrong on our side." },
  ],
  [
    503,
    {
      code: "SERVICE_UNAVAILABLE",
      message: "The service is temporarily unavailable. Try again shortly.",
    },
  ],
]);

const FALLBACK = {
  code: "HTTP_ERROR",
  message: "The request could not be completed.",
};

/**
 * Upper bound on the number of field errors kept from one response. The list is
 * rendered in a form, and a response is not trusted to be small.
 */
const MAX_FIELD_ERRORS = 50;

/**
 * Returns the value only when it is a string with non-whitespace content.
 * Output is never trimmed here, so a backend message is preserved as sent.
 *
 * @param {unknown} value
 * @returns {string|null}
 */
function usableString(value) {
  return typeof value === "string" && value.trim() ? value : null;
}

/**
 * Reads a response header without assuming the response object implements the
 * full `Headers` interface, and without letting a malformed one throw.
 *
 * @param {{ headers?: { get?: (name: string) => unknown } }} response
 * @param {string} name case-insensitive
 * @returns {string|null}
 */
function readHeader(response, name) {
  try {
    const value = response?.headers?.get?.(name);
    return usableString(value)?.trim() ?? null;
  } catch {
    return null;
  }
}

/**
 * Status fallback, or the generic `HTTP_ERROR` entry for an unmapped status.
 *
 * @param {number} status
 * @returns {{ code: string, message: string }}
 */
function fallbackFor(status) {
  return STATUS_FALLBACKS.get(status) ?? FALLBACK;
}

/**
 * Normalizes the backend's `errors` array into `{ field, message }` pairs.
 *
 * Anything that is not a plain object carrying two non-empty strings is
 * dropped, so an unexpected structure degrades to "no field detail" instead of
 * reaching a component. The order sent by the backend is preserved, and the
 * list is capped at {@link MAX_FIELD_ERRORS}.
 *
 * @param {unknown} value
 * @returns {Array<{ field: string, message: string }>}
 */
function normalizeFieldErrors(value) {
  if (!Array.isArray(value)) return [];

  const normalized = [];
  for (const entry of value) {
    if (normalized.length >= MAX_FIELD_ERRORS) break;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;

    const field = usableString(entry.field)?.trim();
    const message = usableString(entry.message);
    if (!field || !message) continue;

    normalized.push({ field, message });
  }
  return normalized;
}

/**
 * Parses `Retry-After` into whole seconds. Both documented forms are accepted:
 * delta-seconds (`"120"`) and an HTTP-date. Returns `null` for anything else,
 * including a missing header.
 *
 * @param {string|null} value
 * @returns {number|null}
 */
function parseRetryAfter(value) {
  if (!value) return null;

  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds));

  const timestamp = Date.parse(value);
  if (Number.isFinite(timestamp)) {
    return Math.max(0, Math.ceil((timestamp - Date.now()) / 1000));
  }

  return null;
}

/**
 * Performs one backend request and maps the documented envelope to a typed
 * result.
 *
 * Success (`200` + `{ status: 'success', data }`):
 * `{ ok: true, status, data, message, error: null }`
 *
 * Failure (any other case): `{ ok: false, status, data: null, message, error }`
 * where `error` is an {@link ApiError}. `data` is always `null` on failure — an
 * error is never presented as an empty but successful payload.
 *
 * @param {string} path resource path, e.g. `/classes`
 * @param {object} [options]
 * @param {string} [options.accessToken] from `verifySession()`; omitted when absent
 * @param {string} [options.method] defaults to `GET`
 * @param {unknown} [options.body] JSON-serialised when present
 * @param {Record<string,string>} [options.headers] extra request headers
 * @param {RequestCache} [options.cache] defaults to `no-store`
 * @param {AbortSignal} [options.signal]
 * @param {string} [options.userAgent] forwarded on behalf of the caller
 * @returns {Promise<object>} the typed result described above
 */
/**
 * Serialises the request body.
 *
 * `FormData` is passed through untouched — `fetch` derives the multipart boundary
 * from it — and everything else is JSON. Before this, `apiRequest` stringified
 * unconditionally, so a multipart upload would have been sent as a JSON string of
 * the literal "[object FormData]".
 *
 * @param {unknown} body
 * @returns {string|FormData|undefined}
 */
function toRequestBody(body) {
  if (body === undefined) return undefined;
  return body instanceof FormData ? body : JSON.stringify(body);
}
async function performApiRequest(path, options = {}) {
  const {
    accessToken,
    method = "GET",
    body,
    headers: extraHeaders,
    cache = DEFAULT_CACHE,
    signal,
    userAgent,
  } = options;

  const headers = { Accept: "application/json", ...extraHeaders };

  // Signed client identity, so the API's address-keyed limiters partition by the
  // browser instead of by this server. Empty when the inbound request carries no
  // usable address — the API then falls back to the peer address, as before.
  Object.assign(headers, await clientIdentityHeaders());

  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  // A `FormData` body never gets this header: `fetch` must be allowed to set
  // `multipart/form-data` with the boundary it generates, and a hand-set value
  // omits that boundary, so the backend reads an unparseable part.
  if (body !== undefined && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }
  if (userAgent) headers["User-Agent"] = userAgent;

  let response;
  try {
    response = await fetch(buildApiUrl(path), {
      method,
      headers,
      body: toRequestBody(body),
      cache,
      signal,
    });
  } catch (cause) {
    // Preserved semantics: an aborted request is reported exactly like any other
    // transport failure — `status: null`, the abort reason kept as `cause`,
    // never thrown — so a caller keeps its single failure path. Telling
    // cancellation apart from a genuine network failure is therefore the
    // caller's job via `cause`, not a new flag on this class.
    return failure(
      new ApiError("The backend API could not be reached.", { cause }),
    );
  }

  const status = response.status;
  const fallback = fallbackFor(status);
  const headerRequestId = readHeader(response, "X-Request-ID");
  const retryAfter = parseRetryAfter(readHeader(response, "Retry-After"));

  let payload;
  let parsed = true;
  try {
    payload = await response.json();
  } catch {
    parsed = false;
  }

  if (parsed && response.ok && payload?.status === "success") {
    // `data` is returned exactly as published: a Decimal stays the fixed 2 dp
    // string the contract specifies, and a server instant stays its ISO-8601
    // string, so no value is routed through floating point here. Field-level
    // shaping belongs to the DAL/DTO layer (`system_architecture.md` § 3.1).
    return {
      ok: true,
      status: response.status,
      data: payload.data ?? null,
      message: payload.message ?? null,
      error: null,
    };
  }

  if (parsed && payload?.status === "error") {
    // A documented envelope: the real status stays authoritative, and the
    // backend's own code and message are kept whenever they are usable. `code`
    // stays `null` when the backend sent none — that is the contract, not a gap
    // to paper over with an invented value.
    return failure(
      new ApiError(usableString(payload.message) ?? fallback.message, {
        status,
        code: usableString(payload.code)?.trim() ?? null,
        errors: normalizeFieldErrors(payload.errors),
        requestId: usableString(payload.requestId)?.trim() ?? headerRequestId,
        retryAfter,
      }),
      status,
      payload.data ?? null,
    );
  }

  // Not a documented envelope, or not JSON at all. The status is the only
  // trustworthy signal left, so the failure is described from it: no body
  // content is ever surfaced, and an HTML 404 page becomes the same safe
  // sentence a plain 404 would produce.
  return failure(
    new ApiError(
      parsed
        ? "Unexpected API response: the body did not use the documented { status: 'success' | 'error' } envelope."
        : fallback.message,
      {
        status,
        code: fallback.code,
        requestId: headerRequestId,
        retryAfter,
      },
    ),
    status,
  );
}

/**
 * `performApiRequest` plus Stage D's single CSRF retry.
 *
 * Only a request that carried a token is retried, and only on `403`
 * `EBADCSRFTOKEN` — never on the CSRF-exempt routes, whose 403 is the origin
 * check. One re-handshake and one retry; a second rejection is returned as it
 * came, and no cookie is cleared, so a 403 can never look like a logout.
 */
export async function apiRequest(path, options = {}) {
  const result = await performApiRequest(path, options);
  if (result.status !== 403) return result;
  if (!options.headers?.["X-CSRF-Token"]) return result;
  if (!isRetryableCsrfRejection(path, result.error?.code)) return result;

  // One re-handshake, then one retry. `lib/actions` is imported at the top: it has
  // no dependency on this module, so there is no cycle to break.
  const csrf = await getCsrfConfig();
  if (csrf.message) return result;

  return performApiRequest(path, {
    ...options,
    headers: {
      ...options.headers,
      "X-CSRF-Token": csrf.csrfToken,
      Cookie: csrf.cookieHeader,
    },
  });
}

/**
 * @param {ApiError} error
 * @param {number|null} [status]
 * @returns {{ ok: false, status: number|null, data: null, message: string,
 *   error: ApiError }}
 */
/**
 * @param {ApiError} error
 * @param {number|null} [status]
 * @param {unknown} [data] a documented error envelope may carry a body worth
 *   reading. `409 IMPORT_BATCH_CONFIRMED` does exactly that: it repeats the stored
 *   counts so a client that lost the first response does not re-import. Dropping
 *   it would leave the DAL unable to show anything. It is `null` for every
 *   failure that has no body, which is all of them but that one.
 * @returns {{ ok: false, status: number|null, data: unknown, message: string,
 *   error: ApiError }}
 */
function failure(error, status = null, data = null) {
  return {
    ok: false,
    status,
    data,
    message: error.message,
    error,
  };
}
