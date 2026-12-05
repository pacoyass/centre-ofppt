import dns from 'node:dns';
import net from 'node:net';

/**
 * Shared SSRF destination guard for user-supplied URLs that the server will
 * later connect to (currently: push subscription endpoints).
 *
 * Checks, in order:
 *  - scheme must be https (http rejected outright)
 *  - hostname must not be an internal name (localhost, *.local, *.internal)
 *  - every resolved address (DNS, all records) must not be loopback/private/
 *    link-local/CGNAT/unique-local
 *  - literal IPs (127.0.0.1, ::1, 169.254.169.254, …) are caught by the same
 *    address check via net.isIP
 *
 * This is the shared guard used by the push-subscription endpoint path to
 * validate user-supplied endpoint URLs before the server connects to them.
 */

function isPrivateIP(ip) {
  if (net.isIPv4(ip)) {
    const octets = ip.split('.').map(Number);
    if (octets[0] === 0) return true;
    if (octets[0] === 10) return true;
    if (octets[0] === 127) return true;
    if (octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127) return true;
    if (octets[0] === 169 && octets[1] === 254) return true;
    if (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) return true;
    if (octets[0] === 192 && octets[1] === 168) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    const mappedIpv4 = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mappedIpv4) return isPrivateIP(mappedIpv4[1]);
    if (normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    )
      return true;
    return false;
  }
  return false;
}

export function isInternalHostname(hostname) {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost') return true;
  if (lower.endsWith('.local') || lower.endsWith('.internal')) return true;
  return false;
}

export async function assertPublicHttpUrl(rawUrl, { httpsOnly = true } = {}) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL could not be parsed');
  }

  if (httpsOnly && parsed.protocol !== 'https:') {
    throw new Error('URL must use https protocol');
  }
  if (
    !httpsOnly &&
    parsed.protocol !== 'https:' &&
    parsed.protocol !== 'http:'
  ) {
    throw new Error('URL must use http or https protocol');
  }

  if (isInternalHostname(parsed.hostname)) {
    throw new Error('URL must not point to an internal host');
  }

  let resolved;
  try {
    resolved = await dns.promises.lookup(parsed.hostname, { all: true });
  } catch {
    throw new Error('URL could not be resolved');
  }

  if (!resolved || resolved.length === 0) {
    throw new Error('URL does not resolve to any address');
  }

  for (const entry of resolved) {
    if (isPrivateIP(entry.address)) {
      throw new Error(
        `URL resolves to a private or internal IP (${entry.address})`,
      );
    }
  }

  return parsed;
}
