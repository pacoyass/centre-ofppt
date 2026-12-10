/**
 * The two adapter endpoints, and the exact predicates that identify them.
 *
 * ## Why these live in one module
 *
 * Three different places need to recognise "this request is the adapter's report":
 *
 *   1. the global CSRF gate, which must exempt both adapter POSTs (`index.js`);
 *   2. the JSON body-parser selection, which must give the report path a larger
 *      limit than the 1 MB applied to everything else, and must *skip* parsing it
 *      so the route can authenticate before buffering the body (`index.js`);
 *   3. the report route itself, which mounts the parser after `authenticateAdapter`
 *      (`packet-tracer.routes.js`).
 *
 * If each place carried its own pattern they would drift, and a drift in (1) is a
 * CSRF hole while a drift in (2) is either a 413 on every real report or an
 * unbounded buffer available to an unauthenticated caller. One definition, three
 * readers.
 *
 * ## Why the patterns are anchored and case-sensitive
 *
 * - Anchored (`^…$`) so no prefix is exempted: `…/runs/claim/extra` is not
 *   matched, and neither is any other `/api/packet-tracer` path.
 * - `[^/]+` for the run id — exactly the one segment Express binds to `:runId`, so
 *   `…/runs/a/b/report` is not matched either.
 * - Case-sensitive, no trailing-slash tolerance. Express routes
 *   case-insensitively and non-strictly, so a variant such as `/RUNS/CLAIM` or
 *   `…/claim/` would reach the handler yet stay CSRF-protected and answer 403.
 *   That is the fail-closed direction, and both callers
 *   (`adapter/watch.js`, `adapter/index.js`) send these paths verbatim.
 */

/** `POST /api/packet-tracer/runs/claim` — the watch-mode pull. */
export const ADAPTER_CLAIM_PATTERN = /^\/api\/packet-tracer\/runs\/claim$/;

/** `POST /api/packet-tracer/runs/:runId/report` — the verdict callback. */
export const ADAPTER_REPORT_PATTERN =
  /^\/api\/packet-tracer\/runs\/[^/]+\/report$/;

/**
 * The request's path, independent of where a middleware is mounted.
 *
 * ## Why not `req.path`
 *
 * Express strips a mount prefix: inside `app.use('/api', fn)` a request for
 * `/api/packet-tracer/…` has `req.path === '/packet-tracer/…'`. A predicate written
 * against the full path therefore **silently stops matching** when the middleware
 * that uses it is moved from a root mount to an `/api` mount — which is exactly
 * what happened while wiring the adapter rate-limit bucket: the patterns below are
 * written against full paths, the limiter is mounted at `/api`, and the adapter's
 * traffic kept being charged to the general bucket with no error anywhere.
 *
 * `req.originalUrl` is the full path whatever the mount, so it removes that whole
 * class of mistake. The query string is stripped because none of these patterns
 * describes one.
 *
 * @param {{originalUrl?:string, url?:string, path?:string}} req
 * @returns {string}
 */
const fullPath = (req) =>
  String(req.originalUrl ?? req.url ?? req.path ?? '').split('?')[0];

/**
 * True for the adapter's report POST.
 *
 * @param {{originalUrl?:string, method:string}} req
 * @returns {boolean}
 */
export const isAdapterReportRequest = (req) =>
  req.method === 'POST' && ADAPTER_REPORT_PATTERN.test(fullPath(req));

/**
 * True for either adapter POST that carries no browser session and therefore no
 * ambient authority for CSRF to defend.
 *
 * @param {{originalUrl?:string, method:string}} req
 * @returns {boolean}
 */
export const isCsrfExemptAdapterPost = (req) => {
  if (req.method !== 'POST') return false;
  const path = fullPath(req);
  return ADAPTER_CLAIM_PATTERN.test(path) || ADAPTER_REPORT_PATTERN.test(path);
};

/**
 * The adapter's own rate-limit class: every route only the adapter ever calls.
 *
 * ## Why a *prefix* is correct here and wrong for CSRF
 *
 * The CSRF patterns above must be anchored, because a broader match there would
 * skip a security check on a path that did not need skipping. This one has the
 * opposite character: it decides **which counter** a request is charged to, never
 * whether authentication runs. Broadening it cannot authorise anything — it can
 * only move traffic between two rate-limit buckets — so a prefix is the honest
 * shape for "the adapter's surface".
 *
 * ## What it covers, and what it deliberately does not
 *
 * `runs/…` is the adapter's read/claim/report surface, and `templates/<id>/…` is
 * the template download. The trailing slash is load-bearing: `/templates` alone is
 * the **teacher** catalogue route and must stay in the general bucket.
 *
 * ## Why the class exists at all
 *
 * The adapter polls every ten seconds (90 requests per 15-minute window) from one
 * address, and it shared the general `/api` budget with every student. A student
 * population making ordinary API calls could consume that budget and leave the
 * adapter's next poll refused — a test that never starts, with a cause nowhere
 * near the teacher who pressed Test. Giving this class its own bucket means the
 * two cannot starve each other.
 */
export const ADAPTER_RATE_LIMIT_PATTERN =
  /^\/api\/packet-tracer\/(?:runs|templates)\//;

/**
 * True when the request belongs to the adapter's rate-limit class.
 *
 * Method-agnostic on purpose: the class is a traffic shape, not a permission.
 * Matched against the full path, so it works from a root mount and from
 * `app.use('/api', …)` alike — see {@link fullPath}.
 *
 * @param {{originalUrl?:string}} req
 * @returns {boolean}
 */
export const isAdapterApiRequest = (req) =>
  ADAPTER_RATE_LIMIT_PATTERN.test(fullPath(req));
