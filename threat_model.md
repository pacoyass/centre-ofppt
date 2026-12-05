# Security Threat Model: Advanced Auth System

This document outlines the security architecture and mitigation strategies implemented to protect against common and advanced web threats.

## 🏹 Attack Vectors & Mitigations

### 1. Brute Force & Credential Stuffing
*   **Mitigation**: 
    *   Dynamic Rate Limiting via `express-rate-limit`.
    *   **Session-Scoped Refresh Limits**: Refresh token requests are rate-limited independently per session using hashes to prevent cross-device blocking.
    *   Exponential Account Lockout (30 minutes after 5 failed attempts).
    *   OWASP-compliant Password Complexity (12+ chars, multi-class).
    *   **HaveIBeenPwned Integration**: Breached passwords rejected at registration.
    *   Argon2id hashing with secret pepper.

#### 1.1 Invitation Rate-Limit Key Derivation (HMAC-SHA-256)

Invitation acceptance is the one unauthenticated endpoint whose caller holds a
secret (the invitation token) instead of a session, so its limiter is partitioned
by *invitation* rather than by address. The bucket name for a request is derived
from the token with a keyed digest:

*   **Key derivation**: `HMAC-SHA-256(key = RATE_LIMIT_KEY_SECRET, message = <normalised invitation token>)`, computed by `deriveInvitationRateLimitKey` in `backend/src/core/utils/rate-limit-key.js` using `node:crypto`'s `createHmac`.
*   **Mandatory in production**: `RATE_LIMIT_KEY_SECRET` must be set when `NODE_ENV=production`. The value is resolved and validated while configuration loads, so a production instance with an unset secret **fails to start** rather than degrading to a guessable key. A production value must be at least 32 characters, must not be the development constant, must not match a placeholder pattern, must mix at least two character classes, and must not be a short block repeated to reach the length.
*   **Explicit development fallback**: outside production an unset value falls back to a documented, non-secret development constant so a fresh checkout runs without configuration. When that fallback is in use, the limiter emits a single startup warning that names the variable and tells the operator to set a strong value before deploying; the warning never logs the secret, and never logs a derived key.
*   **One secret per Redis fleet**: every instance that shares a Redis deployment for rate-limit counters must be configured with the *same* `RATE_LIMIT_KEY_SECRET`. Two instances with different secrets derive different bucket names for the same invitation and therefore enforce two independent counters, silently multiplying the effective allowance.
*   **Rotation**: changing the secret changes every invitation's bucket name, so all in-flight counters for in-progress invitation attempts are abandoned and those attempts restart at zero against the new key space. Rotation is safe in direction (it can only transiently *loosen* a limit) but it is a deliberate act, not something to do mid-incident.
*   **Scope of the isolation**: keying the digest keeps the Redis key space non-computable from a token alone, so someone who can read or enumerate Redis keys cannot match a key back to a token offline. This is *invitation-scoped* isolation. It is **not** per-client isolation: two attempts that present the same invitation token share one bucket by design.
*   **Not the same digest as the stored token**: the invitation token is *stored* in the database as an unkeyed `SHA-256` digest (`TeamInvitation.tokenHash`) so that it can be looked up; the HMAC above exists only to name a Redis bucket. The two must not be conflated, and neither replaces the other.
*   **Known test coverage gap**: the derivation is covered by unit tests over the pure function, including that independent module instances derive the same key for the same token and secret. Multi-instance behaviour against a live Redis deployment, and rotation while counters are in flight, were **not** exercised by those tests and remain unverified by test evidence.

#### 1.2 Password-Reset Rate-Limit Partitioning

Password reset spans two unauthenticated endpoints, and each is partitioned by the
resource it protects rather than by caller address. They are **two limiter
instances with two store namespaces**; they no longer share a counter.

*   **Partitions**: `POST /api/auth/forgot-password` buckets per account —
    `reset-account:HMAC-SHA-256(RATE_LIMIT_KEY_SECRET, <normalised account identifier>)`;
    `POST /api/auth/reset-password` buckets per reset token —
    `reset-token:HMAC-SHA-256(RATE_LIMIT_KEY_SECRET, <normalised token>)`. Both are
    derived by helpers in `backend/src/core/utils/rate-limit-key.js` under the same
    secret and the same resolver as §1.1.
*   **Why not per address**: the browser never reaches Express directly — the
    Next.js server performs the call — so every caller arrives from one address. An
    address-keyed bucket would put the whole platform in a single bucket and let
    three requests anywhere deny password reset to every account.
*   **Policy unchanged**: 3 requests per hour on each endpoint, with the same
    `RATE_LIMITED` envelope (`429` + `Retry-After`). Only the partition and the
    store namespace changed.
*   **Not the same digest as the stored token**: `password_reset_tokens.token` is
    an unkeyed `SHA-256` digest of the raw token, used for lookup. The Redis bucket
    is a *keyed* digest and is never that value; the two must not be conflated.
*   **No raw identifiers in the key space**: neither the reset token nor the
    account address is ever a Redis key, a log field, or a response field, and the
    derived key is not returned to a caller.
*   **Address fallback**: a request whose body carries no usable token or
    identifier is bucketed by the caller's address (`ip:<sha256>`), so an
    unreadable body cannot dodge the cap.
*   **Known residual limits, stated rather than papered over**:
    *   A token-scoped partition cannot distinguish a real token from an invented
        one, so a caller supplying random tokens mints one bucket per token. That
        cardinality is bounded by the global `/api` limiter (`globalApiLimiter`:
        2000 requests per 15 minutes, address-keyed, mounted at `/api` before every
        route here) and by the store window, not by a dedicated per-address ceiling
        on this route. Adding an address-keyed cap here would re-create the
        platform-wide bucket the partition exists to remove, and choosing a larger
        threshold would be inventing policy — so no such cap was added.
    *   Per-account keying means one account exhausting its 3-per-hour allowance
        cannot lock out any *other* account (the failure mode of the previous
        address-keyed bucket), and it means the platform-wide ceiling on reset-mail
        requests is whatever the `/api` limiter permits across distinct accounts.
    *   The mirror image of that trade-off: the account identifier is
        caller-supplied, so a caller who names a victim's account spends *that*
        account's allowance. A targeted 3-per-hour denial of one named account
        therefore remains possible. Closing it needs either an address-keyed floor
        (which re-creates the platform-wide bucket) or a global mail-send ceiling;
        both are policy decisions, so neither was added.
    *   The address fallback is unspoofable only under the documented
        `TRUST_PROXY=false`. Where a deployment sets `TRUST_PROXY=true` on a
        directly reachable API, a forwarding header becomes the address; the
        resource-scoped partitions above are unaffected by that, which is why they
        are the primary defence.

#### 1.3 Address-Keyed Limiters Are Platform-Wide Buckets

**Status: open defect. Not fixed by §1.1/§1.2, and not fixable by configuration.**

Every browser request to this platform is executed by the Next.js server, not by
the browser: form submissions go through Server Actions (`useActionState` →
`frontend/actions/*.js`) and every one of them calls `config.API_BASE_URL` with
`fetch` from the Node process. No frontend module sends a client identity header
(verified: no `X-Forwarded-For`, `X-Real-IP`, `Forwarded` or equivalent anywhere
under `frontend/`), and the browser never talks to Express directly.

Therefore `req.ip` at Express is the Next.js server (or the ingress in front of
it), identical for every user. Consequences, all verified by source inspection:

| Limiter | Declared limit | Actual scope in this architecture |
| --- | --- | --- |
| `globalApiLimiter` (`/api`) | 2000 / 15 min | 2000 / 15 min **for the whole platform**, shared across instances (Redis when `REDIS_REQUIRED=true`) |
| `authLimiter` (login) | 10 / 15 min | 10 logins / 15 min **for the whole platform** |
| `verifyEmailLimiter` | 5 / hour | 5 / hour **for the whole platform** |
| `recoveryRequestLimiter` | 3 / hour | 3 recovery e-mails / hour **for the whole platform** |
| `recoveryVerifyLimiter`, `logoutLimiter`, `refreshLimiter` | as declared | likewise platform-wide |

2000 requests per 15 minutes is ≈ 2.2 requests/second for all users combined, so
ordinary traffic — a class logging in together, a dashboard that fetches a few
endpoints per view — reaches the ceiling and every user receives `429`. This is a
denial-of-service condition reachable by legitimate use, and trivially triggerable
by one authenticated client.

No `TRUST_PROXY` value fixes it. `TRUST_PROXY` only decides whether Express
believes a forwarding header; the header is not sent at all, so the address
remains the Next.js server's under every hop-count setting. The only fix is to
give the limiter an identity that actually distinguishes callers:

*   **resource identity** — the account, invitation, reset token or session the
    caller already holds (§1.1, §1.2 do this for invitations and password reset);
*   or a **client identity carried from Next.js to Express** over an
    authenticated internal hop, which requires knowing how the ingress supplies
    the client address (an operator fact this repository does not record — see
    `docs/architecture/turn_319_rate_limit_identity_decisions.md`).

Until one of those is decided, treat the address-keyed limiters above as
availability throttles with platform-wide blast radius, not as per-caller abuse
controls.

### 2. Token Theft & Session Hijacking
*   **Mitigation**:
    *   **PASETO v4**: Modern, secure token format (not JWT).
    *   **Short-lived Access**: Access tokens expire in ≤15 minutes to reduce replay attack windows.
    *   **Token Rotation**: Every refresh generates a new PASETO Refresh Token and revokes the old one.
    *   **Reuse Detection**: If an old Refresh Token is reused, it indicates a theft attempt; the system immediately revokes **all** active sessions for that user.
    *   **Adaptive Fingerprinting**: 
        - **Same IP Match**: Allows minor browser updates (Low Risk) with logging.
        - **IP Mismatch**: Blocks and revokes session if both fingerprint and IP change (High Risk).
    *   **HttpOnly/Secure/SameSite Cookies**: Prevents XSS-based token theft.

### 3. Cross-Site Request Forgery (CSRF)
*   **Mitigation**:
    *   **Double-CSRF Pattern**: A synchronized HMAC-signed token is embedded in cookies and validated against custom headers in every mutation request.
    *   Token bound to user's refreshToken session.
    *   Transitioned to `lax` SameSite policy for standard cookies but strict header validation for API mutations.

### 4. Cross-Site Scripting (XSS)
*   **Mitigation**:
    *   **Strict CSP**: Nonce-based Content Security Policy that blocks inline scripts and untrusted domains.
    *   Automatic sanitization of user-provided data via React/Next.js.
    *   Security headers: X-Content-Type-Options, X-Frame-Options, Referrer-Policy.

### 5. Account Takeover (ATO)
*   **Mitigation**:
    *   **MFA (TOTP)**: Required for sensitive accounts.
    *   **Backup Codes**: Rate-limited, one-time use recovery codes (SHA-256 hashed).
    *   **Passkeys (WebAuthn)**: Phishing-resistant biometric authentication with counter verification.
    *   **Security Alerts**: Real-time emails for new logins, password changes, and MFA toggles.

## 🛠️ Infrastructure Security
- **Prisma Data Isolation**: Row-level ownership checks (User ↔ Device/Webhook).
- **Environment Zero-Trust**: All configuration validated via Zod schemas at startup.
- **Audit Logs**: Append-only and immutable at the application layer; provides irrefutable history.
- **Live Session Verification**: Every protected request validates session status.
- **HSTS Enforcement**: Strict-Transport-Security with preload enabled for production.
- **Redis Rate Limiting**: Distributed, persistent rate limiting with memory fallback.
- **Mandatory Email Verification**: Accounts are inactive by default until email ownership is proven.
- **Key Rotation Policy**: Support for rolling updates of PASETO secrets and encryption peppers.

---
*Threat-model review history: remediation phases for OWASP issues, authentication/authorization findings, upload hardening, Redis lifecycle, and migration safety were completed in September 2026; see `task.md` for the dated audit ledger. MFA completion is additionally bound to a server-issued one-time challenge; recovery tokens are stored hashed.*
