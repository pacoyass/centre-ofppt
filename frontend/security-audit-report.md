# Frontend Security Audit Report

> **Superseded (2026-11-03):** Apple OAuth was removed in Phase 4 and Google sign-in is now restricted to
> already-linked accounts. Wherever this document refers to "Google/Apple" sign-in, read
> "Google" only; its description of first-sign-in account provisioning is no longer accurate.
> See `docs/architecture/registration_removal_phase4.md`.

**Project**: Express.js + Next.js Auth Starter (Frontend)
**Audited by**: Automated security review
**Date**: 2026-06-11

---

## Findings Summary

| # | Severity | Title | Status |
|---|----------|-------|--------|
| 1 | **High** | OAuth token replay via missing nonce binding | Open |
| 2 | **Medium** | Server actions & DAL lack role authorization checks | Open |
| 3 | **Low** | `/api/auth/csrf` endpoint lacks origin/secret validation | Open |
| 4 | **Low** | `checkSession()` returns true for stale access cookies | Open |

---

## Finding 1: OAuth Token Replay via Missing Nonce Binding

**Severity**: High  
**Affected files**:
- `components/auth/UserLoginClient.jsx:123-163` — Google & Apple OAuth calls
- `actions/auth.js:762-848` — `verifyOAuthLogin()` server action

**What it does**: Handles Google and Apple OAuth login flows. The client receives an identity/id_token from the OAuth provider and forwards it to a server action, which sends it to the backend.

**Code path**:
1. `UserLoginClient.jsx:124` — Google login uses `flow: "implicit"` with **no `nonce` parameter**
2. `UserLoginClient.jsx:148` — Apple login also passes no nonce
3. `actions/auth.js:779` — A nonce is generated **after** the token is received: `const nonce = crypto.randomBytes(32).toString("hex");`
4. `actions/auth.js:793` — This post-hoc nonce is sent to the backend alongside the OAuth token

**Issue**: The OAuth `nonce` parameter is a security mechanism specified in the OpenID Connect protocol. Its purpose is:
- The backend generates a nonce **before** the OAuth request
- It passes the nonce to the OAuth provider (Google/Apple) in the initial authorization request
- The provider includes this nonce as a claim inside the signed `id_token`
- The backend verifies the nonce claim in the `id_token` to detect replay attacks

In this implementation:
- No nonce is passed to Google or Apple during the OAuth authorization request
- The nonce is generated inside the server action **after** the client already holds the `id_token`
- The nonce therefore exists **nowhere inside the signed `id_token`** and cannot be verified against it
- The backend cannot distinguish between a legitimate `id_token` and a replayed one

**Exploit scenario**:
1. Attacker captures a user's Google `id_token` (valid for ~1 hour, exfiltrated via malicious browser extension, compromised network, or Referer header leakage)
2. Attacker calls `googleLoginAction(idToken, fingerprint)` with the captured token
3. The server action generates a fresh nonce server-side and sends it to the backend
4. The backend verifies Google's signature on the `id_token` — passes (it's a valid Google-signed JWT)
5. The backend has **no way to detect this is a replay** because no nonce binding was established at authorization time
6. Attacker is logged in as the victim

**Business impact**: Account takeover via OAuth token replay. Any intercepted Google/Apple identity token can be reused for the duration of the token's validity window.

**Remediation**:
1. Before rendering the OAuth button, call a server action that generates a nonce and stores it in an httpOnly `SameSite=Lax` cookie
2. Pass the nonce to Google via the `nonce` parameter in `useGoogleLogin` options
3. On the server side, after receiving the `id_token`, verify the nonce claim inside the JWT matches the stored cookie nonce, then consume it to prevent replay
4. For Apple, pass the nonce via `authOptions.nonce` or the `nonce` parameter in the Apple Signin config

---

## Finding 2: Server Actions and DAL Lack Role Authorization Checks

**Severity**: Medium  
**Affected files**:
- `actions/superadmin.js` — all mutation functions (e.g., `updateUserRoleAction`, `toggleUserStatusAction`, `inviteUserAction`)
- `actions/api-keys.js` — `createApiKey`, `deleteApiKey`, `toggleApiKey`
- `actions/webhooks.js` — `createWebhook`, `updateWebhook`, `deleteWebhook`, `regenerateWebhookSecret`, `testWebhook`
- `data-access/superadmin/dal.js` — all mutation functions
- `data-access/webhooks/dal.js` — all functions
- `data-access/notifications/dal.js` — all functions

**What it does**: Server actions proxy authenticated requests from the frontend to the backend API. They check `verifySession()` for authentication (`isAuth`) but never verify that the authenticated user's role (`USER`, `ADMIN`, `SUPERADMIN`) is authorized for the operation.

**Code path** (example from `actions/api-keys.js:13-57`):
```javascript
export async function createApiKey(_prevState, formData) {
  const session = await verifySession();
  if (!session.isAuth) return { message: "Unauthorized" };
  // ... no role check — proceeds to call backend
```

`verifySession()` returns `{ isAuth, userId, accessToken, role }` — the `role` field is available but never checked.

**Exploit scenario**:
1. A USER-role user inspects the client-side JS bundle to find server action metadata (action IDs for `createApiKey`, `updateUserRoleDAL`, `createRoleAction`, etc.)
2. USER sends a direct POST to the server action endpoint with their valid session cookies
3. The action runs server-side: `verifySession()` returns `{ isAuth: true, role: "USER" }`
4. No role check is performed — the action proceeds to call the backend API with the user's access token (containing `role: "USER"`)
5. **If the backend has an authorization gap** (misconfigured middleware, route-level vs. controller-level enforcement mismatch), the USER successfully performs a superadmin operation

**Business impact**: Privilege escalation from USER to ADMIN/SUPERADMIN if the backend fails to independently enforce authorization. The frontend provides zero defense-in-depth layer.

**Remediation**: Add role checks in every server action and DAL mutation. Example pattern:
```javascript
const session = await verifySession();
if (!session.isAuth || session.role !== "SUPERADMIN") {
  return { message: "Forbidden" };
}
```
This ensures the frontend independently enforces authorization even if the layout-level check is bypassed.

---

## Finding 3: `/api/auth/csrf` Endpoint Lacks Origin/Secret Validation

**Severity**: Low  
**Affected files**:
- `app/api/auth/csrf/route.js` — entire file
- `lib/actions.js:15` — sends `x-action-secret` header that is never validated

**What it does**: Proxies CSRF token requests from server actions to the backend. Meant to be called only internally by `getCsrfConfig()`.

**Code path**:
1. `lib/actions.js:12` — `getCsrfConfig()` calls `GET /api/auth/csrf` with `x-action-secret` header
2. `app/api/auth/csrf/route.js:7` — Route handler receives the request and proxies to backend
3. The `x-action-secret` header (line 11: `process.env.INTERNAL_ACTION_SECRET || ""`) is **forwarded to the backend but never validated at the Next.js level**

**Issue**: The CSRF endpoint:
- Accepts requests from **any origin** (no `Origin`/`Referer` validation)
- Does not require or validate the `x-action-secret` header at the Next.js route level
- Is excluded from middleware (matcher excludes `/api/` paths)
- Exposes the CSRF token in the response body

**Exploit scenario**:
1. Any website makes a `fetch("https://target.com/api/auth/csrf")` request
2. The browser sends the request (not preflighted since it's a simple GET)
3. The response contains the `csrfToken` in the body and attempts to set `ps-csrf-token` cookie
4. The cookie is blocked by the browser's `SameSite=Lax` enforcement on the cross-origin `Set-Cookie` header
5. However, the token value itself is leaked — and if the backend CSRF validation has any weakness (e.g., allows token reuse across sessions), this information could be useful to an attacker

**Business impact**: Low — limited information disclosure. The CSRF token without its paired cookie is insufficient for mounting CSRF attacks against most browser configurations. But if the backend accepts the token via a header alone (without cookie verification), this becomes an exploitable blind CSRF vector.

**Remediation**: Validate the `x-action-secret` header in the CSRF route handler:
```javascript
if (request.headers.get("x-action-secret") !== process.env.INTERNAL_ACTION_SECRET) {
  return NextResponse.json({ message: "Forbidden" }, { status: 403 });
}
```

---

## Finding 4: Session Heartbeat Returns True for Any Access Cookie

**Severity**: Low  
**Affected files**:
- `actions/auth.js:289-304` — `checkSession()` server action

**What it does**: Called by the client-side `useCheckSession` hook every 60 seconds to verify the session is still valid.

**Code path**: Lines 294-295:
```javascript
if (!refreshToken) return false;
if (accessToken) return true; // <-- Returns true without verification
```

**Issue**: If an `accessToken` cookie exists (even if expired, revoked, or otherwise invalid), this function returns `true` without making any backend call to verify the token. This means:
- After a server-side session revocation (admin revokes session, password changed on another device), the client-side heartbeat continues reporting the session as valid
- The user sees the protected UI but all data fetches fail with auth errors
- The `useCheckSession` hook only redirects to login when this returns `false`, resulting in a stale-UI loop

**Exploit scenario**: This is a logic error rather than an external attack vector. The stale session state means:
1. Admin revokes a user's sessions
2. User's browser still has the `accessToken` cookie
3. `checkSession()` returns `true`
4. User continues seeing the protected UI for up to 15 minutes (token expiry) until the middleware/DAL properly rejects the token

**Business impact**: Delayed session invalidation on the client side. Users may briefly see protected UI after their session is terminated.

**Remediation**: Remove the `if (accessToken) return true;` shortcut. Always verify the token by calling the backend or at minimum checking the token's expiry. The function should only return `true` after confirming the token is actually valid:
```javascript
if (!refreshToken) return false;
if (!accessToken) {
  const result = await refreshAccessOnly();
  return result.success;
}
// Verify the existing access token
const decoded = await decrypt(accessToken);
return decoded !== null;
```

---

## Areas Audited — No Findings

| Area | Result |
|------|--------|
| **middleware.js** | CSP headers properly configured. Token verification and rotation logic sound. Session cookie attributes correctly set (`httpOnly`, `secure` in production, `sameSite: lax`). No bypass found. |
| **Cookie security** | All auth cookies use `httpOnly: true`, `sameSite: "lax"`, `path: "/"`. Secure flag correctly conditional on production. |
| **Password reset flow** | Token sent to backend for validation. No client-side exposure. |
| **Email verification** | Token validated server-side via backend call. |
| **MFA challenge** | `completeMfaChallenge` properly delegates to backend. No replay detectable from frontend alone. |
| **MFA recovery setup** | Requires valid session + `mfaRecoveryPending` flag. Page-level authorization check present. |
| **Role-based layouts** | Account/Admin/Superadmin layouts all enforce role checks via `requireRole()`. |
| **Invitation acceptance** | Token retrieved from URL query params, submitted via hidden form field to server action. Backend validates. |
| **Sentry configuration** | Source maps hidden (`hideSourceMaps: true`). Secure defaults. |
| **next.config.mjs** | No dangerous settings. `serverActions.bodySizeLimit: "10mb"` is generous but not a vulnerability by itself. |
| **Hardcoded secrets** | No hardcoded credentials, API keys, or secrets found. |
