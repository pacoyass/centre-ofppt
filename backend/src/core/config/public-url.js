/**
 * Resolution of the platform's public origin.
 *
 * Every absolute URL this API builds — the invitation link, the password-reset
 * link, the e-mail-verification link, MFA recovery and the appeal link — is
 * derived from one value: `APP_URL`. Two things therefore matter more than the
 * shape of the string:
 *
 * 1. There is no implicit production fallback. A deployment that forgets to
 *    configure it must refuse to start rather than mint `http://localhost:3000`
 *    links that no recipient can open.
 * 2. What is accepted is an *origin*, not a URL with a path. The code appends
 *    absolute paths (`/auth/invite/accept`, `/auth/reset-password`), so a value
 *    carrying its own path or query would silently produce broken links.
 *
 * Development keeps a default so a fresh checkout runs without configuration.
 */

const DEVELOPMENT_DEFAULT = 'http://localhost:3000';

/** Hostnames that can only ever mean "this machine". */
const LOOPBACK_HOSTNAMES = new Set(['localhost', '0.0.0.0', '::1', '[::1]']);

/**
 * @param {string} hostname lowercased hostname from `URL`
 * @returns {boolean} true when the host cannot be reached by a real recipient
 */
function isLoopbackHostname(hostname) {
  if (LOOPBACK_HOSTNAMES.has(hostname)) return true;
  if (hostname.endsWith('.localhost')) return true;
  // 127.0.0.0/8 is entirely loopback.
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
  return false;
}

/**
 * Resolves and validates the public application origin.
 *
 * @param {unknown} value raw `APP_URL`
 * @param {string} nodeEnv `development` | `production` | `test`
 * @returns {string} the origin, without a trailing slash
 * @throws {Error} when required in production but absent, or when the value is
 *   not an origin, uses a scheme other than http(s), carries credentials, or —
 *   in production — is not https or names a loopback host
 */
export function resolvePublicAppUrl(value, nodeEnv) {
  const production = nodeEnv === 'production';
  const raw = typeof value === 'string' ? value.trim() : '';

  if (raw === '') {
    if (production) {
      throw new Error(
        'APP_URL is required in production: set it to the public frontend origin ' +
          '(for example https://app.example.com). There is deliberately no ' +
          'localhost fallback, because e-mailed links built from it are unreachable.',
      );
    }
    return DEVELOPMENT_DEFAULT;
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(
      `APP_URL must be an absolute URL including its scheme (received "${raw}").`,
    );
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(
      `APP_URL must use http:// or https:// (received "${parsed.protocol}").`,
    );
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('APP_URL must not contain credentials.');
  }

  if (
    (parsed.pathname !== '' && parsed.pathname !== '/') ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    throw new Error(
      'APP_URL must be an origin only, with no path, query or fragment ' +
        '(for example https://app.example.com).',
    );
  }

  if (production) {
    if (parsed.protocol !== 'https:') {
      throw new Error('APP_URL must use https:// in production.');
    }
    if (isLoopbackHostname(parsed.hostname)) {
      throw new Error(
        `APP_URL must be a public host in production (received "${parsed.hostname}").`,
      );
    }
  }

  return parsed.origin;
}
