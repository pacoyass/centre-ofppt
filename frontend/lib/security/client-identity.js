import "server-only";

import crypto from "node:crypto";
import { isIP } from "node:net";
import { headers } from "next/headers";

/**
 * Signed client identity for requests this server makes to the API.
 *
 * Every form submission is a Server Action, so the caller of the API is this
 * Next.js process, not the browser. The API therefore sees one address for every
 * user, which turns each address-keyed limiter into a single platform-wide
 * bucket (`threat_model.md` §1.3). The API cannot fix that by itself: it can be
 * told to trust a forwarding header, but not to make one appear.
 *
 * So the address is signed here, with a secret only the two servers hold, and
 * verified on the other side by `client-identity.middleware.js`. The wire format
 * is exactly the backend's: HMAC-SHA-256 over `${issuedAt}.${ip}`, hex, in
 * `x-client-ip` / `x-client-ip-issued-at` / `x-client-ip-signature`.
 *
 * Two properties matter and are easy to lose:
 *
 * - This module never *chooses* an address from client-controlled input when a
 *   proxy-set one exists. `x-real-ip` is overwritten by nginx with the peer
 *   address (`$remote_addr`), so it is the only hop-local, unspoofable source.
 *   `x-forwarded-for` is only a fallback, and then only its right-most entry —
 *   the one our own proxy appended. Reading the left-most entry would let any
 *   client choose its own rate-limit bucket.
 * - No address, no secret, or no request scope yields *no headers at all*. The
 *   API then falls back to the peer address, which is the correct behaviour; a
 *   half-formed header would be a lie it might trust.
 */

export const CLIENT_IP_HEADER = "x-client-ip";
export const CLIENT_TS_HEADER = "x-client-ip-issued-at";
export const CLIENT_SIG_HEADER = "x-client-ip-signature";

/** Mirrors the backend's boot-time minimum for `INTERNAL_ACTION_SECRET`. */
const MIN_SECRET_LENGTH = 32;

/**
 * The right-most usable address in a forwarding chain: the entry appended by
 * our own proxy. Anything to its left was supplied by the client.
 *
 * @param {string|null|undefined} value
 * @returns {string|null}
 */
function rightmostAddress(value) {
  if (typeof value !== "string" || !value) return null;

  const entries = value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (isIP(entries[index])) return entries[index];
  }

  return null;
}

/**
 * Resolves the browser's address from an inbound request's headers.
 *
 * @param {{ get?: (name: string) => string|null }|null} headerList
 * @returns {string|null} a validated IP, or `null` when the request carries none
 */
export function resolveClientAddress(headerList) {
  let realIp = null;
  let forwardedFor = null;

  try {
    realIp = headerList?.get?.("x-real-ip") ?? null;
    forwardedFor = headerList?.get?.("x-forwarded-for") ?? null;
  } catch {
    return null;
  }

  const real = typeof realIp === "string" ? realIp.trim() : null;
  if (real && isIP(real)) return real;

  // Only reached when the ingress did not set `x-real-ip` (another proxy, a
  // local run, a direct request). Still take the hop-local end of the chain.
  return rightmostAddress(forwardedFor);
}

/**
 * Signs an address for the API.
 *
 * @param {string|null} ip
 * @param {{ now?: number, secret?: string }} [options]
 * @returns {{ ip: string, issuedAt: string, signature: string }|null}
 */
export function signClientAddress(ip, options = {}) {
  const { now = Date.now(), secret = process.env.INTERNAL_ACTION_SECRET } =
    options;

  if (typeof ip !== "string" || !isIP(ip)) return null;
  if (typeof secret !== "string" || secret.length < MIN_SECRET_LENGTH) {
    return null;
  }

  const issuedAt = String(now);
  const signature = crypto
    .createHmac("sha256", secret)
    .update(`${issuedAt}.${ip}`)
    .digest("hex");

  return { ip, issuedAt, signature };
}

/**
 * Builds the three header pairs from an explicit header list.
 *
 * Used by route handlers, which already hold the inbound `Request`.
 *
 * @param {{ get?: (name: string) => string|null }|null} headerList
 * @param {{ now?: number, secret?: string }} [options]
 * @returns {Record<string, string>} empty when no address could be signed
 */
export function clientIdentityHeadersFrom(headerList, options = {}) {
  const signed = signClientAddress(resolveClientAddress(headerList), options);
  if (!signed) return {};

  return {
    [CLIENT_IP_HEADER]: signed.ip,
    [CLIENT_TS_HEADER]: signed.issuedAt,
    [CLIENT_SIG_HEADER]: signed.signature,
  };
}

/**
 * Builds the three header pairs for the current Server Action request.
 *
 * Returns `{}` outside a request scope (build-time prerender, a background job):
 * `headers()` throws there, and a signed identity is not required for the API to
 * answer — it only makes the rate-limit buckets per-client.
 *
 * @param {{ now?: number, secret?: string }} [options]
 * @returns {Promise<Record<string, string>>}
 */
export async function clientIdentityHeaders(options = {}) {
  let headerList;
  try {
    headerList = await headers();
  } catch {
    return {};
  }

  return clientIdentityHeadersFrom(headerList, options);
}
