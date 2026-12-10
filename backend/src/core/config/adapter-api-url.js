/**
 * Resolution of the base URL the Packet Tracer adapter calls back on.
 *
 * ## Why this needs a resolver rather than a bare `process.env` read
 *
 * Two processes need the same value and neither can derive it from the other:
 *
 *   - the **API/worker** process decides whether a run can be dispatched at all
 *     (`adapter-dispatch.js`) and spawns the adapter;
 *   - the **adapter** process — a child of that worker in `local` mode, or an
 *     operator-started `watch.js` on another machine — uses it for every call it
 *     makes (`adapter/index.js` `readConfig()`).
 *
 * `PACKET_TRACER_API_URL` was documented in `.env.example` only as "required by
 * the adapter", and the example pointed at **port 3001** while `PORT` defaults to
 * 5000. So the value was absent from `.env`, the backend never had it, and the
 * first real end-to-end attempt created a run that died with
 * `ADAPTER_NOT_CONFIGURED` after reaching the dispatch step. A configuration
 * value two processes must agree on cannot be an undocumented convention.
 *
 * ## What the value must be
 *
 * The API **origin** — scheme, host and port, nothing else:
 *
 *     http://127.0.0.1:5000
 *
 * Not a directory and not the API prefix. `adapter/index.js` appends absolute
 * paths itself (`/api/packet-tracer/runs/:id/payload`,
 * `/api/packet-tracer/templates/:id/file`, `/api/packet-tracer/runs/:id/report`),
 * so a value ending in `/api` would produce `/api/api/...` and 404 on every call.
 * A trailing slash is tolerated and stripped, because it is the same origin.
 *
 * ## The development default
 *
 * With no value configured outside production, the origin is derived from the
 * port **this process binds**: `http://127.0.0.1:<PORT>`. That is the loopback of
 * the server the adapter has to reach on the same machine, so it is correct by
 * construction rather than guessed — the same reasoning `resolvePublicAppUrl`
 * already applies to `APP_URL`. It never applies in production, where a missing
 * value with the feature enabled refuses the boot instead of silently dialling
 * loopback on a deployment whose adapter may be on another host.
 *
 * The origin is deliberately **not** derived from `APP_URL`: that is the
 * frontend's public origin, and an adapter that dialled it would send generated
 * exams to whatever serves the web app.
 */

/**
 * @typedef {{ apiUrl: string|null, source: 'env'|'development-default'|'unconfigured' }} AdapterApiUrl
 */

/**
 * Resolves and validates the adapter's callback origin.
 *
 * @param {{
 *   value: unknown,
 *   nodeEnv: string,
 *   port: number,
 *   enabled: boolean,
 * }} input `enabled` is true when the adapter credential is configured, i.e. the
 *   Packet Tracer feature is in use on this deployment.
 * @returns {AdapterApiUrl}
 * @throws {Error} when the value is unparseable, uses a scheme other than
 *   http(s), carries credentials, is not an origin, or is required by a
 *   production deployment and absent
 */
export function resolveAdapterApiUrl({ value, nodeEnv, port, enabled }) {
  const production = nodeEnv === 'production';

  // `undefined`/`null` mean "not configured". Any other non-string is a caller
  // bug rather than a configuration state, and silently treating it as absent
  // would hide it: the Zod schema above guarantees a string, so this can only be
  // reached by code passing something else.
  if (value !== undefined && value !== null && typeof value !== 'string') {
    throw new TypeError(
      'PACKET_TRACER_API_URL must be a string when provided.',
    );
  }

  const raw = typeof value === 'string' ? value.trim() : '';

  if (raw === '') {
    if (enabled && production) {
      throw new Error(
        'PACKET_TRACER_API_URL is required in production when the Packet Tracer ' +
          'adapter is configured (PACKET_TRACER_ADAPTER_TOKEN is set). Set it to ' +
          'the origin of this API as the adapter machine reaches it, for example ' +
          'http://127.0.0.1:5000 or https://topos.example. There is deliberately ' +
          'no production fallback: loopback is correct only when the adapter runs ' +
          'on the same host, and a wrong origin fails later as an opaque adapter ' +
          'timeout instead of a startup error.',
      );
    }

    // Development and test: the loopback of the port this process binds.
    return {
      apiUrl: `http://127.0.0.1:${port}`,
      source: 'development-default',
    };
  }

  // Checked before `new URL` because `new URL('localhost:5000')` does **not**
  // throw — it parses `localhost:` as the scheme and `5000` as the path, and the
  // operator then gets "must use http:// or https:// (received "localhost:")",
  // which describes a mistake they did not make.
  if (!raw.includes('://')) {
    throw new Error(
      `PACKET_TRACER_API_URL must be an absolute URL including its scheme (received "${raw}"; did you mean "http://${raw}"?).`,
    );
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(
      `PACKET_TRACER_API_URL must be an absolute URL including its scheme (received "${raw}").`,
    );
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(
      `PACKET_TRACER_API_URL must use http:// or https:// (received "${parsed.protocol}").`,
    );
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error(
      'PACKET_TRACER_API_URL must not contain credentials: the adapter authenticates ' +
        'with PACKET_TRACER_ADAPTER_TOKEN, and a URL carrying a secret ends up in ' +
        'process listings and logs.',
    );
  }

  if (
    (parsed.pathname !== '' && parsed.pathname !== '/') ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    // Called out separately from the general origin rule because `/api` is the
    // mistake an operator actually makes: the adapter appends `/api/...` itself.
    if (parsed.pathname.replace(/\/+$/, '') === '/api') {
      throw new Error(
        'PACKET_TRACER_API_URL must be the API origin without the /api prefix: ' +
          'the adapter appends /api/packet-tracer/... itself. Use ' +
          `"${parsed.origin}" instead of "${raw}".`,
      );
    }
    throw new Error(
      'PACKET_TRACER_API_URL must be an origin only, with no path, query or ' +
        `fragment (for example ${parsed.origin}).`,
    );
  }

  return { apiUrl: parsed.origin, source: 'env' };
}
