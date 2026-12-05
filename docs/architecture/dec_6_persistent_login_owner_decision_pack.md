# DEC-6 — Persistent Login and Session Lifetime: Owner Decision Pack

> **Superseded (2026-11-03):** Apple OAuth was removed in Phase 4 and Google sign-in is now restricted to
> already-linked accounts. Wherever this document refers to "Google/Apple" sign-in, read
> "Google" only; its description of first-sign-in account provisioning is no longer accurate.
> See `docs/architecture/registration_removal_phase4.md`.

**Date:** 2026-11-02
**Status:** Decision-preparation deliverable, **updated 2026-11-02 to record the owner's approval of `O-1`–`O-3` as values only and of `O-4`–`O-6`, `O-10` and `O-12` as design decisions**. **No code, schema, migration, configuration, environment variable or database was changed.** `DEC-6` remains **PARTIAL / OPEN**: its only open statement is `O-11` (implementation authorisation); `T3`–`T5` (`O-7`–`O-9`) are **deferred to the academic domain** and are no longer closure criteria. Phase 1 remains **NO-GO**. The effective runtime `T1` remains **60 seconds**.
**Canonical source:** `docs/architecture/phase_0_2_3_owner_decisions.md` revision 0.2.3.6 (§ 3.8, § 3.9, § 3.11, § 6.1, § 7.2, § 7.3, § 8.4, § 8.7, § 11, § 12, § 13, § 14, Appendix B/C). Supporting analysis: `phase_0_2_decision_closure.md` § A-2 and A6.2.3, `software_requirements.md` NFR-22/NFR-23, `system_architecture.md` § 5.3, `implementation_roadmap.md` items 1.9 and the Phase 1 matrix.
**Nothing below is owner-approved unless it is labelled `[DOC]`, `[APPROVED]` or refers to an existing decision.** Recommendations are labelled `[REC]`; unverified assumptions are labelled `[UNVERIFIED]`.

**Evidence legend**

| Tag | Meaning |
| --- | --- |
| `[VERIFIED]` | Read directly in the code during this task, with file and function/line reference. Not executed at runtime. |
| `[DOC]` | An existing approved owner decision, quoted or paraphrased from the canonical record. |
| `[APPROVED]` | Owner-approved by `O-1`–`O-6` on 2026-11-02, within the exact scope recorded in § 0. |
| `[REC]` | This pack's recommendation. **Requires owner approval.** |
| `[OWNER]` | Explicitly an open owner decision. |
| `[UNVERIFIED]` | Stated by a document but not confirmed in code. |

---

## 0. Owner approval record (2026-11-02)

**Approved: `O-1`–`O-6`, `O-10` and `O-12`.** `O-1`, `O-2` and `O-3` are approved **as values only**; `O-4`, `O-5`, `O-6`, `O-10` and `O-12` are approved **as design decisions** on 2026-11-02, within the exact scope recorded below and verified in §§ 12–13. `O-7`–`O-9` (`T3`–`T5`) are **deferred to the academic domain**; `O-11` remains open.

| Statement | Approved content | Scope limit |
| --- | --- | --- |
| **`O-1` — `T1`** | **600 seconds (10 minutes)**, configured as `TOKEN_ACCESS_TTL=10m` (equivalently `600s`). | **Value only.** The effective runtime value remains **60 seconds** (`TOKEN_ACCESS_TTL=1m`) until a separately authorised implementation under `O-11`. No token-lifetime, configuration or environment change is authorised. |
| **`O-2` — `T2`** | **12 hours**, **absolute and non-sliding**, measured from authentication. Refresh-token rotation **inherits the original absolute expiration deadline**; it never computes `now + 12 hours`. Refreshing or using the session does **not** extend it. No idle timeout. | Value and shape only. No schema, configuration, cookie, rotation or code change is authorised (`O-11` pending). |
| **`O-3` — Remember Me** | When the user **explicitly selects** Remember Me, the session lifetime is **30 days**, also **absolute and non-sliding**. Rotation inherits the original 30-day deadline. It is **not** an indefinitely valid session. | The **30-day absolute ceiling** is approved. Persistence independence was later approved as **`O-4`** (2026-11-02). |

**Approved as design decisions on 2026-11-02 (`O-4`, `O-5`, `O-6`):**

| Statement | Approved content | Scope limit |
| --- | --- | --- |
| **`O-4` — `DEC-6-R` persistence** | The refresh cookie is **persistent by default**; `Max-Age` = the **remaining absolute** session lifetime; Remember Me raises the ceiling to 30 d and is **not** required for persistence; rewrites and rotations inherit the original deadline and never extend it (`INV-S1`). | Design only. No cookie, lifetime or configuration change is authorised (`O-11` pending). |
| **`O-5` — browser-cookie ownership** | **Next.js is the sole writer** of browser cookies through one shared helper; the backend remains the token issuer and must not emit or relay browser-cookie attributes for the web app. Attributes and lifetimes: § 12.5; a `SameSite=Lax`-only policy. | Design only. No code is authorised (`O-11` pending). |
| **`O-6` — CSRF lifecycle** | Session-scoped CSRF bound to `sha256(refreshToken)` with the `ps-anon-id` fallback; a fresh token per mutating request through the internal handshake; `403 EBADCSRFTOKEN` = **exactly one handshake and one retry**, never a logout, never an unbounded loop. | Design only. No CSRF code is authorised (`O-11` pending). |

**Explicitly not approved by this instruction:**

| Item | Status |
| --- | --- |
| **`O-10` — NFR-23** | **APPROVED as a design (2026-11-02).** Corrected from 8 h to **12 h** and defined as the **normal absolute session lifetime** (`T2`); Remember Me remains a separate 30-day absolute ceiling. `T2` is unchanged; the text edit is a documentation-only change that is approved but **not yet applied**. | Design only. No runtime change; NFR-23's file still says 8 h until the edit lands. |
| **`O-12` — `S-1`** | **APPROVED as a design (2026-11-02).** `purpose` claim on both token classes, enforced in **both** verifiers; `sessionId` on refresh tokens; `authenticate` rejects any non-access token; regression tests for purpose separation and legitimate flows. | Design only. **Not implemented** (`O-11` pending); `C-10` is explicitly excluded (§ 13.12). |

**Deferred out of `DEC-6` on 2026-11-02:** `O-7`/`O-8`/`O-9` (`T3` exam duration cap, `T4` pre-exam login lead, `T5` submission grace). They are **academic product parameters, not authentication parameters**; the proposed 180 min / 60 min / 30 s remain unapplied. Destinations are proposed in § 13.12; no canonical requirement was moved.

**Still pending:** `O-11` — implementation authorisation (the only remaining `DEC-6` closure item). **`C-10` was approved and implemented on 2026-11-02** (canonical § 15; the proposal is preserved in § 14.2). The staged `O-11` plan, the `O-12` plan and the Phase 1 evidence reconciliation are in **§ 14**.

**`O-4`, `O-5` and `O-6`:** approved on 2026-11-02, exactly within the wording recorded above; the verification behind them is **§ 12**. **`O-10` and `O-12`:** approved on 2026-11-02 as designs, recorded in the table above and analysed in **§ 13**. Implementation remains **not authorised** (`O-11`); no runtime change has been made.

**Status after the approval.** `DEC-6` is **PARTIAL / OPEN**. Phase 1 remains **NO-GO**. The approved values and designs are **not implemented**; the current effective behaviour (2 h default / 30 d `rememberMe`, sliding under rotation, two cookie writers) remains in force. The original recommendation text in this pack is preserved; where it says `O-1`–`O-6` are unapproved, this § 0 supersedes it only as to those six statements.

**Session-deadline invariant (`INV-S1`, part of `O-4`).** The browser cookie `Max-Age`, the `refresh_tokens.expiresAt` row value and the PASETO refresh `exp` are **one absolute deadline**, computed once at authentication and inherited by every rotation. Every rewrite uses the remaining lifetime (`deadline − now`); a freshly calculated full TTL is a defect. See canonical § 13.2.

---

## 1. Executive summary

`DEC-6` has one approved **requirement** and, since 2026-11-02, three approved **values**: `T1` = 600 s, `T2` = 12 h absolute and Remember Me = 30 d absolute (`O-1`/`O-2`/`O-3`, § 0; the runtime `T1` is still 60 s), plus approved **design decisions** — `O-4` refresh-cookie persistence, `O-5` browser-cookie ownership, `O-6` CSRF lifecycle, `O-10` NFR-23 and `O-12` `S-1` token-purpose separation (§ 0). The requirement is: *"a login should survive a browser close; the brother should not have to log in again every time he reopens the browser."* (`[DOC]` § 3.8). `T3`–`T5` are **deferred to the academic domain**; implementation (`O-11`) remains open, and `C-10` remains unresolved.

What this inspection establishes:

1. **Browser-restart persistence already exists in the code and is not 2 h of "nothing".** Every cookie writer sets an explicit `maxAge`/`expires` (2 h default, 30 d with "remember me"), so the refresh cookie is *already persistent*, not a session cookie (`auth.controller.js:19-31`, `frontend/lib/session.js:32-52`, `proxy.js:169-190`). The canonical record's statement that "nothing implements it yet" (§ 3.8) is **factually wrong**; what is missing is the *duration* and the *alignment* between cookie, database row and token, not persistence itself.
2. **The three lifetimes disagree.** PASETO refresh expiry is `TOKEN_REFRESH_TTL` (default 7 d), the database session row expires after a hardcoded 2 h, and the browser cookie expires after a hardcoded 2 h — set again, from scratch, on every access-only refresh. Nothing derives one from another.
3. **`T2` as written ("12 h, absolute, non-sliding") is not implementable today** without either a schema addition or a small rotation change: the schema has no absolute-expiry anchor, and rotation mints a *new* session row with a *fresh* `expiresAt` (`auth.service.js:887-935`). In rotate mode the session already slides.
4. **The CSRF token is session-scoped while the refresh cookie is persistent.** The CSRF cookie has no `Max-Age` (`csrf.middleware.js:32-37`) and is bound to `sha256(refreshToken)` (`csrf.middleware.js:41-47`), so a browser restart keeps the login but loses the CSRF cookie, and a rotating refresh invalidates every outstanding CSRF token. This constrains what persistence can safely mean.
5. **One security defect is adjacent to this decision and must not be confused with it.** Refresh tokens are the same PASETO type, with the same keys, issuer and audience as access tokens, and carry no `sessionId`; `authenticate` only checks the session row *when* a `sessionId` claim exists. A refresh token therefore authenticates as a bearer access token and **bypasses revocation and session expiry** (§ 2.1, finding `S-1`). `DEC-6` does not cause this, but any "stay logged in for 12 h" decision inherits its risk.

### The minimum decisive set

| # | Decision | Status 2026-11-02 | Why it is required |
| --- | --- | --- | --- |
| `O-1` | `T1` access-token lifetime | **APPROVED** — 600 s (10 min), value only; runtime still 60 s | Sets the replay window and the refresh volume. |
| `O-2` | `T2` session lifetime **and its shape** (absolute vs sliding) | **APPROVED** — 12 h absolute, non-sliding, inherited by rotation | The only value that decides whether an exam can outlive its session. |
| `O-3` | `rememberMe` semantics after approval | **APPROVED (30-day absolute ceiling only)** — persistence clause remains `O-4` | Today `rememberMe` silently means "2 h" vs "30 d"; the requirement has no default story. |
| `O-4` | `DEC-6-R`: refresh-cookie persistence | **APPROVED** — persistent by default, one absolute deadline (`INV-S1`) | The approved requirement cannot be implemented coherently without it. |
| `O-5` | One cookie writer and one `SameSite` policy | **APPROVED** — Next is the sole browser-cookie writer; `Lax` throughout | Two writers already disagree (`lax` vs `none`). |
| `O-6` | CSRF lifecycle across a restart | **APPROVED** — session-scoped, automatic per-mutation handshake | Persistence and CSRF currently decay at different times. |
| `O-7` | `T3` exam cap | **DEFERRED** — academic domain | Upper bound on `T2`, but an academic product parameter, not an authentication one. |
| `O-8` | `T4` login lead | **DEFERRED** — academic domain | Second term in `T2 ≥ T3 + T4 + slack`; academic/operational, not authentication. |
| `O-9` | `T5` submit grace | **DEFERRED** — academic domain | Attempt-submission rule, not a session grace. |
| `O-10` | NFR-23 "8 h" correction | **APPROVED** — 12 h, normal absolute session lifetime | Follows from `O-2`; documentation-only, not yet applied. |
| `O-11` | Authorise the (small) implementation change set | **PENDING** | Approving values without the mechanism changes nothing. |
| `O-12` | Standalone `S-1` token-type fix | **APPROVED as a design** (separate defect) | A refresh token can still authenticate as an access token until implemented. |

**`O-1`–`O-6` are approved** (`O-1`–`O-3` as values, `O-4`–`O-6` as designs). Every other number in § 3, § 4 and § 7 is `[REC]` or `[OWNER]`. Nothing approved is **implemented** (`O-11`), and the runtime `T1` remains 60 s.

---

## 2. Verified current implementation

### 2.1 Token model and claims

| Fact | Evidence |
| --- | --- |
| Tokens are **PASETO v4.public**, one keypair, one issuer, one audience for both token kinds. | `backend/src/core/utils/auth.js:6-8`, `:63-95` (`generateAccessToken`), `:82-95` (`generateRefreshToken`); issuer/audience from `config/index.js` (`TOKEN_ISSUER`, `TOKEN_AUDIENCE`). |
| Access payload: `userId`, role claims (`role`, `roles`, `permissions`), **`sessionId`**, `iss`, `aud`, `exp`, `iat`, `nonce`. | `auth.service.js:398-402` and the five other issuance sites (see § 2.4). |
| Refresh payload: `userId` only — **no `sessionId`**, no token-type claim. | `auth.service.js:403-406`, `:620-623`, `:893-896`, `:1220-1223`, `:1506-1509`, `:1697-1700`. |
| `verifyAccessToken` and `verifyRefreshToken` are the **same function** (`decrypt`); nothing distinguishes the two token kinds. | `auth.js:96-160`, `:151-160`. |
| `authenticate` checks the session row **only if `decoded.sessionId` exists**. | `auth.middleware.js:46-55`. |

**Finding `S-1` — refresh token accepted as an access token (verified statically, not exploited):** a refresh token presented as `Authorization: Bearer …` or in the `accessToken` cookie passes `verifyAccessToken` (valid signature, `iss`, `aud`, unexpired), has no `sessionId`, so the revocation lookup is skipped entirely (`auth.middleware.js:47`), and `authenticate` proceeds with the loaded user. Consequences: `POST /auth/logout`, `DELETE /auth/sessions`, `DELETE /auth/devices` and manual revocation **do not** invalidate it; it stays valid until its own PASETO `exp` (7 d default, 30 d with `rememberMe`). No test covers this (`grep` over `backend/src/__tests__` finds none). This is a **separate defect**, not part of `DEC-6`, and this pack does not fix it.

### 2.2 What a "session" is

| Fact | Evidence |
| --- | --- |
| A session **is** a `refresh_tokens` row; its `id` is the `sessionId` carried in access tokens. | `prisma/schema.prisma:109-125`; `auth.middleware.js:47-53`. |
| Columns: `id`, `tokenHash` (unique), `userId`, `createdAt`, `expiresAt`, `lastUsedAt`, `userAgent`, `ipAddress`, `fingerprint`, `rememberMe`. | `schema.prisma:109-125`. |
| There is **no** absolute-expiry column, no parent/lineage column, and no `tokenFamily`. `createdAt` exists but is never used for expiry. | `schema.prisma:109-125`; `grep` for `createdAt` in expiry logic: none. |
| `expiresAt` is written as `now + (rememberMe ? 30 d : 2 h)` at **six** issuance sites, all hardcoded literals. | `auth.service.js:464`, `:678`, `:921`, `:1262`, `:1548`, `:1757`. |
| `TOKEN_REFRESH_TTL` is used **only** for the PASETO `exp` of the refresh token, never for the database row. | `auth.js:83` via `config.jwt.refreshExpires` (`config/index.js:110-114`). |
| Expired rows are removed only by a background job: run at boot, then every 6 h. | `token-cleanup.js:14-46`; `index.js:232`; default interval `6 * 60 * 60 * 1000`. |

### 2.3 Lifetime values in effect (non-rememberMe / rememberMe)

| Lifetime | Value | Where it is set | Configurable? |
| --- | --- | --- | --- |
| Access token (PASETO `exp`) | **1 min** / 1 min | `TOKEN_ACCESS_TTL` default `"1m"` (`config/index.js:17`, `.env.example:11`) | Yes, but the value is a development default. |
| Refresh token (PASETO `exp`) | **7 d** / **30 d** | `TOKEN_REFRESH_TTL` default `"7d"`; `rememberMe ? '30d'` overrides it (`auth.service.js:405`) | Yes for 7 d; the 30 d is a literal. |
| Database session (`expiresAt`) | **2 h** / **30 d** | Six hardcoded literals (`auth.service.js:464, 678, 921, 1262, 1548, 1757`) | **No.** `E-2` (approved, not implemented) is what would make it read configuration. |
| Browser refresh cookie | **2 h** / **30 d** | `auth.controller.js:28` (backend), `frontend/lib/session.js:35-44`, `proxy.js:176-190` | **No.** |
| Browser access cookie | **2 h** (backend, `B-5`) / **15 min** (frontend) | `auth.controller.js:73-81`, `lib/session.js:46-52`, `proxy.js:169-174` | **No.** |
| CSRF/anon cookies | session-scoped (`ps-csrf-token`), 24 h (`ps-anon-id`) | `csrf.middleware.js:14-23`, `:28-37` | No. |

`rememberMe` defaults to **false** (`schemas/auth.schemas.js:29`; `UserLoginClient.jsx:109` initialises the checkbox unchecked and mirrors it into `localStorage`).

### 2.4 Session creation sites (all six use the same two literals)

| Flow | Function | Lines |
| --- | --- | --- |
| Password login | `AuthService.login` | `auth.service.js:397-480` |
| OAuth (Google/Apple) | `AuthService.loginWithOAuth` | `:614-695` |
| Google legacy path | `AuthService.googleLogin` | `:1214-1280` |
| MFA completion | `AuthService.verifyMfa` | `:1499-1570` |
| Passkey login | `AuthService.finalizePasskeyLogin` | `:1679-1775` |
| Rotation (refresh) | `AuthService.refresh` | `:887-935` |

`MFA` and passkeys therefore inherit the same 2 h / 30 d semantics: any `T2` decision must cover all six sites, not only password login.

### 2.5 Refresh: two different behaviours behind one endpoint

`POST /api/auth/refresh` accepts `mode: 'rotate' | 'access_only'` (`auth.controller.js:211-215`).

| | `rotate` (default) | `access_only` |
| --- | --- | --- |
| Code | `AuthService.refresh` (`auth.service.js:715-955`) | `AuthService.refreshAccessOnly` (`:958-1060`) |
| Single-use | Yes — compare-and-set renames `tokenHash` to `consumed:<hash>` (`:902-916`) | No (`:1049-1054` updates `lastUsedAt`) |
| New session row | **Yes**, new `uuid` id, new `expiresAt = now + 2 h/30 d` (`:917-935`) | No; the same `sessionId` is kept (`:1041-1052`) |
| Effect on session expiry | **Slides forward** | Unchanged |
| Effect on CSRF binding | `sha256(refreshToken)` changes → all outstanding CSRF tokens become invalid | Unchanged |
| Used by the browser? | **No** | **Yes** — `proxy.js:130`, `lib/session.js:91-97`, `dal.js:66-107` all send `mode: "access_only"` |

Consequences that matter for `DEC-6`:

- Browser sessions **never rotate**, so the refresh token is valid for its whole `T2` without single-use enforcement, and reuse detection is effectively never exercised by the app itself.
- The rotating path **already slides** the session (`expiresAt` is recomputed from `now`), which contradicts `system_architecture.md:281` ("the refresh-token lifetime is fixed at issuance… sliding expiry… is rejected").
- Rotation leaves the old row behind (renamed, not deleted). That row still satisfies `authenticate`'s presence check for access tokens minted with the old `sessionId`, and it still appears in `GET /api/auth/sessions` (`auth.controller.js:687-715` selects all rows with no `consumed:` filter) as a phantom session.

### 2.6 Cookies: two independent writers

| Writer | Attributes | Used by the browser? |
| --- | --- | --- |
| Backend `AuthController.getCookieOptions` (`auth.controller.js:19-31`) | `httpOnly: true`; `secure` only in production; `sameSite: 'none'` in production, `'lax'` otherwise; `maxAge` 2 h/30 d; `path: '/'`; **no `Domain`** | Direct API clients only. The Next server actions do **not** forward the login `Set-Cookie` (they forward only the CSRF cookies: `actions/auth.js:232-238`, `persistBackendCookies`). |
| Frontend `createSession` (`lib/session.js:32-52`) | `httpOnly: true`; `secure` in production; `sameSite: 'lax'` **always**; `expires` (persistent) 2 h/30 d refresh, **15 min access**; `path: '/'`; no `Domain` | **Yes** — this is the deployed browser's cookie. |
| `proxy.js:169-190` | Rewrites `accessToken` (15 min) and, when present, `refreshToken` (2 h/30 d) after an access-only refresh | Yes, on navigation. |

Verified consequences:

- The refresh cookie is **persistent in both writers** — the approved requirement is already partly delivered, for 2 h by default and 30 d with "remember me".
- The `B-5` defect (access cookie set with the refresh lifetime) remains in the backend writer (`auth.controller.js:73-81`); the frontend writer uses 15 min, which does not match the 1 min PASETO TTL either.
- Clearing uses `path: '/'` only (`auth.controller.js:237-259`), which is sufficient because no `Domain` is set.
- The proxy re-sets the refresh cookie to `now + 2 h` on **every** access-only refresh while the database row keeps its original `expiresAt`. The cookie can therefore outlive the server session by up to 2 h; the next refresh then fails `401` and both cookies are cleared (`auth.controller.js:237-239`, `proxy.js:144-146`).

### 2.7 CSRF, and why persistence and CSRF decay differently

| Fact | Evidence |
| --- | --- |
| Double-submit via `csrf-csrf`; `X-CSRF-Token` header required for mutations. | `csrf.middleware.js:29-47`; `index.js:134-159`. |
| The session identifier is `sha256(refreshToken)` when a refresh cookie exists, else the anonymous id. | `csrf.middleware.js:41-47`. |
| `ps-csrf-token` is `httpOnly` and has **no `maxAge`** → a **session cookie**, discarded on browser close. | `csrf.middleware.js:32-37`. |
| `ps-anon-id` is persistent for 24 h. | `csrf.middleware.js:14-23`. |
| `/auth/refresh`, `/auth/logout`, `/auth/test*` are CSRF-exempt but require an allow-listed `Origin` or `Referer`. | `index.js:139-157`. |
| The frontend obtains a token through `GET /api/auth/csrf` → backend `/auth/csrf` with `x-action-secret`, forwarding `Set-Cookie`. | `frontend/app/api/auth/csrf/route.js:6-38`. |

Therefore: **after a browser restart the login survives but the CSRF cookie does not.** Reads work; the first mutation needs a fresh handshake. Today this is implicit (the client calls `getCsrfConfig()` per action), but it is nowhere documented as a consequence of persistent login.

### 2.8 Frontend refresh and retry paths

| Fact | Evidence |
| --- | --- |
| `verifySession()` order: `Authorization` header → `accessToken` cookie; if no access token or it fails → `refreshAccessOnly()`; if it expires within **15 s** → deduped proactive refresh. | `data-access/auth/dal.js:47-113`. |
| The dedupe key is `accessDecoded.id`, which is **undefined** (the claim is `userId`) → all requests share one key. This is the already-approved `F-4`/`DEC-8` defect, **not yet fixed**. | `dal.js:100`; `[DOC]` § 3.10. |
| `refreshAccessOnly()` returns the new access token to the caller but **does not write any cookie or header**. `DEC-9`/`E-5` is approved but **not implemented**. | `lib/session.js:79-115`. |
| The `proxy.js` matcher excludes `/api`, so route handlers get no middleware refresh. | `proxy.js:196-201`. |
| Any non-5xx refresh failure in the proxy clears both cookies. | `proxy.js:140-146`. |
| A page navigation after access expiry costs one `/auth/refresh` and one page render; a route-handler request after expiry costs one refresh **per request** (no persistence). | `[VERIFIED — derived]` from the three facts above. |

### 2.9 Logout, revocation, multi-device

| Behaviour | Evidence | Notes |
| --- | --- | --- |
| `POST /auth/logout` deletes the row matching the presented refresh cookie and blacklists its hash (reason `User logout`, non-critical). | `auth.service.js:1070-1110` | Controller clears both cookies (`auth.controller.js:237-259`). |
| Access tokens carrying a **deleted** `sessionId` are rejected on the next request. | `auth.middleware.js:47-53` | Effective because the row lookup is a presence check. |
| Access tokens carrying a **consumed/rotated** `sessionId` keep working (the row still exists). | same | Bounded by the access TTL. |
| A refresh token used as an access token is never checked at all. | § 2.1 `S-1` | Outlives all revocation. |
| `DELETE /auth/sessions` (logout-all-others) deletes and blacklists every other row. | `auth.controller.js:773-830` | Includes `consumed:` phantom rows. |
| `DELETE /auth/devices` revokes by device, keyed on the current refresh hash. | `device.controller.js:47-66` | Requires the refresh cookie. |
| A new login on the same fingerprint deletes that fingerprint's earlier rows (one session per device). | `auth.service.js:228-249` | No-op when the client sends no fingerprint. |
| Reuse of a rotated token is treated as "not in DB" (401 + audit), **not** as the nuclear all-sessions revocation. | `auth.service.js:777-796`, `:902-916` | The nuclear path only fires for **blacklisted** hashes (`:737-775`). |

### 2.10 Browser-restart and expiry matrix (verified behaviour)

| Situation | What actually happens |
| --- | --- |
| Browser closed and reopened within 2 h, `rememberMe = false` | Refresh + access cookies persist → proxy refreshes (`access_only`) → user stays logged in. **Persistence already works.** |
| Reopened after 2 h | Refresh cookie is still in the jar until its own expiry (it was re-set by the last access refresh), but the **database row** expired → `401` → cookies cleared → login required. |
| Reopened with `rememberMe = true` | DB row and cookie both 30 d (cookie slides on each refresh; the row does not, except under rotation, which the browser never uses) → stays logged in up to 30 d. |
| Cookie survives, session expired | `401` + cookie clear. No silent recovery. |
| Session valid, cookie discarded (user cleared cookies, different browser) | No recovery path; the row lingers until `expiresAt`/cleanup and appears as an active session. |
| First mutation after a restart | CSRF cookie is gone → the frontend must re-run `/api/auth/csrf`; if it does not, the mutation is rejected. |
| Absolute session cap | **None exists.** `expiresAt` is the only bound; rotate mode resets it; access-only mode does not. |

### 2.11 Configuration and environment

- `TOKEN_ACCESS_TTL` and `TOKEN_REFRESH_TTL` are the only documented TTL variables (`.env.example:11-12`).
- The non-rememberMe **2 h** session has **no variable**; `TOKEN_REFRESH_TTL` does not control it. `implementation_roadmap.md:64` (item 1.9) therefore asks to document a variable that does not govern the session it is meant to size.
- Production guard: `APP_URL` must be `https://` and `ENABLE_TEST_ROUTES` must be false (`config/index.js:105-112`).
- Exam parameters (`T3`, `T4`, `T5`) have **no implementation at all**: the schema has 24 models, all auth/account/platform (no `Assessment`, `Enrollment`, `StudentProfile`), and `ATTEMPT_SUBMIT_GRACE_SECONDS` exists in no code file and no env example.

---

## 3. T1–T5 decision table

Current requirement column = canonical text; "current implementation" = verified above. Only `T1`, `T2` and the Remember Me ceiling are approved (as values); no other value in the "recommended" column is approved.

| Decision | Current requirement | Current implementation | Recommended value | Alternative | Consequence | Owner status |
| --- | --- | --- | --- | --- | --- | --- |
| **T1** Access-token lifetime | "T1 = 10 min" — **APPROVED 2026-11-02 as `O-1`** (`[APPROVED]`; canonical § 12); value only, so the existing 60 s default must be preserved until `O-11` | **1 min** (`TOKEN_ACCESS_TTL=1m`); revocation and role changes are enforced per request from the DB (`auth.middleware.js:47-89`) | **600 s (10 min)** | 300 s (5 min) for a tighter replay window at ~2× refresh volume | Higher `T1` widens only the replay window of a stolen **access** token, not the revocation window; it cuts exam-path refresh traffic roughly 10× | **APPROVED AS A VALUE (2026-11-02); implementation NOT authorised (`O-11`); runtime still 60 s**; full verification in § 3.1.1 |
| **T2** Session lifetime **and shape** | "T2 = 12 h (session, absolute)" — **APPROVED 2026-11-02 as `O-2`** (`[APPROVED]`; canonical § 11) | **2 h** DB row (`rememberMe` false) / **30 d**; **sliding in rotate mode** (`auth.service.js:917-935`), fixed in `access_only` mode; **no absolute cap exists** | **12 h absolute, non-sliding**, written at login and inherited by rotation — **approved value** | 8 h absolute (NFR-23's legacy figure); or 12 h sliding idle with a 30 d absolute ceiling (contradicts the approved "absolute, non-sliding" shape) | Decides whether a 180-min exam started 60 min after login fits (2 h fails today; 12 h leaves 9 h of slack) | **APPROVED AS A VALUE (2026-11-02); implementation NOT authorised (`O-11`)** |
| **T3** Maximum exam duration | "T3 = 180 min (product cap)" proposed; **not approved** (`[DOC]` § 7.3) | **Unimplemented.** No assessment model, validator or route; the "1–600 min" figure refers to a design-time validator (`closure` A-2) | **180 min cap**, nominal 90 min | 120 min cap | Bounds `T2`; a 600-min cap cannot be covered by any sane session | **OWNER APPROVAL REQUIRED** |
| **T4** Pre-exam login lead | "T4 = 60 min" proposed; **not approved**; "undefined in every document" | **Unimplemented and undocumented** in operational terms | **60 min**, documented | 30 min (matches the O-A "login shortly before" mitigation, which is rejected) | Turns the sizing rule `T2 ≥ T3 + T4 + slack` into a testable criterion | **OWNER APPROVAL REQUIRED** |
| **T5** Submission grace after `expiresAt` | "T5 = 30 s, separate from any session grace (there is none)" proposed; **not approved** | **Unimplemented.** `system_architecture.md:525` lists `ATTEMPT_SUBMIT_GRACE_SECONDS` default `30` as a *proposed* config key, not code | **30 s** via `ATTEMPT_SUBMIT_GRACE_SECONDS` | 60 s on slow networks | Absorbs network latency at the deadline; must never be described as session recovery | **OWNER APPROVAL REQUIRED** |

**Remember Me is not a `T1`–`T5` row.** The owner approved its 30-day absolute ceiling as `O-3` on 2026-11-02 (canonical § 11): it applies only when the user explicitly selects it, is non-sliding, and rotation inherits the original deadline. The pack's claim that persistence itself no longer depends on it is `DEC-6-R` (`O-4`) and remains unapproved.

### 3.1 Per-item detail

**T1 — access token.** *Requirement:* 10 min — **approved as a value on 2026-11-02 (`O-1`)**, with the current 60 s default preserved until `O-11`. *Implemented:* 1 min, a development default; token issuance at `auth.js:56-70`, verification at `auth.js:106-141`. *Dependencies:* none on rotation or cookies; it multiplies refresh requests (§ 2.8), so it interacts with `DEC-9` (not implemented) and the refresh limiter (`refreshLimiter`, 100/min per token hash, `rate-limit.middleware.js:77-90`). *Consequences:* at 1 min and no access-cookie persistence, a route-handler request after expiry refreshes on every request; at 10 min with `DEC-9` implemented, refreshes fall to roughly one per ten minutes. *Recommended:* 600 s — **approved as a value (`O-1`), not applied**. *Alternative:* 300 s (not selected).

### 3.1.1 `T1` — access-token lifetime (APPROVED — VALUE ONLY)

> **Status 2026-11-02 — APPROVED AS A VALUE ONLY (`O-1`).** The owner approved **`T1` = 600 seconds (10 minutes)**, configured as `TOKEN_ACCESS_TTL=10m` (equivalently `600s`), recorded in the canonical `phase_0_2_3_owner_decisions.md` § 12. The value takes effect only after a separately authorised implementation under `O-11`; until then the effective runtime lifetime remains **60 seconds** (`TOKEN_ACCESS_TTL=1m`). `DEC-6` remains **PARTIAL / OPEN**, Phase 1 remains **NO-GO**, and no code, configuration, environment, cookie, schema, migration or database change was made. The verification content below is unchanged.

#### 3.1.1.1 Verified current behaviour — the ten questions

All answers below were verified by reading the implementation, not from documentation.

| # | Question | Verified answer |
| --- | --- | --- |
| 1 | Does the middleware enforce the access token's real expiration on every request? | **Yes.** `authenticate` calls `verifyAccessToken` (`auth.js:137-141`) → `decrypt` (`auth.js:106-135`) → PASETO `V4.verify` → `assert_payload` (`paseto/lib/help/assert_payload.js:108-122`, clock tolerance `0`), plus a second explicit `exp <= Date.now()` check (`auth.js:111-113`). Verification happens before any database access. |
| 2 | Can an expired access token pass because of a DB/session lookup or fallback? | **No for an expired access token.** Verification precedes every lookup, so no session row can revive it. Two separate caveats: (a) `authenticate` checks that the session row **exists**, not that `refresh_tokens.expiresAt` is still in the future (`auth.middleware.js:51-59`), so a still-valid access token can outlive its session by up to `T1` (`C-10`); (b) `S-1` — a **refresh** token is accepted as an access token (same key, issuer and audience, no type claim) and carries no `sessionId`, so the revocation lookup is skipped. Neither caveat revives an expired access token. |
| 3 | Does revocation happen independently of access-token expiry? | **Yes.** All seven production access tokens carry `sessionId`; `authenticate` looks the row up and rejects when it is gone (`auth.middleware.js:51-59`). Logout deletes the row (`auth.service.js:1086-1088`). User existence, `isActive`, `deletedAt`, roles and permissions are re-read on every request (`:62-126`). Revocation is immediate and does not wait for `exp`. |
| 4 | How often does the frontend refresh under normal navigation? | **At most once per navigation, not per API request.** The proxy matcher excludes `/api`, `_next` and static assets (`proxy.js:204-207`). Each page navigation checks `/auth/session-status` (`lib/session.js:10-27, 69-71`) and refreshes only when that check fails (`proxy.js:113-145`). `verifySession` is React-`cache()`d per request (`dal.js:42`), so several calls in one render cause one check. |
| 5 | Is refresh once per API request, once per expired session, or another mechanism? | **Per navigation plus per DAL call.** The proxy refreshes when the access cookie is invalid (`proxy.js:113`); the DAL refreshes when `decrypt` fails or the token is within **15 s** of expiry (`dal.js:14, 72-104`). The DAL path calls `refreshAccessOnly()`, which returns the new token but **never writes the access cookie** (`lib/session.js:76-115`), so that refresh is discarded and repeats on the next request until `DEC-9`/`E-5` is implemented. |
| 6 | Can simultaneous requests create refresh races? | **Yes, but no session fork.** The browser always sends `mode: "access_only"` (`proxy.js:128`), which does not rotate (`auth.service.js:958-1067`), so concurrent navigations reuse the same refresh token and all succeed. Rotating clients serialise on the compare-and-set (`auth.service.js:904-915`): exactly one wins; the loser gets a plain `401`. The proxy has no dedupe; the DAL's `inFlightRefresh` is per Node process and keyed on `accessDecoded.id`, a field the session payload does not contain — this is `DEC-8`/`F-4`, out of `T1` scope. |
| 7 | What happens when refresh fails? | **Browser path:** the controller clears both cookies on any refresh error (`auth.controller.js:236-239`); the proxy clears them for HTTP < 500 (`proxy.js:139-141, 196-199`) and, on 5xx/network error, keeps them but still redirects protected routes to `/auth/login` (`proxy.js:150-151`). **DAL path:** returns `isAuth:false` (`dal.js:57-84`). There is no retry or backoff. |
| 8 | Does shortening `T1` materially increase refresh traffic or reliability risk? | **Traffic: linearly, but small in absolute terms.** At 30 active clients and one refresh per client per `T1`: 60 s ≈ 30/min, 300 s ≈ 6/min, 600 s ≈ 3/min. `refreshLimiter` allows 100/min per refresh-token hash (`rate-limit.middleware.js:77-90`), so it is not the constraint. **Reliability: yes, proportionally** — every refresh is a chance to hit the cookie-clearing failure path in Q7, and the unpersisted DAL refresh repeats until `DEC-9` is implemented. |
| 9 | What is the realistic security benefit of 300 s over 600 s? | **Modest.** It halves a stolen access token's replay window (10 → 5 min) while the session is live and revocation has not happened. It does not touch the dominant exposures: the refresh token (PASETO 7 d default / 30 d `rememberMe`; row 2 h / 30 d) and `S-1`. Both values are far shorter than the refresh lifetime. |
| 10 | Are long-running requests or workflows affected? | **No.** The token is checked once at request start; nothing re-validates mid-flight, and there is no SSE or WebSocket endpoint in `backend/src`. A long exam does not need one token to live 180 min: every action is a new request and is refreshed by the proxy, subject to the session (2 h today; approved `T2` = 12 h, not implemented). The only effect of a long idle period is one extra refresh round trip on the next action. |

#### 3.1.1.2 Creation and validation paths

| Stage | Exact path |
| --- | --- |
| Configuration | `TOKEN_ACCESS_TTL` Zod default `'1m'` (`core/config/index.js:17`), exposed as `config.jwt.accessExpires` (`:129-134`); `.env.example:11` sets `"1m"`; `backend/.env` contains no `TOKEN_ACCESS_TTL`, so the effective value is the default. |
| Parsing | `parseExpiration` (`core/utils/auth.js:37-54`). Accepts `<positive integer><s\|m\|h\|d>` only; a bare `"600"` throws `Unsupported expiration unit`. `600 s` must be written `10m` or `600s`. |
| Issuance | `generateAccessToken` (`auth.js:56-70`): `exp = Date.now() + lifetime`, plus `iss`, `aud`, `iat`, `nonce`. There is **no** `purpose`/`type` claim (the `S-1` root cause). |
| Production issuance sites (7) | `login` (`auth.service.js:398`), `loginWithOAuth` (`:615`), `refresh` (`:888`), `refreshAccessOnly` (`:1044`), `googleLogin` (`:1215`), `verifyMfa` (`:1500`), `finalizePasskeyLogin` (`:1692`). All seven pass `sessionId`. `encrypt()` (`auth.js:88-104`) is a legacy bridge with **no call site** in `backend/src`. |
| Validation | `verifyAccessToken` (`auth.js:137-141`) → `decrypt` (`:106-135`) → PASETO `V4.verify` (`paseto/lib/v4/verify.js:8-18`), which asserts `exp` (`paseto/lib/help/assert_payload.js:108-122`); `decrypt` then repeats the expiry, issuer and audience checks manually. |
| Enforcement | `authenticate` (`core/middlewares/auth.middleware.js:23-132`): Bearer header or `accessToken` cookie (`:33-42`), verification (`:48`), session-existence check (`:51-59`), user and authorization reload (`:62-126`). |
| Tests | `token-claims.test.js:95-104` proves an expired token with valid `iss`/`aud` is rejected; `authn-audit-fixes.test.js:332+` proves atomic rotation. **No test asserts the configured `T1` value**, so changing it has no coverage today. |

#### 3.1.1.3 Every expiry in the access-token lifecycle

| # | Bound | Where | Current value | Effect on an access token |
| --- | --- | --- | --- | --- |
| 1 | `TOKEN_ACCESS_TTL` | `config/index.js:17, 132` | **60 s** | Read only at signing; determines #2. |
| 2 | PASETO `exp` claim | `auth.js:58, 64` | **60 s** | Enforced on every request (`assert_payload`, tolerance `0`). |
| 3 | Manual expiry check | `auth.js:111-113` | same instant | Duplicate defence on every request. |
| 4 | Access cookie lifetime | backend `auth.controller.js:28` (2 h / 30 d); Next `lib/session.js:41` and `proxy.js:180` (15 min) | **Longer than the token in every writer** | Governs browser retention only; a stale cookie just triggers a refresh. |
| 5 | Refresh-token PASETO `exp` | `auth.js:72-86` | 7 d default / 30 d `rememberMe` | Bounds the refresh token, not the access token. |
| 6 | `refresh_tokens.expiresAt` | `schema.prisma:109-125`; checked at `auth.service.js:787, 1008` | 2 h / 30 d | Checked only at `/auth/refresh`; **not** checked by `authenticate` (`C-10`). |
| 7 | Blacklist `expiresAt` | `schema.prisma:127+`; `token-cleanup.js` | mirrors the row | Cleanup only; not consulted by `authenticate`. |
| 8 | Cleanup job | `index.js:232`; `token-cleanup.js:7-37` | every 6 h | Deletes expired rows; does not extend or shorten access tokens. |

#### 3.1.1.4 Current configured/implemented value

**60 seconds (`TOKEN_ACCESS_TTL=1m`).** The pack's earlier "1 min" row is correct; the "10 min" figure has never been implemented. `backend/.env` does not override the key and `docker-compose.yml` does not set it, so 60 s is the effective default in this workspace. A production deployment may override it; that configuration was not available for inspection and is listed as an assumption in § 3.1.1.9.

#### 3.1.1.5 300 s vs 600 s

| Criterion | 300 seconds | 600 seconds |
| --- | --- | --- |
| Stolen-token exposure window | ≤ 5 min, only while the session is live and revocation has not occurred | ≤ 10 min under the same conditions |
| Refresh frequency | 12 per hour per active client (≈ 6/min at 30 clients) | 6 per hour per active client (≈ 3/min at 30 clients) |
| Frontend reliability | 5× fewer refreshes than today, but 2× more than 600 s; more exposure to the cookie-clearing failure path and to the unpersisted DAL refresh (`DEC-9`) | 10× fewer refreshes than today; the fewest failure opportunities of the three values |
| Concurrent refresh risk | Unchanged in kind: `access_only` is idempotent; volume doubles relative to 600 s but stays far below the 100/min limiter | Lowest volume; same idempotent `access_only` behaviour |
| User experience | Invisible; one extra refresh round trip on long-idle actions | Invisible; fewest cold-action round trips |
| Operational complexity | One environment value; no schema or code change required by `T1` itself | Identical |
| Security benefit | Halves the access-token replay window vs 600 s; does not address the refresh token or `S-1` | The larger of the two windows, still 1/72nd of the approved 12 h session and far below the refresh-token lifetime |
| Fit with approved `T2` | Fine | Fine; `T1` is independent of `T2` and of rotation |

#### 3.1.1.6 Recommendation

**`T1` = 600 seconds (10 minutes)**, configured as `TOKEN_ACCESS_TTL=10m` (or `600s`). **APPROVED as a value on 2026-11-02 (`O-1`); not implemented, and the runtime value remains 60 s.**

Technical rationale, based on the verified code:

1. `T1` is a **replay-window parameter only**. Revocation, role changes and account state are enforced per request from the database (`auth.middleware.js:48-126`), so `T1` does not delay any of them. This is the decisive fact: the usual argument for a very short access token — "so a revoked user loses access quickly" — does not apply to this codebase.
2. The dominant token exposures are **not** `T1`: the refresh token lives 7 d (PASETO) / 2 h–30 d (row), and `S-1` lets a refresh token authenticate as an access token. Moving `T1` from 600 s to 300 s changes a secondary exposure by five minutes while leaving those untouched.
3. Every refresh is a chance to hit the **cookie-clearing failure path** (`auth.controller.js:236-239`; `proxy.js:139-141`) and, for DAL-originated refreshes, to repeat because the new access cookie is never persisted (`lib/session.js:76-115`, `DEC-9`/`E-5` not implemented). Fewer refreshes is therefore a real reliability gain, and 600 s halves the attempts relative to 300 s (and cuts them 10× relative to today's 60 s).
4. 300 s remains defensible if the owner weights the stolen-access-token replay window above refresh reliability. It is **not** technically required by anything in the implementation.

#### 3.1.1.7 Consequences of approval and of rejection

**Recorded outcome — the owner approved `T1` = 600 s as a value only (`O-1`, 2026-11-02):**

- The decision is recorded as a **value only**. Implementation remains gated by `O-11`; until an authorised change lands, the effective lifetime stays **60 s**.
- The eventual change is one configuration value per environment (`TOKEN_ACCESS_TTL=10m`), plus `.env.example` if the default is to change; no schema, migration or dependency change is required.
- Access-token refresh volume falls ~10× from today; the replay window for a stolen access token becomes 10 min; revocation behaviour is unchanged.
- `O-5`'s access-cookie alignment remains a separate decision. The access cookie already outlives the token in every writer, so `T1` = 600 s does not require a cookie change to function.

**Had the owner rejected `T1` = 600 s (not the recorded outcome):**

- `T1` remains an **open decision**, and the effective value remains the 60 s development default — which is not a deliberate security choice and is the highest-refresh, highest-failure-exposure option.
- Refresh traffic stays at its current maximum, and the `DEC-9` repeat-refresh penalty remains at its worst.
- `DEC-6` cannot close and Phase 1 remains **NO-GO**.
- Rejection does not by itself select 300 s. If the owner prefers a smaller window, `T1` = 300 s must be approved explicitly; otherwise the 60 s default persists.

#### 3.1.1.8 Exact owner approval statement

**Label: `[APPROVED — VALUE ONLY]` (2026-11-02). The exact statement the owner approved is recorded below.**

> **`O-1` — `T1` access-token lifetime.** I approve **`T1` = 600 seconds (10 minutes)**, configured as `TOKEN_ACCESS_TTL=10m` (equivalently `600s`). I understand that this value takes effect only when implementation is authorised under `O-11`, and that until then the effective lifetime remains 60 seconds. This approval changes `T1` only; it does not approve `T2`, Remember Me, refresh-token or cookie lifetimes, `DEC-6-R`, `O-5`, `O-6`, `O-10`, `O-11`, `O-12` (`S-1`), or any other decision.

The 300 s alternative was **not** selected and remains unapproved:

> **`O-1` (alternative) — `T1` access-token lifetime.** I approve **`T1` = 300 seconds (5 minutes)**, configured as `TOKEN_ACCESS_TTL=5m` (equivalently `300s`), on the same terms: value only, implementation still gated by `O-11`, effective lifetime unchanged until then.

#### 3.1.1.9 Verified facts vs assumptions

**Verified by code reading:** the 60 s effective value; all seven issuance sites; every expiry location in § 3.1.1.3; per-request verification and revocation; the `access_only` browser path; the rotation compare-and-set; the cookie-clearing failure path; the unpersisted DAL refresh; the absence of SSE/WebSocket endpoints; the absence of a test asserting the configured `T1`.

**Assumptions (not verified):** refresh-frequency figures assume one refresh per active client per `T1` with no retries; the probability of a transient refresh failure is not measured (`A-3` remains open); the production environment may override `TOKEN_ACCESS_TTL`, and only `backend/.env`, `backend/.env.example` and `docker-compose.yml` were inspected.

#### 3.1.1.10 `C-10` — unresolved implementation requirement (recorded 2026-11-02, not fixed)

`C-10` is the gap between "the access token is valid" and "the session is valid": `authenticate` checks that the `refresh_tokens` row **exists** (`auth.middleware.js:51-59`) but never checks that its `expiresAt` is still in the future. A still-valid access token therefore outlives its session by up to `T1`.

Recorded requirement for the eventual authorised session-lifecycle work:

1. An authenticated request must **not** be accepted merely because its access token is still cryptographically valid.
2. The associated session must also be **valid and unexpired**.
3. An **expired or revoked session** must be rejected even if the access token has not reached its own `exp`.
4. The behaviour must be **tested at the session-expiration boundary** — a request carrying a valid access token for an expired session must be rejected.

**Not fixed by `O-1`.** `O-1` approves a value, not a mechanism. `C-10` remains open, `O-11` remains pending, and none of this is part of `O-12`/`S-1` or of `DEC-9` access-token persistence.

**T2 — session.** Detailed separately in § 5 because its *shape* is the real decision. *Approved 2026-11-02 (`O-2`):* 12 h **absolute**, non-sliding, inherited across rotation, no idle timeout. *Not implemented:* the schema has no absolute anchor and rotation still recomputes `expiresAt` (§ 5.4, option A). *Alternative rejected by the approval:* keep 2 h (a 180-min exam plus 60-min lead cannot fit) or use sliding 12 h (contradicts "absolute, non-sliding"). Implementation remains blocked on `O-11`.

**T3 — exam cap.** *Requirement:* proposal 180 min, nominal 90. *Implemented:* nothing; there is no academic schema yet. *Dependency:* it is the dominant term in `T2`. *Consequences of leaving it open:* exam sizing cannot be finalised and `T2` cannot be justified arithmetically. *Recommended:* 180 min. *Alternative:* 120 min, which forces `T2` down but compresses realistic exam formats. **Owner approval required.**

**T4 — login lead.** *Requirement:* a documented operational allowance; currently undefined everywhere. *Implemented:* nothing. *Dependency:* second term in `T2`. *Consequences:* without it, "log in shortly before the exam" becomes an undocumented proctor rule (option O-A, rejected in `closure` § A-2). *Recommended:* 60 min. *Alternative:* 30 min, at the cost of penalising early arrivals. **Owner approval required.**

**T5 — submit grace.** *Requirement:* 30 s, orthogonal to session recovery. *Implemented:* nothing; no `ATTEMPT_SUBMIT_GRACE_SECONDS` key exists. *Dependency:* none on `T2`; mis-implementing it as a session grace would be a security regression. *Consequences:* a submission at the deadline boundary currently has no defined behaviour because there is no attempt model. *Recommended:* 30 s. *Alternative:* 60 s. **Owner approval required.**

---

## 4. `DEC-6-R` — refresh-cookie persistence (separate decision)

`DEC-6-R` is **not** part of `T1`–`T5`. It answers one question: *what makes the login survive a browser close, and how is that bounded?* **Status 2026-11-02:** `O-4` is **APPROVED** — persistent by default with one absolute deadline (`INV-S1`), Remember Me raising the ceiling only, and no extension on rewrite or rotation. Implementation is **not authorised** (`O-11`).

### 4.1 The five distinguishable concerns

| Concern | What it means | Current state (`[VERIFIED]`) |
| --- | --- | --- |
| **R-1 Browser-cookie persistence** | Whether the refresh cookie carries `Max-Age`/`Expires` (persists) or not (dies with the browser session) | **Persistent today**, 2 h or 30 d, in all three writers |
| **R-2 Server-side refresh-token/session lifetime** | The `refresh_tokens.expiresAt` bound that `/auth/refresh` enforces | 2 h or 30 d, hardcoded; independent of the cookie |
| **R-3 Absolute session lifetime** | A hard ceiling from first authentication that no refresh may extend | **Does not exist**; rotation resets `expiresAt` |
| **R-4 Idle session lifetime** | A bound from last use | **Does not exist**; `lastUsedAt` is written but never enforced (except as a 6 h cleanup of expired rows) |
| **R-5 Rotation and revocation** | Single-use refresh, reuse handling, logout, logout-all | Rotation exists but the browser never uses it; logout deletes one row; revoked sessions are enforced per request *except* via `S-1` |

A persistent cookie is **not** an indefinitely valid session. `R-1` without `R-2`/`R-3` alignment is exactly today's bug: the cookie can outlive the row (§ 2.6), producing a silent logout cliff at 2 h.

### 4.2 Options

| Option | Description | Verdict |
| --- | --- | --- |
| **A. Persistent by default, aligned** | No `rememberMe` gate for persistence; cookie `Max-Age` = the remaining absolute session lifetime; `rememberMe` only raises the ceiling to 30 d | **`[APPROVED]` — `O-4`, 2026-11-02**, exactly as described, with `INV-S1`; implementation gated by `O-11`. |
| B. `rememberMe`-gated persistence | Refresh cookie is a session cookie unless the box is ticked | Rejected: the requirement says the brother should not have to log in again; making him tick a box is the current behaviour that prompted the decision |
| C. Persistent for a long fixed period (e.g. 90 d) regardless of activity | Simpler, no renewal logic | Rejected: a stolen laptop keeps a live session for a quarter; also contradicts NFR-22's handling of shared machines |
| D. Persistent cookie + sliding 12 h idle, no absolute cap | Matches "active users never get logged out" | Rejected for the MVP: needs an idle check at refresh and removes the exam-safety ceiling |

### 4.3 Recommended semantics (`[REC]` unless marked `[APPROVED]`)

1. **R-1 Browser-cookie persistence — persistent, by default.** `[APPROVED]` (`O-4`, 2026-11-02). `refreshToken` cookie: `Max-Age` = **remaining** time to the session's absolute deadline, computed by the server at every write. No `rememberMe` gate for persistence; a rewrite or rotation never extends the deadline.
2. **R-2 Server-side lifetime — one source of truth.** `[APPROVED]` as the `O-4` invariant (`INV-S1`, 2026-11-02); implementation **not authorised** (`O-11`). The `refresh_tokens.expiresAt` value and the cookie `Max-Age` are the **same number**, written from one configuration value; the PASETO refresh `exp` is set to the same instant so the three cannot drift.
3. **R-3 Absolute session lifetime — `T2` = 12 h** from first authentication, **non-sliding**, inherited unchanged by rotation (see § 5.4). `rememberMe = true` raises the absolute ceiling to **30 d** for that session only. **APPROVED as values and shape (`O-2`/`O-3`, 2026-11-02); not implemented (`O-11`).**
4. **R-4 Idle lifetime — none in the MVP.** `[APPROVED]` as part of `O-2`: the absolute bound is the idle bound. If the owner later wants an idle timeout, it must be an additional bound, never a replacement.
5. **R-5 Rotation and revocation — unchanged in mechanism.** `[REC]`; the deadline-inheritance rule is `[APPROVED]` in principle under `O-2`/`O-3`, but no code change is authorised (`O-11`).
   - The browser path keeps `mode: "access_only"` so the CSRF binding survives (rotating mid-exam invalidates every CSRF token — `[VERIFIED]` § 2.7).
   - Rotation stays single-use (compare-and-set), for non-browser clients.
   - Rotation **inherits** the parent `expiresAt` instead of recomputing `now + 2 h`; it may issue a new `sessionId` (so revocation stays per-session) but must not extend the absolute deadline.
   - Logout deletes the current row and blacklists the hash; logout-all deletes the rest; both continue to take effect on the next request through `authenticate`.
   - Access cookies are never given the refresh lifetime (`B-5` fixed), and `DEC-9` persistence writes them with the same attributes.

### 4.4 Consequences to state explicitly in the approval

- A persistent cookie is a **shared-device** risk: on a classroom machine the session survives a browser restart for up to `T2`. Mitigation: the 12 h ceiling, per-session revocation from `/security`, and `rememberMe` being opt-in for the 30 d case.
- Persistence does not survive **cookie clearing**, private windows, or a different browser profile. No recovery channel exists; re-login is the only path. That is acceptable and must be documented.
- The CSRF cookie stays session-scoped. **Persistence therefore implies a CSRF re-handshake before the first mutation after a restart** (`O-6`). The alternative — a persistent CSRF cookie — would keep a CSRF secret alive for 12 h with no security benefit, because the token is re-derivable from the refresh cookie hash.

---

## 5. `T2` — detailed analysis

### 5.1 What `T2` actually controls

`T2` is the **refresh-session lifetime**: how long a user can stay signed in without re-entering credentials (`closure` § A-2, line 326). It is not a timeout on a single request, not a grace period, and not a retry window.

It is enforced in exactly three places, and they must agree:

1. **`refresh_tokens.expiresAt`** — checked at `/auth/refresh` with a strict `<` comparison (`auth.service.js:787`, `:1008`). At the exact millisecond of expiry the token is still accepted; one millisecond later it is not, the row is deleted and the request fails `401`.
2. **The refresh cookie's `Max-Age`/`Expires`** — decides whether the browser still sends anything at all (`auth.controller.js:28`, `lib/session.js:35-44`, `proxy.js:176-190`).
3. **The PASETO refresh `exp`** — a third, independent bound (`auth.js:82-95`).

Because all three exist and none derives from another, `T2` today is "whichever expires first": 2 h (row), 2 h (cookie), 7 d (token). The 7 d token is dead weight; the cookie is re-set on every access refresh while the row is not.

### 5.2 The ambiguity to resolve: absolute or sliding?

The canonical record calls `T2` "**absolute**" and the decision closure says "**absolute, non-sliding**". The code is neither:

- `refresh` (rotate) computes a **fresh** `expiresAt = now + (30 d | 2 h)` and writes it to a **new row with a new id** (`auth.service.js:887-935`). Each rotation therefore resets the clock and severs any link to the first login.
- `refreshAccessOnly` does not touch `expiresAt` (`auth.service.js:1049-1054`).

So the effective session is *sliding for API clients that rotate* and *fixed for the browser*. "Absolute" could not be asserted before the owner's decision because there was no field that held the original deadline. **Resolved in wording on 2026-11-02:** `O-2`/`O-3` approve absolute, non-sliding deadlines inherited by rotation. The code still has no absolute anchor, so the approved shape remains **unimplemented**; § 5.4 option A is the smallest change that would make it true.

### 5.3 Boundary conditions (current behaviour)

| Condition | Result |
| --- | --- |
| Refresh at `expiresAt - 1 ms` | Accepted; row deleted, new row created (rotate) or `lastUsedAt` updated (`access_only`). |
| Refresh at `expiresAt` exactly | Accepted (`expiresAt < now` is false). |
| Refresh at `expiresAt + 1 ms` | `401`; the row is deleted; the controller clears both cookies (`auth.controller.js:237-239`). |
| Access token still valid when the session expires | **Still accepted**, because `authenticate` checks row *presence*, not `expiresAt` (`auth.middleware.js:47-53`). The window is bounded by `T1` (1 min today) and by the 6 h cleanup job. |
| Cookie outlives the row | `401` on the next refresh, then cookies cleared — a silent "logged out at 2 h" cliff. |
| Row outlives the cookie | The session stays listed as active and cannot be used; it disappears at `expiresAt`/cleanup. |
| Two concurrent refreshes, rotate mode | One wins the compare-and-set; the loser gets a plain `401` (no nuclear revocation) (`auth.service.js:902-916`). |
| Replay of an already-rotated token | "Not in DB" → `401` + audit; the all-sessions revocation does **not** fire (`:781-796`). |
| Replay of a logout/mismatch-blacklisted token | Non-critical → `401`; critical → **all** sessions deleted (`:737-775`). |

### 5.4 Implementation options for an absolute `T2`

| Option | What changes | Schema/migration | Assessment |
| --- | --- | --- | --- |
| **A. Inherit the deadline on rotation** | `refresh` copies the parent row's `expiresAt` (and `createdAt`) into the new row instead of recomputing it; login writes `now + T2` | **None** | `[REC]` — the smallest change that makes "absolute" true; `T2` becomes configurable at the single login site. The **shape** is approved by `O-2`/`O-3`; the **change** is not authorised until `O-11`. |
| B. Add `sessionStartedAt` / `absoluteExpiresAt` to `RefreshToken` | New columns, backfill | **Required** | Rejected for the MVP: duplicates what `expiresAt` already expresses once A is applied |
| C. Introduce a `Session` parent row with a family id | New model, new migration, rotation links to it | **Required** | Rejected: correct long-term, disproportionate for one operator |
| D. Keep sliding expiry and reword the requirement as "sliding 12 h idle" | None | **None** | **Contradicts the approved wording.** `O-2` requires absolute and non-sliding; this option would require a new owner decision |

If the owner chooses **A**, `T2` can be sized and tested without any migration. If the owner chooses **B** or **C**, migration 1's scope changes and that must be authorised separately.

### 5.5 Approved wording (`O-2`/`O-3`) and the implementation detail still open

> **`T2` — refresh-session lifetime (`O-2`, APPROVED 2026-11-02).** A session begins at successful authentication and expires 12 hours later, regardless of activity. Refreshing an access token does not extend it. Rotating a refresh token issues a new session identifier but inherits the original expiry. No idle timeout applies.
>
> **Remember Me (`O-3`, APPROVED 2026-11-02).** When the user explicitly selects Remember Me, the session expires 30 days after authentication, also regardless of activity. Rotation inherits the original 30-day deadline. It is never an indefinitely valid session.
>
> **Approved (`O-4`, 2026-11-02): persistent by default with one absolute deadline (`INV-S1`).** Remember Me is not required for persistence and only raises the 30-day ceiling; the login-time write of one value to the session row, the refresh cookie and the refresh token, read at all three sites, is the approved design. Implementation is still gated by `O-11`, and no runtime value has changed.

### 5.6 Why `T2` is not a grace period or a retry window (explicitly)

- The **30 s** figure in the pending set is `T5`, a *submission* grace after `attempt.expiresAt`; it must never extend a session (`closure` line 356).
- The frontend's **15 s** `REFRESH_THRESHOLD_MS` (`dal.js:16`) is a proactive-refresh heuristic, not a session parameter.
- The refresh limiter's **1 min / 100 requests** window (`rate-limit.middleware.js:77-79`) is rate limiting, not a session boundary.
- There is **no** server-side session-recovery grace of any kind, and none should be added: recovery after `T2` is re-login, bounded by `T2` itself.

---

## 6. Security and UX trade-offs

| Tension | Position | Cost if ignored |
| --- | --- | --- |
| Persistence vs shared machines | 12 h absolute by default; 30 d only when "remember me" is ticked | A classroom machine keeps a live session across restarts with no ceiling |
| Long access TTL vs replay | `T1` widens only the replay window, because role/permission/revocation are re-read per request (`auth.middleware.js:47-89`) | Confusing `T1` with a revocation budget leads to the wrong fix for exam refresh volume |
| Access persistence vs XSS | `DEC-9` keeps `httpOnly`; the access token stays out of JS | Any non-httpOnly persistence would hand the token to XSS |
| CSRF vs rotation | The browser path must stay `access_only`; rotation invalidates CSRF | Rotating mid-exam ejects the runner at the next mutation |
| Absolute expiry vs classroom reality | `T2 = 12 h` with `T3 + T4 = 4 h` leaves 8 h of slack | A 2 h session fails a 180-min exam started 60 min after login |
| Persistent cookie vs server truth | Cookie `Max-Age` must equal the row's `expiresAt` | Today the cookie outlives the row and causes a silent logout cliff |
| `S-1` (refresh token as access token) | Independent defect; a longer `T2` makes a leaked refresh token live longer wherever `S-1` applies | Revocation works on paper but not for that token class |
| "Remember me" as a UI concept | Redefined as "extend this session to 30 d", not "make persistence possible" | Two meanings of the same checkbox is how the current 2 h default became accidental |

---

## 7. Recommended coherent configuration (one complete set)

`[REC]` — every row is a recommendation unless marked otherwise. **`O-1`, `O-2` and the 30-day `O-3` ceiling are approved as values; everything else is not.**

| Parameter | Recommended | Owner decides | Status 2026-11-02 |
| --- | --- | --- | --- |
| `T1` access token | 600 s (10 min) | `O-1` | **APPROVED as a value (2026-11-02); runtime still 60 s; not implemented** |
| `T2` session (absolute, non-sliding) | 43 200 s (12 h) | `O-2` | **APPROVED as a value; not implemented** |
| `rememberMe` absolute ceiling | 30 d | `O-3` | **APPROVED as a value; the persistence clause is not** |
| Refresh-token PASETO `exp` | equal to the session deadline | `O-4` | **APPROVED as design (`INV-S1`); not implemented** |
| Refresh cookie `Max-Age` | equal to the **remaining** session deadline at every write | `O-4` | **APPROVED as design; not implemented** |
| Access cookie `Max-Age` | equal to `T1` (never the refresh lifetime) | `O-5` | **APPROVED as design; not implemented** |
| Refresh cookie attributes | `HttpOnly`, `Secure` in production, `SameSite=Lax`, `Path=/`, no `Domain` | `O-5` | **APPROVED as design; not implemented** |
| CSRF cookie | session-scoped; automatic re-handshake after a restart | `O-6` | **APPROVED as design; not implemented** |
| Idle timeout | none (absolute only) | `O-2` | **APPROVED as part of the shape** |
| `T3` exam cap | 180 min | `O-7` | **DEFERRED — academic domain; not applied** |
| `T4` login lead | 60 min | `O-8` | **DEFERRED — academic domain; not applied** |
| `T5` submit grace | 30 s | `O-9` | **DEFERRED — academic domain; not applied** |
| NFR-23 | 12 h (replaces "8 h") | `O-10` | **APPROVED as a design; text not yet edited** |
| Rotation | single-use, inherits the absolute deadline, browser stays `access_only` | `O-11` | Deadline-inheritance approved in principle; change not authorised |

**Implementation surface this implies (not executed, not authorised).** Only after approval: `config/index.js` (one session-TTL value), the six `expiresAt` sites in `auth.service.js` (read configuration, inherit on rotation), `auth.controller.js` cookie options (single writer, access cookie gets `T1`), `frontend/lib/session.js` + `proxy.js` (read the same values, one writer), and tests for the boundary matrix in § 5.3. This is the already-approved `E-1`/`E-2`/`E-3` scope plus the rotation-inheritance rule from § 5.4 option A; no schema change is required for the recommended set.

---

## 8. Exact owner approval statements

Each statement is individually approvable, rejectable or amendable. `DEC-6` closes only when `O-1`–`O-11` are all answered — `O-1`–`O-3` are answered as values only, `O-4`–`O-6` as designs; `O-7`–`O-11` remain open; `O-12` is a separate defect.

| # | Statement | Status 2026-11-02 | Default if rejected |
| --- | --- | --- | --- |
| **O-1** | **Access-token lifetime `T1` = 600 seconds (10 minutes).** Verification and exact approval wording: § 3.1.1. | **APPROVED as a value only (2026-11-02).** Implementation not authorised (`O-11`); the runtime value remains 60 s. | Would have stayed 1 min, with exam-path refresh volume at its current level. |
| **O-2** | **Session lifetime `T2` = 12 hours, absolute and non-sliding**, measured from authentication, inherited unchanged by refresh rotation, with no idle timeout. | **APPROVED as a value and shape.** Implementation not authorised (`O-11`). | Stays 2 h, sliding under rotation; a 180-min exam started 60 min after login can outlive its session. |
| **O-3** | **`rememberMe` is retained and means "extend this session's absolute ceiling to 30 days"**; ~~persistence itself no longer depends on it~~. | **APPROVED for the 30-day absolute, non-sliding ceiling only.** The struck clause is **`O-4`/`DEC-6-R` and is NOT approved**; `O-3` does not make persistence independent of Remember Me. | The checkbox keeps its current hidden meaning (2 h vs 30 d). |
| **O-4** | **`DEC-6-R`: the refresh cookie is persistent by default with `Max-Age` equal to the remaining session deadline, and the session row and refresh token expire at the same instant.** | **APPROVED as a design (2026-11-02)** — includes `INV-S1`; implementation not authorised (`O-11`). | Would have left persistence accidental and the cookie/session mismatch in place. |
| **O-5** | **One cookie writer with one `SameSite` policy:** the Next writer is the browser's only writer; `SameSite=Lax`; `Secure` in production; `HttpOnly`; `Path=/`; no `Domain`; the access cookie never receives the refresh lifetime. | **APPROVED as a design (2026-11-02)**; implementation not authorised (`O-11`). | Would have left two writers disagreeing (`lax` vs `none`) and `B-5` open. |
| **O-6** | **The CSRF cookie stays session-scoped**, and the first mutation after a browser restart performs an automatic CSRF re-handshake; rotating refresh remains forbidden on the browser path. | **APPROVED as a design (2026-11-02)** — one handshake and one retry on `403 EBADCSRFTOKEN`; implementation not authorised (`O-11`). | Would have left post-restart CSRF behaviour undocumented and a first failure looking like a logout. |
| **O-7** | **Exam duration cap `T3` = 180 minutes** (nominal 90). | **DEFERRED 2026-11-02 — academic domain** (not `DEC-6`). | Not applicable to `DEC-6`; decided with the academic domain. |
| **O-8** | **Documented pre-exam login lead `T4` = 60 minutes.** | **DEFERRED 2026-11-02 — academic domain** (not `DEC-6`). | Not applicable to `DEC-6`; decided with the academic domain. |
| **O-9** | **Submission grace `T5` = 30 seconds**, separate from any session grace (there is none). | **DEFERRED 2026-11-02 — academic domain** (not `DEC-6`). | Not applicable to `DEC-6`; decided with the academic domain. |
| **O-10** | **NFR-23 is corrected from 8 h to 12 h**, matching `O-2`. | **APPROVED as a design (2026-11-02)** — 12 h, normal absolute session lifetime; the text edit is not yet applied. | Would have left a figure contradicting the approved session. |
| **O-11** | **Authorise the implementation change set in § 7** (single session-TTL value, six sites read configuration, rotation inherits the absolute deadline, one cookie writer, access-cookie lifetime fixed, boundary tests) — no schema change, no migration, no dependency. | **PENDING** | All approved values remain unenforced; `DEC-6` stays open indefinitely. |
| **O-12** *(separate defect)* | **Authorise a standalone fix for `S-1`** (refresh tokens must be rejected as access tokens — a token-type claim or separate keys), with tests, independent of `DEC-6`. | **APPROVED as a design (2026-11-02)** — `purpose` claim, `sessionId` on refresh tokens, middleware rejection; **not implemented** (`O-11` pending); `C-10` excluded (§ 13.12). | Would have left the bypass in place. |

---

## 9. Consequences of approving or rejecting each decision

| Decision | If approved | If rejected |
| --- | --- | --- |
| `O-1` | **Approved 2026-11-02 as a value only; implementation remains gated by `O-11`.** Once implemented, ~10× fewer refreshes than the current 60 s; a leaked access token has a 10-min replay window | **No longer the live alternative.** The 1-min TTL keeps the replay window small but makes refresh volume high and `DEC-9`'s benefit smaller; it remains the runtime behaviour until `O-11`. |
| `O-2` | **Approved 2026-11-02 as a value.** Exam safety becomes provable once implemented: `T2 (12 h) ≥ T3 (3 h) + T4 (1 h) + slack`; implementation requires § 5.4 option A and `O-11` | The decision has been made; rejection is no longer the live alternative. The session remains 2 h and slides only for rotating clients until implementation. |
| `O-3` | **Approved 2026-11-02 for the 30-day absolute ceiling only.** Remember Me has one bounded meaning; it is not indefinite. Persistence independence is `O-4`, approved 2026-11-02. | The decision has been made for the ceiling; the current 2 h / 30 d behaviour remains until implementation. |
| `O-4` | **Approved as a design 2026-11-02.** Once implemented, cookie, row and token expire together; no silent logout cliff; the requirement is actually delivered | Persistence stays an accident of `maxAge` and the cookie/row mismatch persists until `O-11`. |
| `O-5` | **Approved as a design 2026-11-02.** Once implemented, no drift between writers; `B-5` closed | Two lifetimes and two `SameSite` values keep coexisting until `O-11`. |
| `O-6` | **Approved as a design 2026-11-02.** Predictable post-restart mutations; CSRF stays strong; the retry is bounded to one | Intermittent `403`s after restarts, or a weak long-lived CSRF secret if someone "fixes" it the wrong way. |
| `O-7`/`O-8` | **Deferred to the academic domain** — they still make `T2` justifiable when decided | Sizing stays anecdotal until the academic domain is specified |
| `O-9` | **Deferred to the academic domain** — defined deadline behaviour when decided | Undefined behaviour at the boundary until then |
| `O-10` | **Approved 2026-11-02 as a design.** Once the text is edited, requirements stop contradicting the design | NFR-23 keeps an unapproved 8 h figure until the edit lands |
| `O-11` | Values take effect; `DEC-6` can close | Decisions remain paper-only |
| `O-12` | **Approved 2026-11-02 as a design.** Once implemented, token-type confusion is cryptographically impossible; `C-10` still needs its own fix | The bypass remains until implemented; it grows more valuable to an attacker as `T2` grows |

---

## 10. Remaining blockers before Phase 1

1. **`DEC-6` itself** — **`O-11` is the only open statement**; `O-1`–`O-3` are approved as values and `O-4`–`O-6`, `O-10`, `O-12` as designs, but nothing is implemented. `T3`–`T5` are deferred to the academic domain. Phase 1 cannot be declared GO while the session policy is open.
2. **`DEC-6` implementation** — `E-1`, `E-2`, `E-3`, `E-5`/`DEC-9` are approved but **not implemented** (`[VERIFIED]` § 2.3, § 2.8); the approved `T2`/Remember Me values require the rotation-inheritance change and are also **not implemented** (`O-11` pending). Approved behaviour still does not exist.
3. **`DEC-8`/`F-4`** — the dedupe key is still `undefined` (`dal.js:100`); approved, not fixed.
4. **`S-1`** — refresh token accepted as an access token; needs `O-12` and a fix with tests.
5. **`A-1-a` / `A-1-g` documentation drift** — `system_architecture.md:6` records `A-1-g` as **IMPLEMENTED**, while `implementation_roadmap.md:5` still records it as **UNDECIDED / BLOCKING**. One of the two is stale. (Out of `DEC-6` scope; recorded here because it affects Phase 1 readiness.)
6. **Migration 1 authorisation** — still not granted (`[DOC]` § 10, `DEC-4` closed the column set only).
7. **`B-2`** — the `ADMIN` self-assignment defect remains open.
8. **`A-3`** — no measured 30-client single-NAT run; the refresh limiter's adequacy is unverified.
9. **`A-1-h` runbook execution** — the production bootstrap path exists but has never been run against the owner account.

---

## 11. Contradictions and unresolved questions

### 11.1 Documentation vs verified code

| # | Contradiction | Evidence |
| --- | --- | --- |
| **C-1** | `[DOC]` § 3.8 says persistent login has "Nothing implements it yet". **False:** every cookie writer sets `maxAge`/`expires` (2 h / 30 d), so a restart within 2 h resumes the session. | `auth.controller.js:28`; `lib/session.js:35-44`; `proxy.js:176-190` |
| **C-2** | `system_architecture.md:281` says the refresh lifetime is "fixed at issuance" and sliding expiry "is rejected". The rotating path **already slides** (new row, `now + 2 h`), and the browser path never rotates. | `auth.service.js:887-935`, `:1049-1054` |
| **C-3** | `T2` is described as "absolute" in `[DOC]` § 3.8/§ 7.3 and was **approved as absolute/non-sliding on 2026-11-02 (`O-2`)**, but no absolute anchor exists in the schema or the code. | `schema.prisma:109-125`; § 5.4 |
| **C-4** | Roadmap item 1.9 asks to document `TOKEN_REFRESH_TTL` as the session bound, but `TOKEN_REFRESH_TTL` never controls the database row (2 h literal). | `implementation_roadmap.md:64`; `auth.service.js:464` |
| **C-5** | `system_architecture.md:525` presents `ATTEMPT_SUBMIT_GRACE_SECONDS = 30` as a config default while the canonical record says it is unapproved and no such key exists. **RESOLVED 2026-11-05 — by explicit status wording, NOT by approving the value.** `system_architecture.md` § 9 now marks the block `**[P] — proposed, not approved**`, retitles the column to "Proposed default", and states explicitly that none of the six keys is approved or an effective runtime value, and that none exists in `config/index.js`. On the same date roadmap item **1.3** was closed **`CLOSED — OWNER-DEFERRED / NOT IMPLEMENTED`** with **no key added and no value approved**. `ATTEMPT_SUBMIT_GRACE_SECONDS = 30` **remains unapproved**. The discrepancy was one of documentation status and **no longer affects current status**. | `system_architecture.md` § 9; `config/index.js` (no key); `[DOC]` § 7.3; `phase_0_2_3_owner_decisions.md` § 8 closure addendum; `implementation_roadmap.md` item 1.3 |
| **C-6** | Rotated rows survive as `consumed:<hash>` and are listed as active sessions; revocation of "the old session" targets a dead row. | `auth.service.js:902-916`; `auth.controller.js:687-715` |
| **C-7** | Persistence and CSRF decay at different times (persistent refresh cookie vs session-scoped CSRF cookie); no document states the consequence. | `csrf.middleware.js:41-47`; § 2.7 |
| **C-8** | The proxy re-sets the refresh cookie on every access-only refresh while the row's `expiresAt` does not move, so cookie and server disagree by up to 2 h. | `proxy.js:176-190`; `auth.service.js:1049-1054` |
| **C-9** | Two cookie writers with different `SameSite` (`none` vs `lax`) and different access lifetimes (2 h vs 15 min vs 1 min). | § 2.6 |
| **C-10** | `authenticate` treats "row exists" as "session valid"; `expiresAt` is never checked there, so a past-expiry session still authenticates access tokens until the token's own `exp`. **Recorded 2026-11-02 as an unresolved implementation requirement of the eventual authorised session-lifecycle work (§ 3.1.1.10, canonical § 12.2): the session must be valid and unexpired, not merely present, and this must be tested at the session-expiration boundary. `C-10` is NOT fixed.** | `auth.middleware.js:47-53` |
| **C-11** | `api_contracts.md` documents no `/auth/refresh`, `/auth/logout`, `/auth/sessions` or `/auth/devices` contract at all. | `grep` over `api_contracts.md`: no matches |
| **C-12** | The login response returns `accessToken` and `refreshToken` in the JSON body (`[VERIFIED]`), while the invariant says the browser never holds a long-lived token. The web app ignores the body for storage, but the response is still available to JS callers. | `auth.controller.js:82-92`; `lib/session.js` |

### 11.2 Ambiguous terms requiring agreed definitions

| Term | Ambiguity | Proposed definition |
| --- | --- | --- |
| "persistent" | Cookie persistence vs session validity vs "stay logged in" | Cookie persistence = `Max-Age` present (`R-1`). Never use it to mean lifetime. |
| "remembered" | Currently a UI word for a 30 d literal | "Absolute ceiling raised to 30 d" (`O-3`, **approved 2026-11-02**). Persistence no longer depends on it (`O-4`, **approved 2026-11-02**). |
| "session" | Refresh row, browser login, or exam attempt | Session = one `refresh_tokens` row and the tokens derived from it. An exam **attempt** is not a session. |
| "idle" | Implied by `lastUsedAt`, never enforced | No idle timeout in the MVP; if added later, it is an additional bound (`R-4`). **Approved as part of `O-2`.** |
| "absolute" | Used for `T2` but not implemented | Deadline from authentication, inherited by rotation, never recomputed (`O-2`, **approved 2026-11-02**). |
| "grace" | Used for T5 and sometimes for session recovery | Grace applies **only** to submission after `attempt.expiresAt`. There is no session grace. |

### 11.3 Requirements with no implementation

`T1` (a *value*, not a mechanism — **approved 2026-11-02, runtime still 60 s**), `T2` (absolute shape — **approved 2026-11-02, not implemented**), the `O-3` Remember Me ceiling (**approved, not implemented**), `R-1..R-4` alignment (the `O-4` persistence default is **approved as a design** and **not implemented**), the `O-5` writer consolidation, the `O-6` CSRF lifecycle, the `O-10` NFR-23 wording (**approved, text not edited**), the `O-12` token-purpose fix (**approved as a design, not implemented**), `DEC-9`/`E-5` access-token persistence, `E-1`/`E-2`/`E-3` configuration, `DEC-8`/`F-4`, and `C-10`. `T3`–`T5` are **deferred to the academic domain** and are not untracked implementation gaps of this product.

### 11.4 Implementation behaviour not documented

`consumed:` phantom rows; the fingerprint-based "one session per device" deletion on login (`auth.service.js:228-249`); the reuse detector firing only for blacklisted hashes; the `Origin`/`Referer` allowlist that replaces CSRF on `/auth/refresh` and `/auth/logout` (`index.js:139-157`); the 6 h cleanup interval as the only thing that removes expired rows (`index.js:232`).

---

## 12. `O-4` / `O-5` / `O-6` — cookie persistence, writer ownership and CSRF lifecycle (2026-11-02)

**Status: TECHNICAL VERIFICATION COMPLETE — `O-4`, `O-5` and `O-6` were APPROVED as design decisions on 2026-11-02 (canonical § 13; § 0 above), exactly within the statements in § 12.4–§ 12.6.** `DEC-6` remains **PARTIAL / OPEN**; Phase 1 remains **NO-GO**. No application code, cookie configuration, `SameSite` value, CSRF logic, token lifetime, frontend, middleware, Prisma schema, migration, environment file or database record was changed by the verification or by the approval. No implementation is authorised (`O-11` remains pending).

**Approved values preserved, not implemented:** `T1` = 600 s (value only; runtime still 60 s), `T2` = 12 h absolute/non-sliding (value only), Remember Me = 30 d absolute/non-sliding (value only). `O-4`, `O-5` and `O-6` are approved as designs; nothing in this section is implemented.

### 12.1 Method, scope and search limitation

**Files read in full or in the cited regions:** `backend/src/modules/auth/controllers/auth.controller.js`; `backend/src/modules/auth/controllers/device.controller.js`; `backend/src/modules/auth/controllers/user.controller.js`; `backend/src/modules/auth/services/auth.service.js` (session-creating and refresh regions); `backend/src/core/middlewares/csrf.middleware.js`; `backend/src/core/middlewares/auth.middleware.js`; `backend/src/modules/auth/routes/auth.routes.js`; `backend/src/modules/auth/routes/test.routes.js`; `backend/src/index.js`; `backend/src/core/config/index.js`; `backend/node_modules/csrf-csrf/dist/index.js` (v4.0.3 implementation); `frontend/proxy.js`; `frontend/lib/session.js`; `frontend/lib/config.js`; `frontend/lib/actions.js`; `frontend/data-access/auth/dal.js`; `frontend/actions/auth.js`; `frontend/app/api/auth/csrf/route.js`; `frontend/app/api/auth/session-check/route.js`; `frontend/next.config.mjs`; `backend/.env`, `backend/.env.example`, `frontend/.env.example`, `frontend/.env.local`; `backend/package.json`.

**Repository-wide searches run:** `Set-Cookie`, `setCookie`, `clearCookie`, `maxAge`, `expires`, `SameSite`, `HttpOnly`, `Secure`, `csrf`, `refresh`, `access_token`, `refresh_token`, `cookies()`, `cookieStore`, `getSetCookie` (backend and frontend, tests included).

**Search limitation, stated honestly.** Three surfaces were **not** exhaustively enumerated: (a) `backend/node_modules` beyond `csrf-csrf` itself — third-party middleware could set cookies, and Helmet does not; (b) `frontend/node_modules` and Next.js internals — Next's own framework cookies (`__next*`, Server Action encryption) exist but are not authentication cookies; (c) any reverse proxy / ingress configuration outside the repository (e.g. nginx `proxy_cookie_domain`), which is not present here and could rewrite cookie attributes in a real deployment. Within the repository, every authentication-relevant writer found is listed in § 12.2.

**Deployment context actually verified.** `backend/.env` sets `NODE_ENV=development`, `PORT=5000`, `CORS_ORIGIN=http://localhost:3000,http://127.0.0.1:3000,http://localhost:3001`, and no `APP_URL` (so `config.appUrl` defaults to `http://localhost:3000`). `frontend/.env.local` sets `NEXT_PUBLIC_API_URL=http://localhost:5000/api` and `NEXT_PUBLIC_APP_URL=http://localhost:3000`. `next.config.mjs` defines **no rewrites**: the browser only ever talks to the Next origin (`:3000`); all backend calls are server-side `fetch`es (`proxy.js`, `lib/session.js`, `lib/actions.js`, `actions/auth.js`, `dal.js`). Production topology is **not** recorded in any inspected file; § 12.5 therefore states the browser-origin relationship as an assumption rather than a verified deployment fact.

### 12.2 Every cookie, its writer and its attributes

Two distinct cookie domains exist in this codebase, and confusing them is the root of most of what follows:

- **B1 — backend cookies.** Set by `res.cookie` on the Express origin (`:5000`). In the web app flow the browser **never sees them**, because the login/refresh responses are consumed by server-side `fetch`. They reach a browser only for direct API clients (mobile, scripts) or if a browser calls the backend origin itself.
- **B2 — browser cookies.** Set by Next (`cookies()` in server actions, `response.cookies` in `proxy.js`) on the Next origin (`:3000`). **These are the deployed session.**

| Cookie | Purpose | Writer(s) and exact location | Clearer(s) | Domain | Path | `SameSite` | `Secure` | `HttpOnly` | Lifetime | Session or persistent? | Matches its server-side counterpart? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `refreshToken` (B1) | PASETO refresh token for direct API clients | `AuthController.getCookieOptions` — `auth.controller.js:21-31` (`maxAge` 30 d / 2 h at `:28`), used at `:73-77`, `:127-131`, `:176-180`, `:222-226`, `:629-633`; `test.routes.js:212-218` (dev/test only) | `auth.controller.js:237-238`, `:254-255`, `:258-259`; `user.controller.js:193` (`clearCookie`, `{ path: '/' }` only) | none | `/` | `none` in production, `lax` otherwise (`:25`) — `test.routes.js` hardcodes `lax` | production only (`:24`) | yes | `maxAge` 2 h / 30 d | persistent | no: 2 h/30 d literal vs DB row 2 h/30 d (login) and **re-written** on `access_only` refresh |
| `accessToken` (B1) | PASETO access token for direct API clients | same helper, same sites (`:78-82`, `:132-136`, `:181-185`, `:227-231`, `:634-638`); **not** set by the MFA completion handler (`:344-348` sets `refreshToken` only) | same clears as above | none | `/` | as above | production only | yes | `maxAge` 2 h / 30 d — **the refresh lifetime**, not `T1` | persistent | **no** (known defect `B-5`) |
| `refreshToken` (B2) | the deployed browser session | `createSession` — `frontend/lib/session.js:43-49` (`expires` = now + 2 h, or 30 d when Remember Me); `proxy.js:184-195` on `access_only` refresh (`expires` = now + 2 h, or 30 d) | `deleteSession` — `lib/session.js:63-67`; `proxy.js:196-199` (only when `shouldClearCookies`) | none | `/` | `lax` (always) | production only | yes | `expires` = 2 h / 30 d | persistent | **no**: login aligns (2 h/2 h) but each `access_only` refresh re-stamps the cookie to `now + 2 h` while the DB row keeps its original deadline |
| `accessToken` (B2) | access token for SSR/proxy | `createSession` — `lib/session.js:51-57` (`expires` = now + 15 min); `proxy.js:177-183` (15 min) | same as above | none | `/` | `lax` | production only | yes | `expires` = 15 min | persistent | aligned with `T1`'s 60 s? **no** — 15 min cookie vs 60 s token; harmless (a stale cookie only triggers refresh) |
| `ps-csrf-token` (B1) | CSRF double-submit secret | `csrf-csrf` `generateCsrfToken` via `setCsrfCookie` — `csrf.middleware.js:52-56`, options at `:32-37`; run globally (`index.js:133`) | never cleared; overwritten when invalid | none | `/` | `none` in production, `lax` otherwise (`:34`) | production only (`:35`) | yes (`:33`) | **no `maxAge` → session cookie** | session | n/a (browser value is re-derived, see below) |
| `ps-csrf-token` (B2) | the CSRF secret the browser actually holds | `persistBackendCookies` — `actions/auth.js:21-38`, called at `:236`, `:439`, `:528`, `:604`; **also** relayed verbatim by `app/api/auth/csrf/route.js:27-30` when that route is called from a browser | never explicitly cleared | none | `/` (forced by `persistBackendCookies:34`) | `lax` (forced `:33`) — or `none`/`secure` if the route relays backend headers directly | production only | yes | **no `maxAge` → session cookie** | session | same name written by two writers with different `SameSite` |
| `ps-anon-id` (B1) | anonymous CSRF identifier | `setAnonCookie` — `csrf.middleware.js:13-27`, options `:17-23`, `maxAge` 86 400 000 (24 h) | never cleared | none | `/` | `none` in production, `lax` otherwise | production only | yes | 24 h | persistent | n/a |
| `ps-anon-id` (B2) | the identifier the browser actually holds | `persistBackendCookies` (`actions/auth.js:21-38`); relayed by `app/api/auth/csrf/route.js` | never cleared | none | `/` | `lax` | production only | yes | **no `maxAge` → session cookie** (the backend's 24 h is dropped) | session | **no** — 24 h server intent vs session-scoped browser cookie |
| `webauthn_challenge` | WebAuthn challenge (5 min) | `auth.controller.js:552-555`, `:585-588` — `maxAge` 5 min via the shared helper; relayed to the browser by `persistBackendCookies` (`:528`, `:604`) | `auth.controller.js:574`, `:627` | none | `/` | as helper | production only | yes | 5 min intended | intended 5 min | **no** — `persistBackendCookies` drops `maxAge`, so the browser keeps it as a **session** cookie far longer than 5 min |
| `webauthn_email` | WebAuthn hint email (5 min) | `auth.controller.js:589-592` | `auth.controller.js:628` | none | `/` | as helper | production only | yes | 5 min intended | intended 5 min | **no** — same attribute-drop as the challenge |

**Why there are multiple writers (verified).** Three independent layers each believe they own the session: the Express controller (direct-client model), the Next server actions (`createSession`), and the Next middleware (`proxy.js`). Only the second and third can actually write on the browser origin; the first is dead code for the web app yet still sets contradictory attributes (`none` vs `lax`, 2 h access vs 15 min access). `persistBackendCookies` is a fourth, lossy writer: it re-emits backend `Set-Cookie` headers **as new cookies with `httpOnly`, production `Secure`, `lax`, `path: '/'` and no expiry**, discarding every attribute the backend chose. That is why `ps-anon-id` and the WebAuthn cookies lose their lifetimes.

**What the browser actually ends up with after a normal login** (`actions/auth.js:233-236`): `refreshToken` persistent 2 h, `accessToken` persistent 15 min, `ps-csrf-token` session, `ps-anon-id` session. Backend `Set-Cookie` headers from `/auth/login` are never forwarded — `backendCookies` in that code path come from the **CSRF handshake**, not from the login response (`lib/actions.js:7-57`).

### 12.3 Verified behaviour — the twelve `O-4` scenarios

Column "today" is the code as it stands; `T2`/Remember Me values are **not** implemented.

| # | Scenario | What happens today (verified) | Intended after `O-4` (proposed) |
| --- | --- | --- | --- |
| 1 | Normal login (no Remember Me) | `createSession` sets `refreshToken` `expires` = now + 2 h, `accessToken` + 15 min; DB row `expiresAt` = now + 2 h (`auth.service.js:463-472`); PASETO refresh `exp` = 7 d (`TOKEN_REFRESH_TTL`) | cookie `Max-Age` = remaining row deadline, initialised to `T2` = 12 h; row and PASETO `exp` written from the same value |
| 2 | Login with Remember Me | cookie `expires` + 30 d, row + 30 d, PASETO `exp` 30 d (four sites: `auth.service.js:405`, `:464`, `:622`, `:678`) | same, but the ceiling is the approved 30 d and every later write inherits it |
| 3 | OAuth login (Google/Apple) | identical to (1)/(2); controller passes `rememberMe` explicitly (`auth.controller.js:105`, `:154`), so the service default `true` (`auth.service.js:499`) is never used by the HTTP path | identical to (1)/(2); no redirect callback exists, so no cross-site cookie problem |
| 4 | Passkey login | `finalizePasskeyLogin` (`auth.service.js:1682-1781`) creates the row + both tokens; controller sets both cookies (`auth.controller.js:629-638`); action calls `createSession` (`actions/auth.js:660`) | identical to (1)/(2) |
| 5 | MFA completion | `verifyMfa` creates the row and both tokens (`auth.service.js:1499-1560`); **the controller sets only `refreshToken`** (`auth.controller.js:344-348`); the web app then sets both from the JSON body (`actions/auth.js:437`) | identical to (1)/(2), and the controller defect is recorded (`C-18`) |
| 6 | Refresh-token rotation | new row `expiresAt` = now + 2 h / 30 d — **sliding** (`auth.service.js:917-935`), new `sessionId`; controller re-sets both cookies with the same 2 h/30 d (`auth.controller.js:222-231`) | new row inherits the parent's absolute deadline; cookie `Max-Age` = remaining time, never `now + TTL` |
| 7 | Access-only refresh | `refreshAccessOnly` reuses `storedToken.id` as `sessionId`, does **not** touch the row (`auth.service.js:1041-1054`); the controller still re-sets **both** cookies, so the browser refresh cookie becomes `now + 2 h` while the row keeps its original deadline (`auth.controller.js:222-231`) | re-set the refresh cookie only to the **remaining** lifetime; if the deadline is unchanged the value may be re-emitted but must never extend past `expiresAt` |
| 8 | Logout | `AuthService.logout` deletes the row and blacklists the hash (`auth.service.js:1070-1101`); controller clears both cookies (`auth.controller.js:254-255`); Next action calls `deleteSession` (`actions/auth.js:290`) | unchanged; clearing must use one helper with identical `Path`/`Domain` |
| 9 | Logout-all (`DELETE /auth/devices`) | `revokeOthers` keeps the caller's token and revokes every other row (`device.controller.js:43-63`); the current browser keeps its cookies and session | unchanged |
| 10 | Browser restart | `refreshToken` persists (2 h / 30 d) and the session resumes; `ps-csrf-token` is a session cookie, so it is gone — the next mutation re-handshakes automatically (§ 12.7) | unchanged by design: persistence is the refresh cookie; CSRF is re-obtained per mutation |
| 11 | Expired cookie, valid server row | unreachable session: the browser sends nothing, the user is logged out even though the row may still exist (row and cookie can disagree by up to 2 h because of scenario 7) | made impossible in normal operation: cookie expiry == row expiry; only clock skew remains |
| 12 | Valid cookie, expired server row | `/auth/refresh` returns 401 (`auth.service.js:1008-1013`); the controller clears both cookies (`auth.controller.js:237-238`); `proxy.js:139-141` clears them for HTTP < 500 and redirects; the DAL returns `isAuth:false` (`dal.js:57-62`) | unchanged; this is the correct direction of the mismatch |

**Verified lifetime mismatch, stated precisely.** At login the three lifetimes are 2 h (cookie), 2 h (row) and 7 d (PASETO `exp`). After any `access_only` refresh they become up-to-2 h (cookie, re-stamped), 2 h-from-login (row) and 7 d. Rotation makes both cookie and row `now + TTL`, i.e. sliding. The approved `T2` shape (absolute, inherited) is not implemented anywhere.

### 12.4 `O-4` / `DEC-6-R` — refresh-cookie persistence

#### Verified current implementation

- The refresh cookie is **already persistent** in the deployed path (`lib/session.js:43-49`, `proxy.js:184-195`), not a session cookie. The earlier claim that "nothing implements persistence" is wrong; what is missing is duration and alignment.
- Persistence is **not** controlled by Remember Me: `rememberMe` only changes the number (2 h vs 30 d). A normal login also produces a persistent cookie.
- The cookie's expiry is **re-stamped from `now` on every `access_only` refresh** while the row's `expiresAt` stays put — the cookie can outlive the session by up to the original TTL (`C-8`, `F-19`).
- The cookie's expiry is independent of the PASETO refresh `exp` (7 d) and of the row (2 h), so all three can disagree.

#### Recommended behaviour — **Option B: persistent by default, aligned**

1. **Normal login (no Remember Me): persistent cookie**, `Max-Age`/`Expires` = the session's absolute deadline (`T2` = 12 h once implemented; 2 h today). It survives a browser close and is bounded by the server.
2. **Remember Me: persistent cookie**, same rule with the 30 d ceiling. Remember Me raises the ceiling; it does **not** switch persistence on.
3. **One deadline, three artefacts:** the cookie `Max-Age`, `refresh_tokens.expiresAt` and the PASETO refresh `exp` are all written from one computed value at login, and inherited unchanged thereafter.
4. **Never extend on `access_only`:** the cookie is re-emitted, if at all, with `Max-Age = expiresAt − now`. It must never be re-stamped as `now + TTL`.
5. **Rotation inherits** the parent row's absolute deadline (the approved `T2` shape), and the new cookie carries the remaining time.
6. **Logout / logout-all / delete-account** clear the cookie through the single helper (§ 12.5) after the row is deleted or revoked.

#### Meaningful alternative — **Option A: persistence follows Remember Me**

Normal login uses a browser-session cookie (dies on close); only Remember Me creates a persistent cookie. Rejected: it contradicts the approved requirement ("a login should survive a browser close"), makes the brother tick a box to get the behaviour the owner already approved, and re-introduces a silent difference between "closed the lid" and "closed the browser". Security gain is small — the server row still lives 12 h, so an unattended machine is unprotected either way; the real control is the 12 h absolute ceiling and logout.

A third variant — **persistent by default with a shorter ceiling (e.g. 8 h)** — is coherent but changes an approved value (`T2`), so it is out of scope.

#### Consequences

- **Security:** a persistent cookie is *not* an indefinitely valid session; the absolute ceiling, per-request revocation (`auth.middleware.js:51-59`) and logout remain the controls. The residual risk is an unattended unlocked browser within the ceiling, identical under both options. Alignment removes the "cookie outlives row" window that currently produces a silent logout cliff, and removes the case where a stolen cookie points at a dead row.
- **UX:** after a restart inside the ceiling the brother stays logged in without ticking anything — the approved requirement. No new UI.
- **Dependencies:** `O-5` (one writer must own the `Max-Age`), `O-11` (implementation), `T2` implementation (rotation-inheritance). `DEC-9` is **not** a dependency: it persists the access token only.

#### Exact owner approval statement — `O-4`

**Status: APPROVED 2026-11-02 — design decision only; implementation not authorised (`O-11`).**

> **`O-4` — `DEC-6-R` refresh-cookie persistence.** I approve **persistent refresh cookies by default**: a normal login creates a persistent `refreshToken` cookie whose `Max-Age` equals the session's absolute deadline (`T2` = 12 hours once implemented; 2 hours today), and Remember Me raises that ceiling to 30 days without being required for persistence. The cookie must never outlive `refresh_tokens.expiresAt`: every re-write sets the remaining lifetime, never a fresh TTL. Rotation inherits the original deadline. Logout, logout-all and account deletion clear the cookie. I understand that this is a value and behaviour decision only, that implementation requires `O-11`, and that this approval does not change `O-5`, `O-6`, `O-10`, `O-11`, `O-12`, `T1`, `T2` or Remember Me.

### 12.5 `O-5` — one writer per cookie and the `SameSite` policy

#### Verified current implementation

- **Both layers issue the same cookie names.** Backend `AuthController.getCookieOptions` (`auth.controller.js:21-31`) and Next `createSession` (`lib/session.js:32-58`) both write `refreshToken`/`accessToken`; `proxy.js:176-195` writes them again on refresh.
- **The Next middleware overwrites backend cookies on refresh** — but only in the Next response; the backend's copy never reaches the browser.
- **Clearing does not use identical attributes.** Backend clears with `{ path: '/' }` only (`auth.controller.js:237-238`, `:254-255`, `:258-259`; `user.controller.js:193`); Next deletes via `cookieStore.delete` / `response.cookies.delete` with default attributes. Deletion happens to work because only name + path + domain are matched, but nothing enforces that they stay matched.
- **`SameSite` differs by layer and by environment:** `none` + `Secure` in production in the backend (`:24-25`, `csrf.middleware.js:34-35`), always `lax` in the Next writers (`lib/session.js:47`, `:55`; `proxy.js:181`, `:192`; `actions/auth.js:33`). The browser only ever executes the `lax` variant — except when `/api/auth/csrf` relays backend headers into a browser response, which can emit `none`/`Secure` for the same cookie name.
- **The browser talks only to the Next origin — verified in this workspace, assumed for production.** In development the frontend is `:3000` and the backend `:5000`; the browser contacts only the Next origin and every backend call is server-to-server (no browser code fetches `NEXT_PUBLIC_API_URL`; `lib/utils.js:24` uses it for `<img>` URLs only). If a deployment ever made the API browser-facing, the `SameSite` reasoning below would have to be re-checked.
- **API proxying does not exist** — `next.config.mjs` has no rewrites, and the backend is reached directly by Node. `SameSite` therefore has **no effect on the server-to-server hops**; it applies only to the cookies the Next origin sets.
- **OAuth does not use a redirect callback.** Google is verified from an `idToken` (`auth.controller.js:107`, `auth.service.js:1111+`) and Apple from an `identityToken` (`:156`); there is no cross-site `POST` back to the app, so no `SameSite=None` requirement arises.

#### Recommended ownership model — **Next is the sole browser-cookie authority**

- **One authoritative writer per cookie.** Browser cookies (`accessToken`, `refreshToken`, `ps-csrf-token`, `ps-anon-id`, `webauthn_*`) are written **only** by Next, through one shared helper module that every writer calls (`createSession`, `proxy.js`, `persistBackendCookies` consolidated into `writeAuthCookie` / `clearAuthCookie`).
- **The backend stops emitting browser cookies** for the web app. It remains the token issuer and returns tokens in the JSON body (it already does). Its `res.cookie`/`res.clearCookie` calls are removed or placed behind an explicit direct-client mode; otherwise the `none` policy stays as a second, contradictory source of truth.
- **Attribute-relay is banned.** `persistBackendCookies` must stop re-emitting raw `Set-Cookie` strings; if the server needs a cookie value it reads the JSON field or the parsed header, then writes the cookie with the shared helper and the **intended** attributes. `/api/auth/csrf` should return the token in the body only, never forward `Set-Cookie` wholesale.
- **Clearing is centralised:** one `clearAuthCookies(res)` used by logout, refresh-failure, delete-account and the proxy, using exactly `{ path: '/', sameSite, secure, httpOnly }` (or no options at all, consistently) so deletion can never diverge from creation.

#### Exact `SameSite` policy per cookie

| Cookie | `SameSite` | `Secure` | `HttpOnly` | `Path` | `Domain` | Lifetime | Why |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `accessToken` | **`Lax`** | production | yes | `/` | none | `T1` (600 s once implemented) | same-origin request cookie; `Strict` would drop it on external top-level navigation and look like a logout; this cookie is never a CSRF control |
| `refreshToken` | **`Lax`** | production | yes | `/` | none | remaining session deadline | same reasoning; it is sent on top-level navigation so the proxy can refresh; `None` buys nothing because the browser never calls the API cross-site |
| `ps-csrf-token` | **`Lax`** | production | yes | `/` | none | session (no `Max-Age`) | must accompany same-origin mutations; `Strict` would break the first mutation after arriving from an external link without any security gain (the token is the control) |
| `ps-anon-id` | **`Lax`** | production | yes | `/` | none | 24 h | identifier fallback for anonymous CSRF; a `None` value only widens exposure |
| `webauthn_challenge`, `webauthn_email` | **`Lax`** | production | yes | `/` | none | **300 s, enforced** | challenge replay window; must not inherit the session |

`SameSite=None` is **not** recommended for any cookie in this deployment. `Strict` is **not** recommended for any of these cookies: the app is reached by top-level navigation (email links, bookmarks, Google sign-in return) and `Strict` cookies are not sent on that first navigation, which would present as "logged out until you click again". If a redirect-based OAuth callback is ever added, the correct fix is a signed `state`/`nonce` plus a top-level `GET` callback — not `SameSite=None`.

#### Consequences

- **Security:** one policy removes the possibility that a future edit silently applies `None` to a token cookie. `Lax` still blocks classic cross-site `POST` CSRF, and the double-submit token remains the primary control. Centralised clearing removes the class of bug where a stale cookie survives logout.
- **UX:** none; `Lax` is invisible in normal use and survives the Google sign-in return.
- **OAuth:** `idToken`/`identityToken` flows are unaffected. A future redirect flow must be designed with `state` rather than weakened cookies.
- **Dependencies:** `O-4` (the `Max-Age` rule lives in the same helper), `O-6` (the CSRF cookie is written by the same authority), `O-11`.

#### Exact owner approval statement — `O-5`

**Status: APPROVED 2026-11-02 — design decision only; implementation not authorised (`O-11`).**

> **`O-5` — cookie writer ownership and `SameSite`.** I approve **one writer per cookie, owned by Next.js**: the Next layer is the only writer of browser cookies (`accessToken`, `refreshToken`, `ps-csrf-token`, `ps-anon-id`, `webauthn_challenge`, `webauthn_email`), through one shared helper that sets and clears them with identical attributes; the backend stops emitting browser cookies for the web app and remains the token issuer. `SameSite=Lax` applies to every authentication cookie; `SameSite=None` and `SameSite=Strict` are not used. `Secure` is enabled in production, `HttpOnly` everywhere, `Path=/`, no `Domain`. The WebAuthn challenge cookies keep their 5-minute lifetime. No attribute may be relayed from a raw backend `Set-Cookie` header.

### 12.6 `O-6` — the CSRF lifecycle

#### Verified current implementation

**Generation and binding.** `doubleCsrf` from `csrf-csrf` v4.0.3 (`csrf.middleware.js:29-48`; implementation `node_modules/csrf-csrf/dist/index.js:33-104`). The cookie holds `hmac.randomValue`, where `hmac = HMAC-SHA256(CSRF_SECRET, "len(id)!id!len(random)!random")`. The **session identifier is `sha256(refreshToken)` when a refresh cookie is present, otherwise `ps-anon-id`, otherwise `"anonymous"`** (`csrf.middleware.js:41-47`). The token is therefore bound to the exact refresh-token **value**, not to the session row, not to the browser alone, and not a standalone double-submit value.

**Cookie.** `ps-csrf-token`: `httpOnly`, `Secure` in production, `SameSite=None` in production / `Lax` otherwise, `Path=/`, **no `Max-Age`** (`csrf.middleware.js:32-37`) — a session cookie.

**Delivery.** `setCsrfCookie` runs on **every** backend response (`index.js:133`): it calls `generateCsrfToken(req, res)` with the default `overwrite: false`, so the existing cookie value is **reused** when it still validates for the current identifier, and a new one is minted only when it does not. The token is also written to the `X-CSRF-Token` response header (`csrf.middleware.js:54`), exposed by CORS (`index.js:83`).

**Transport to the browser.** Every server action calls `getCsrfConfig()` (`lib/actions.js:7-57`), which calls the Next route `/api/auth/csrf`, which requires the internal-action secret (`auth.routes.js:40-55`), forwards the caller's cookies to the backend, and returns `{ csrfToken }` plus the `ps-csrf-token`/`ps-anon-id` pairs. The action then sends `X-CSRF-Token` **and** the matching cookies to the backend. The browser never holds the token itself (the cookie is `httpOnly`; the token stays server-side).

**Validation.** Double-submit equality **plus** HMAC verification against the secret and the current identifier (`csrf-csrf/dist/index.js:95-104`). Failure is `403 EBADCSRFTOKEN`.

**Exempt paths.** `/auth/refresh`, `/auth/logout`, `/auth/test*` skip the token and instead require an allowed `Origin` **or** `Referer` (`index.js:134-161`). Everything else that is `POST`/`PATCH`/`PUT`/`DELETE` — including `/auth/login`, `/auth/register`, `/auth/mfa/verify` and all passkey endpoints — requires the token.

**Expiry and rotation.** There is no independent CSRF expiry: the cookie dies with the browser session, and the token becomes invalid the moment the identifier changes, i.e. **whenever the refresh token is rotated or replaced** (login, logout, a successful `refresh` in rotate mode). Because the web app only ever calls `access_only` (`proxy.js:128`, `lib/session.js:91`), the identifier is stable for the life of the browser session.

#### What happens in each tested situation

| # | Situation | Verified behaviour |
| --- | --- | --- |
| 1 | Browser restarts, refresh cookie retained | Login survives (persistent refresh cookie). `ps-csrf-token` is gone. The first mutation's `getCsrfConfig` call mints a new token bound to `sha256(current refreshToken)` and persists the cookie in the same round trip; the mutation succeeds. **This is already an automatic re-handshake — but it is incidental, not documented or tested as a contract.** |
| 2 | Browser restarts, CSRF cookie discarded | Same as (1). No user-visible failure. Any client-side cached token would now be invalid — none exists. |
| 3 | CSRF cookie survives, server session expired | The identifier is still `sha256(stale refreshToken)` and the token still validates, so **CSRF passes and the request is rejected later by `authenticate`/`/auth/refresh` with 401**. CSRF proves cookie continuity, not session validity; that is acceptable because authorisation is separate, but it must not be mistaken for a liveness check. |
| 4 | Refresh token rotated | The identifier changes, so every outstanding CSRF token becomes invalid. `setCsrfCookie` mints a new one on the next response. In the browser this never happens (no rotation); for API clients it means "re-handshake after rotation". |
| 5 | Two browser sessions, same user | Different refresh-token rows and values → different identifiers → a token minted in session A fails in session B. Session isolation holds **by construction**. |
| 6 | Token from session A submitted with session B | 403: the HMAC was computed over A's identifier. |
| 7 | Token missing or malformed | 403 `EBADCSRFTOKEN` (`csrf-csrf/dist/index.js:95-104`); no fallback to `Origin` for non-exempt paths. |

#### Recommended lifecycle — **session-scoped CSRF, automatic re-handshake per mutation, binding unchanged**

1. **Keep the binding:** `sha256(refreshToken)` when a refresh cookie exists, `ps-anon-id` otherwise. Do not bind to the access token (it expires every 60 s) and do not bind to the browser fingerprint (it changes legitimately).
2. **Keep `ps-csrf-token` a session cookie,** `HttpOnly`, `Secure` in production, `SameSite=Lax`, `Path=/`, no `Domain`, no `Max-Age`. A persistent CSRF cookie is rejected (below).
3. **Promote the handshake to a contract:** every mutating server action / route handler obtains the token through `getCsrfConfig` **per request** and forwards token + cookies together. Never cache, never store client-side, never hand-roll the header (this is already the code's invariant — `phase_0_1_review.md` I-5 — and this decision makes it explicit).
4. **Browser restart needs no special step:** the first mutation re-handshakes automatically. Do **not** add a persistent CSRF cookie to avoid the extra round trip; the round trip is already part of every mutation and its absence is not a user-visible delay.
5. **Session isolation is preserved by the identifier:** no change.
6. **After logout/login or any rotation**, outstanding tokens are void; the next mutation re-handshakes. The frontend must treat a `403 EBADCSRFTOKEN` as "re-handshake once, then retry", not as a logout.
7. **Do not weaken:** keep double-submit equality, keep the HMAC, keep `Origin`/`Referer` only for the exempt paths, and keep the `httpOnly` cookie.

#### Meaningful alternative — **persistent CSRF cookie with session-bound validation**

`ps-csrf-token` gets `Max-Age` equal to the session deadline. It survives restarts, so a mutation after a restart could skip the handshake. Rejected: (a) it does not remove the round trip, because the token still has to reach the server through the action; (b) it leaves a valid HMAC sitting in the browser long after the refresh token was rotated or the session ended, widening the window in which a stolen-token replay is even possible; (c) it creates a second persistent credential to clear on logout. A `SameSite=Strict` + CSRF combination was also considered and rejected — `Strict` breaks the first navigation from an external link while adding nothing over the token.

#### Consequences

- **Security:** unchanged in strength; the only real change is making the existing automatic re-handshake explicit and testable. Rotation invalidating tokens stays as a property, and is a non-event for the browser path that never rotates.
- **UX:** none. No extra prompts, no visible delay.
- **Dependencies:** `O-5` (the CSRF cookie is written by the single owner), the "browser stays `access_only`" property of `O-11`, and the 401-handling behaviour already present in `proxy.js`/DAL.

#### Exact owner approval statement — `O-6`

**Status: APPROVED 2026-11-02 — design decision only; implementation not authorised (`O-11`).**

> **`O-6` — CSRF lifecycle.** I approve keeping the CSRF cookie **session-scoped** and bound to `sha256(refreshToken)` (falling back to `ps-anon-id`), with `SameSite=Lax`, `HttpOnly`, `Secure` in production, `Path=/`, no `Domain` and no `Max-Age`. Every mutating request obtains a fresh token through the existing internal handshake and forwards token and cookies together; a browser restart requires no special action because the first mutation re-handshakes. A `403 EBADCSRFTOKEN` is handled as "re-handshake once, then retry", never as a logout. Session isolation is preserved: a token minted for one refresh token must be rejected for another. No persistent CSRF cookie, no `SameSite=None`, no weakening of double-submit validation.

### 12.7 Cross-decision consistency matrix

Rows are decision combinations; columns are the behaviours the brief asks about. `▲` = correct, `✗` = broken/unsafe, `~` = acceptable with a stated caveat.

| Combination | Normal 12 h session | Remember Me 30 d | PASETO refresh `exp` | Browser cookie expiry | Rotation | CSRF cookie | CSRF validation | OAuth | Logout | Logout-all | Multiple sessions |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Today** (2 h, `access_only` re-stamps, two writers) | ✗ cookie/row drift | ✗ same drift | ✗ 7 d ≠ row | ✗ can outlive row | ~ sliding both | ~ session | ▲ | ▲ | ▲ | ▲ | ▲ |
| **A** — persistence follows Remember Me | ✗ requirement unmet | ▲ | ~ | ▲ aligned | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ |
| **B + `Lax` + session CSRF (recommended)** | ▲ | ▲ | ▲ one deadline | ▲ == row | ▲ inherits | ▲ session | ▲ | ▲ | ▲ | ▲ | ▲ |
| **B + `None` cookies** | ~ works, wider exposure | ~ | ~ | ▲ | ▲ | ~ | ~ | ~ | ▲ | ▲ | ~ |
| **B + persistent CSRF cookie** | ~ | ~ | ~ | ▲ | ✗ stale tokens survive rotation | ✗ persistent | ~ | ~ | ~ | ▲ | ~ |
| **B + rotation on the browser path** | ✗ refresh churn | ✗ | ~ | ▲ | ✗ | ✗ token invalidated mid-session | ✗ 403s | ~ | ▲ | ▲ | ▲ |
| **B + backend keeps writing cookies** | ~ | ~ | ~ | ✗ two attribute sets | ~ | ~ | ~ | ~ | ~ | ▲ | ~ |
| **B + 7 d cookie** | ✗ | ✗ | ~ | ✗ outlives session | ~ | ~ | ▲ | ▲ | ~ | ▲ | ~ |

**Invalid or unsafe combinations, explicitly:**

1. **Browser cookie `Max-Age` > `refresh_tokens.expiresAt`** — the silent logout cliff. Never recommendable without an intentional, documented behaviour (there is none).
2. **Persistent CSRF cookie + rotation on the browser path** — every rotation voids the token, so mutations fail with 403 until a re-handshake; the current code would surface this as a confusing error, not a refresh.
3. **`SameSite=None` + backend as a second writer** — two attribute sets for one name, and the wider policy is applied for no benefit because the browser never calls the API cross-site.
4. **CSRF bound to the access token** — it expires every 60 s and would fail on every boundary.
5. **CSRF cookie made persistent while the identifier is `anonymous` and then the user logs in** — the identifier changes and the token dies; harmless only because the handshake is per mutation.

The recommended column — `O-4` Option B, `O-5` (Next-owned, `Lax`), `O-6` (session CSRF, automatic handshake) — is **the approved combination (2026-11-02)**, as a design. The unsafe combinations remain invalid and unimplemented.

### 12.8 Dependencies and implementation surface (not authorised)

`O-4`/`O-5`/`O-6` are approved; once `O-11` authorises implementation, the change set is:

| Area | File(s) | Change |
| --- | --- | --- |
| Cookie helper | new `frontend/lib/cookies.js` (or equivalent) + `lib/session.js`, `proxy.js`, `actions/auth.js` | one writer/clearer, one `Max-Age` rule, no attribute relay |
| Login/MFA/passkey actions | `actions/auth.js` | stop persisting raw `Set-Cookie`; use the helper |
| Middleware | `proxy.js` | re-emit the refresh cookie with the **remaining** lifetime, not `now + TTL` |
| Backend | `auth.controller.js`, `user.controller.js`, `csrf.middleware.js`, `index.js` | remove or gate browser-cookie writes; keep token issuance and CSRF generation |
| CSRF route | `app/api/auth/csrf/route.js` | return the token in the body only; do not forward `Set-Cookie` |
| Tests | backend + frontend | cookie-attribute assertions per endpoint; restart/re-handshake; cross-session CSRF rejection; boundary at row expiry |

No schema change, no migration and no dependency change is required. This table is a scope estimate, **not** an authorisation.

### 12.9 New findings recorded by this verification (not fixed)

| # | Finding | Evidence |
| --- | --- | --- |
| `C-13` | `persistBackendCookies` discards every backend cookie attribute and re-emits cookies as `httpOnly`/`lax`/no-expiry. `ps-anon-id` loses its 24 h lifetime; `webauthn_challenge`/`webauthn_email` lose their 5-minute lifetime and become session cookies. | `actions/auth.js:21-38`, `:528`, `:604`; `csrf.middleware.js:17-23`; `auth.controller.js:552-592` |
| `C-14` | The same cookie name `ps-csrf-token` (and `ps-anon-id`) is written by two writers with different `SameSite` (`none` vs `lax`) and different persistence. | `csrf.middleware.js:32-37`; `actions/auth.js:27-35`; `app/api/auth/csrf/route.js:27-30` |
| `C-15` | The MFA completion handler sets only `refreshToken`, never `accessToken`; the web app compensates from the JSON body, so direct API clients diverge from browser clients. | `auth.controller.js:344-348`; `actions/auth.js:433-439` |
| `C-16` | `access_only` refresh re-stamps the browser refresh cookie to `now + 2 h` while the row keeps its original deadline — cookie and server disagree by up to the original TTL (`F-19`/`C-8` restated with the current writer). | `auth.controller.js:222-231`; `auth.service.js:1041-1054` |
| `C-17` | CSRF validation uses only the refresh-token **value**: a stale but present cookie validates CSRF even after the session row is gone. Acceptable as a design (authorisation is separate) but it must not be described as a session-liveness check. | `csrf.middleware.js:41-47`; `csrf-csrf/dist/index.js:95-104` |
| `C-18` | `/api/auth/csrf` is a public Next route that relays backend `Set-Cookie` headers verbatim. It is currently only called server-side, but a browser call would install production `SameSite=None; Secure` cookies for `ps-*`. | `app/api/auth/csrf/route.js:27-30`; `lib/actions.js:12` |

### 12.10 Verification of this section

- Every authentication cookie writer found in the repository is listed in § 12.2 with file and function; the three unenumerated surfaces are named in § 12.1.
- `O-4`, `O-5` and `O-6` are analysed separately (§§ 12.4–12.6) and together (§ 12.7).
- OAuth is covered explicitly (§§ 12.3, 12.5); browser restart is covered in § 12.3 (scenario 10) and § 12.6 (situations 1–2); session isolation is covered in § 12.6 (situations 5–6).
- `O-4`, `O-5` and `O-6` were **not** approved when this section was written; they were approved on 2026-11-02 (canonical § 13 and § 0 here) exactly within the statements in § 12.4–§ 12.6, with implementation still unauthorised; `T1`/`T2`/Remember Me keep their value-only status; `DEC-6` remains **PARTIAL / OPEN**; Phase 1 remains **NO-GO**.
- No runtime change was made: no code, cookie, `SameSite`, CSRF, token lifetime, schema, migration or database write. Only documentation was edited.

---

## 13. Remaining owner decisions — `O-7`, `O-8`, `O-9`, `O-10`, `O-12` (2026-11-02)

**Status: `O-10` and `O-12` were APPROVED as design decisions on 2026-11-02; `T3`–`T5` were DEFERRED to the academic domain (see § 13.12).** `DEC-6` remains **PARTIAL / OPEN** (open only on `O-11`); Phase 1 remains **NO-GO**. No application code, test, fixture, `.env`, configuration, schema, migration, database, role assignment or seed was changed. Nothing approved earlier (`T1`, `T2`, Remember Me, `O-4`, `O-5`, `O-6`, `INV-S1`) is implemented, and none of it is re-opened here.

### 13.1 Terminology check first — the brief's labels do not match the authoritative definitions

The task brief describes `O-7`/`T3` as an **idle timeout**, `O-8`/`T4` as a **maximum concurrent sessions** limit and `O-9`/`T5` as a **rotation grace period**. The authoritative records define them differently, and the brief itself requires the definition to be established before recommending anything. Verified from the canonical record and the decision pack:

| Statement | Authoritative definition | Unit | Source |
| --- | --- | --- | --- |
| `O-7` / `T3` | **Maximum exam duration** (product cap), nominal 90 min | minutes | canonical § 3.8, § 7.3; pack § 3, § 8 |
| `O-8` / `T4` | **Pre-exam login lead time** — how early before an exam a login must still be valid | minutes | same |
| `O-9` / `T5` | **Submission grace after `attempt.expiresAt`**, explicitly *not* a session grace | seconds | same |

`T1`–`T5` are **lifetimes/sizing parameters for exam safety**, not session-policy knobs. There is no owner statement anywhere in `DEC-6` about idle timeouts, session-count limits or rotation grace; those three concepts are **not** `O-7`, `O-8`, `O-9`.

Two of the brief's three alternative concepts are, in fact, already answered elsewhere:

- **Idle timeout** — `O-2` approved the session shape explicitly: *"No idle timeout applies"*, and pack § 4.3 R-4 records `[APPROVED]` "the absolute bound is the idle bound". Any idle timeout would be a **new decision that contradicts an approved shape**, not a value inside `O-7`.
- **Rotation grace** — not an approved concept. The browser path never rotates (`access_only`), and rotation is atomic (§ 13.5.1).

Accordingly this section does two things, kept clearly separate:

1. Analyses and recommends the **actual** `O-7`, `O-8`, `O-9` (exam cap, login lead, submission grace) — §§ 13.3–13.5.
2. Records the brief's three alternative concepts as **candidate new questions**, with verified facts and an explicit recommendation, but marked **NOT part of `O-7`/`O-8`/`O-9` and not approvable under those numbers** — §§ 13.3.1, 13.4.1, 13.5.1.

### 13.2 Confirmed approved state (and what is still not implemented)

| Decision | Status | Implementation |
| --- | --- | --- |
| `T1` = 600 s (`10m`) | Approved — **value only** | Not applied; runtime `TOKEN_ACCESS_TTL` default `1m` |
| `T2` = 12 h absolute, non-sliding | Approved — **value only** | Not applied; rows/cookies still 2 h and sliding on rotation |
| Remember Me = 30 d absolute | Approved — **value only** | Not applied; 30 d literal remains |
| `O-4` persistent refresh cookie, remaining absolute lifetime | Approved — **design only** | Not implemented; `access_only` still re-stamps `now + 2 h` |
| `O-5` Next as sole browser-cookie writer, `SameSite=Lax` | Approved — **design only** | Not implemented; backend still writes cookies, `none` in production |
| `O-6` session-scoped CSRF, one handshake + one retry | Approved — **design only** | Not implemented; the handshake happens per mutation but the bounded retry is not coded |
| `INV-S1` one absolute deadline | Approved — **invariant** | Not implemented |

**Verified by reading the code today** (not carried over from earlier reports): `backend/src/core/config/index.js:17` still defaults `TOKEN_ACCESS_TTL` to `1m`; `auth.service.js` still writes `rememberMe ? 30 d : 2 h` at the six session-creation sites; `proxy.js:184-195` still re-stamps the refresh cookie; `csrf.middleware.js` is unchanged; `auth.controller.js:21-31` still sets `SameSite` `none` in production. Nothing in this section changes that.

### 13.3 `O-7` / `T3` — maximum exam duration

**Verified current implementation.** There is **no academic domain at all**: `backend/prisma/schema.prisma` contains no `Assessment`, `Attempt` or `AttemptAnswer` model, so `T3` has nothing to bound. No `MAX_EXAM`, `examDuration` or `durationMinutes` key exists anywhere in `backend/src` or `frontend` (repository search). The pack's "1–600 min" figure refers to a *design-time* validator in `phase_0_2_decision_closure.md` § A-2, not to code. **Tests:** none, and none can exist until the model exists.

**Options considered.**

| Option | Exam length supported | Consequence |
| --- | --- | --- |
| `T3` = 120 min | 2 h | Tightest ceiling; forces `T2` down if the sizing rule is enforced; realistic exams (technical, multi-part) can exceed it |
| **`T3` = 180 min (recommended)** | 3 h, nominal 90 min | Fits the teaching context (a 2–3 h practical exam) and the approved `T2` = 12 h with a wide margin; 180 is a round number that survives future session changes |
| `T3` = 240 min | 4 h | Consumes a third of the 12 h session before any lead time; little added value over 180 |
| No cap | unbounded | `T2` cannot be justified arithmetically; a 600-min design validator would allow a session shorter than the exam |

**Recommendation — `T3` = 180 minutes (nominal 90), enforced at assessment creation.** With `T4` = 60 min, the sizing rule becomes `T2 (720) ≥ T3 (180) + T4 (60) + slack`, leaving 8 h of slack. This is a **product** cap, not a security control; the security ceiling remains `T2`. `T3` is **not** an idle timeout and must never be described as one.

**Exact proposed owner approval wording.**

> **`O-7` — exam duration cap (`T3`).** I approve `T3` = **180 minutes**, with a nominal exam length of 90 minutes, enforced when an assessment is created or published. This is a product cap on exam duration, not an idle timeout and not a session lifetime; it is not implemented by this approval.

**Consequences and risks.** Prevents an exam that cannot fit inside the session; no runtime effect today because the academic domain does not exist. Risk: if the cap is enforced only in the UI, a direct API call could exceed it — the check must live in the backend validator when Phase 1 exists. **Dependencies:** the assessment model (Phase 1), `T2` implementation for the arithmetic to be true. **Order:** `O-7` can be recorded now, implemented only with the academic domain.

#### 13.3.1 The "idle timeout" reading — verified and not recommended as `T3`

**Verified facts.** There is **no idle timeout** in the code. `refresh_tokens.lastUsedAt` exists (`schema.prisma`, `RefreshToken` model, `@default(now())`) and is **written** on every access-only refresh (`auth.service.js:1050-1054`), but it is **never compared to anything**: no `lastUsedAt: { lt: … }` filter exists anywhere, `authenticate` does not read it (`auth.middleware.js:23-132`), and the only consumer is the ordering of the session list (`auth.controller.js:701`). The 6-hour cleanup job deletes rows by `expiresAt` only (`token-cleanup.js:7-37`, started at `index.js:232`). API requests, browser navigation and access-token use do **not** update any row.

**Recommendation.** **Do not introduce an idle timeout.** It contradicts the approved `O-2` shape ("absolute and non-sliding, no idle timeout"), would need a per-request write (cost + contention) or a coarse granularity, and buys little for a single-user application whose absolute ceiling is 12 h. If the owner wants one anyway, it must be a **new owner decision** (for example `O-13`), specified as an additional bound with its own value and measurement — not folded into `T3`.

### 13.4 `O-8` / `T4` — pre-exam login lead

**Verified current implementation.** `T4` is a **duration in minutes**, not a session count. Nothing implements it: no operational documentation of a login lead exists, and no code reads it. The only related runtime behaviour is that login creates a session with a 2 h (or 30 d) lifetime; the exam arithmetic in the pack assumes "log in at most 60 minutes before the exam".

**Existing tests:** none. **Missing tests:** the sizing rule is documentation-only until an exam model exists; a documentation test is not meaningful.

**Options considered.**

| Option | Meaning | Consequence |
| --- | --- | --- |
| `T4` = 30 min | Log in at most 30 min early | Penalises early arrivals and pre-exam setup; conflicts with how a classroom actually works |
| **`T4` = 60 min (recommended)** | One hour of lead | Fits a real exam-day routine (arrival, seating, device check); leaves 8 h of slack inside `T2` |
| `T4` = 120 min | Two hours early | Unnecessarily generous; would still fit, but the rule loses credibility |
| No lead time ("log in shortly before") | Option O-A in the closure report | Already rejected: it turns a product rule into an undocumented proctor instruction |

**Recommendation — `T4` = 60 minutes, documented as an operational allowance.** It is the second term of `T2 ≥ T3 + T4 + slack` and exists so the sizing rule can be stated and tested, not enforced by code.

**Exact proposed owner approval wording.**

> **`O-8` — pre-exam login lead (`T4`).** I approve `T4` = **60 minutes**: a session created at most 60 minutes before an exam must still be valid for its full duration. This is a documented operational allowance and the second term of the session-sizing rule; it is not implemented by this approval.

**Consequences and risks.** Makes `T2`'s justification arithmetic rather than anecdotal. Risk: if `T4` is documented but `T2` stays 2 h, the rule is violated in practice — so `O-8` is dependent on `T2` implementation. **Dependencies:** `T2`, `T3`. **Order:** record now; implement with the exam domain.

#### 13.4.1 The "concurrent sessions" reading — verified facts, no limit exists

Because the brief raises it, the session-management behaviour is recorded here even though it is **not** `O-8`.

**Verified facts.**

- **No concurrent-session limit exists.** Nothing counts sessions per user; `login` always creates a new row (`auth.service.js:397-478`, and the equivalent at the OAuth/MFA/passkey sites).
- **The only implicit limit is per device, not per user:** `cleanupExistingSessionsForDevice` (`auth.service.js:228-247`) deletes every row with the **same `userId` + `fingerprint`** before a new login, and it is called at all five session-creation paths (`:458`, `:672`, `:1256`, `:1542`, `:1751`). When the client sends no fingerprint, nothing is cleaned.
- **Listing and revocation:** `GET /api/auth/sessions` lists every row for the user with `isCurrent` from the token's `sessionId` (`auth.controller.js:687-715`). `DELETE /api/auth/sessions/:id` refuses to revoke the current session and blacklists the target row (`:722-754`). `DELETE /api/auth/devices` revokes all *other* sessions and requires the refresh cookie for the caller (`device.controller.js:43-63`; `device.service.js:223-265`) — an API client without that cookie gets `400`.
- **Races:** two simultaneous logins from different fingerprints both succeed (unbounded). Two from the same fingerprint can interleave — `deleteMany` then `create` is not transactional, so the cleanup is best-effort, not a hard invariant.
- **Consumed rows appear as sessions:** a rotated row is kept with `tokenHash = "consumed:<hash>"` and still has `expiresAt`, so it is listed as an active session (known `C-6`).
- **Single-account risk:** the owner's one `SUPERADMIN`+`TEACHER` account has no second account to recover from a lockout. Any eviction policy that can revoke the *current* session during a login race would strand the operator until the password reset works; `revokeSession` already blocks self-revocation for exactly this reason.

**Recommendation (new scope, needs its own owner decision).** Do **not** add a hard session-count cap now. Replacing the per-device cleanup with a soft cap is defensible later — for example **8 active sessions per user, evicting the least-recently-used non-current session**, never the session performing the login — but it is a new policy, not `O-8`, and it must include a lockout-recovery statement for the single account. Recorded as **candidate `O-13`**; **not** recommended for approval in this pass.

### 13.5 `O-9` / `T5` — submission grace after attempt expiry

**Verified current implementation.** `T5` is a **duration in seconds** attached to an attempt's `expiresAt`, not to a session. Nothing implements it: no `ATTEMPT_SUBMIT_GRACE_SECONDS` key exists in `config/index.js` or anywhere else, and there is no attempt model to expire (`system_architecture.md:525` lists the key only as a *proposed* config entry). **Tests:** none. **Missing:** a boundary test "submit at `expiresAt − 1 s` accepted / `expiresAt + 1 s` accepted within grace / `expiresAt + 31 s` rejected" once the model exists.

**Options considered.**

| Option | Meaning | Consequence |
| --- | --- | --- |
| `T5` = 0 s | Hard close at `expiresAt` | Network latency alone will reject genuine submissions; support burden |
| **`T5` = 30 s (recommended)** | Small post-deadline window | Absorbs realistic latency without materially extending the exam; orthogonal to the session |
| `T5` = 60 s | Wider grace | Two extra minutes of exam time across many attempts; invites "the network was slow" disputes |
| `T5` = 5 min | De-facto extension | Changes the exam contract; not a grace period any more |

**Recommendation — `T5` = 30 seconds, enforced server-side against `attempt.expiresAt`, never against the session.** A submission at `expiresAt + 29 s` is accepted and stored with the real submission timestamp; at `+31 s` it is rejected with an explicit error. It must never be described as session recovery or as a session grace.

**Exact proposed owner approval wording.**

> **`O-9` — submission grace (`T5`).** I approve `T5` = **30 seconds** after `attempt.expiresAt` for submissions only. It is enforced server-side against the attempt deadline, it applies to no other operation, and it is not a session grace or an extension of the exam; it is not implemented by this approval.

**Consequences and risks.** Removes a class of false late-submission failures. Risk: if implemented on the client or as an extension of `expiresAt` itself, it silently lengthens the exam — the deadline must remain immutable and the grace applied only at validation. **Dependencies:** the attempt model (Phase 1). **Order:** record now; implement with attempts.

#### 13.5.1 The "rotation grace" reading — verified facts, and why no grace is recommended

**Verified facts.** Rotation is a single atomic compare-and-set: `updateMany({ where: { id, tokenHash }, data: { tokenHash: 'consumed:<hash>' } })`, and a loser (`count !== 1`) gets a plain `401` (`auth.service.js:904-915`). A later presentation of the old token no longer matches any row, so it takes the "token not in DB" path (`:777-785`) — logged as `REFRESH_REUSE_DETECTION`, **without** the nuclear revocation reserved for genuinely blacklisted tokens. The successor row is created with a **new** `sessionId` and a **fresh** `expiresAt` (`:917-935`) — sliding, contrary to `T2`. The browser never rotates (`proxy.js:128`, `lib/session.js:91` both send `mode: "access_only"`, which does not rotate and keeps the same `sessionId`, `auth.service.js:1041-1054`).

**Existing tests** (`authn-audit-fixes.test.js:332-415`): one legitimate rotation mints exactly one successor; two concurrent rotations of the same token produce exactly one success and one rejection with no blacklist entry; a sequential replay is rejected and mints nothing. **Missing:** none required for the current behaviour; a grace period would need new tests and would change the concurrent-replay expectation.

**How legitimate concurrency differs from malicious reuse — and why a grace period is the wrong tool.** Legitimate concurrency in this product is already handled: browsers use `access_only` (idempotent, no rotation), and a rotating API client that races itself gets exactly one winner. A grace period would let the *same* consumed token be presented again and return the successor — which is indistinguishable, on the server, from an attacker replaying a token stolen within the window. The only robust discriminator would be client-bound state (sender-constrained tokens or a per-client nonce), which this codebase does not have. **Recommendation: no rotation grace (`T5` is not it).** If a rotating client ever needs retry semantics, the correct fix is "retry with the token you were just issued", not "re-accept the token you already spent".

### 13.6 `O-10` — NFR-23 against the approved `T2`

**Status: APPROVED 2026-11-02 (`O-10`) — documentation wording only. NFR-23's text is not yet edited and `T2` is unchanged. See § 13.12.**

**Verified occurrences.** NFR-23 exists in one authoritative place: `software_requirements.md:209`, worded as *"`TOKEN_REFRESH_TTL` must exceed the longest exam plus login lead time … (default deployment value 8 h)"*. Everything else in the repository is a reference to it: `system_architecture.md` (banner/§ 5.3), `implementation_roadmap.md` (item 1.9, Phase 1 row), the canonical record (§§ 3.8, 5.2, 7.9, 12.3, 13.4), the pack (§ 0, § 7, § 8, § 10, § 11), and the historical reports (`phase_0_2_2_owner_decision_pack.md:401`, `phase_0_2_decision_closure.md:549,935,1010`). The code does not implement 8 h anywhere: the row is 2 h / 30 d.

**What NFR-23 actually describes.** It is a **deployment-sizing requirement about the normal absolute session lifetime** — the bound that must exceed `T3 + T4`. It is not a maximum lifetime (that is Remember Me = 30 d), not an idle timeout (there is none), and not the refresh-token PASETO `exp` (7 d, an implementation detail). The three are currently conflated in its prose, which is why the number is wrong.

**Smallest consistent correction (recommended, not applied).** Replace the "default deployment value 8 h" figure with **12 h**, and make the sentence name its subject explicitly:

> … `TOKEN_REFRESH_TTL` must exceed the longest exam plus login lead time. The **normal absolute session lifetime is 12 h** (`T2`), which satisfies `T2 ≥ T3 (180 min) + T4 (60 min) + slack`; Remember Me raises the ceiling to 30 d. The 8 h figure was legacy guidance and is withdrawn.

**Recommendation — approve the wording change, do not change `T2`, do not touch code.** Risk if done carelessly: rewriting NFR-23 as "maximum session lifetime 12 h" would contradict the approved 30-day Remember Me ceiling; rewriting it as an idle timeout would contradict `O-2`. The correction must keep the distinction. **Dependencies:** none (documentation only). **Order:** can be applied immediately after approval, independent of `O-11`.

**Exact proposed owner approval wording.**

> **`O-10` — NFR-23 correction.** I approve correcting NFR-23 from "8 h" to **12 h**, and restating it as the **normal absolute session lifetime** (`T2`), sized as `T3 + T4 + slack`, with Remember Me's 30-day absolute ceiling separate and unchanged. The requirement's meaning does not become "maximum session lifetime" or "idle timeout". `T2` itself is not changed by this approval.

### 13.7 `O-12` / `S-1` — refresh tokens accepted as bearer access tokens

**Status: APPROVED 2026-11-02 (`O-12`) as an implementation design decision — NOT implemented (`O-11` pending). `C-10` is explicitly excluded. The test scope in this subsection is corrected in § 13.12.**

**Verified current implementation — the defect is real and still present.**

- `generateAccessToken` (`core/utils/auth.js:56-70`) and `generateRefreshToken` (`:72-86`) build **the same claim shape** with the **same signing key**, the same `iss`, the same `aud`, and **no purpose/type claim**.
- `verifyAccessToken` and `verifyRefreshToken` (`:137-147`) are the same function: both call `decrypt`, which only checks `exp`, `iss` and `aud` (`:106-135`). Nothing distinguishes a refresh token from an access token cryptographically.
- Refresh tokens carry **only `{ userId }`** (`auth.service.js:403-406`, `:621-623`, `:893-896`, `:1218-1222`, `:1503-1508`, `:1695-1699`), so they have **no `sessionId`**.
- `authenticate` (`auth.middleware.js:23-132`) verifies the bearer token, then performs the session lookup **only when `decoded.sessionId` exists** (`:51-59`). With no `sessionId`, the lookup is skipped; the user is then loaded from the database and roles/permissions are derived from the database, so a refresh token authenticates as its user on **every protected route**.
- Consequently, for a token presented that way: **session revocation is not checked** (no row lookup), **session expiry is not checked** (`expiresAt` is never consulted in `authenticate` — `C-10`), and the only bound is the refresh token's own 7 d / 30 d `exp`.
- **All issuance paths are affected identically**: password login, Google, Apple, MFA completion, passkey login, and both refresh modes use the same two generators.
- **No non-browser client relies on the behaviour.** The web app sends the access cookie or `Authorization: Bearer <access>`; nothing sends a refresh token as a bearer token (repository search). The only consumers of refresh tokens are `/auth/refresh`, `/auth/logout` and `/auth/devices` (which read the cookie).

**Existing tests.** `token-claims.test.js` covers missing/invalid `iss`, missing/invalid `aud`, expiry and tampering — **it never tests token purpose**, because purpose does not exist. `authn-audit-fixes.test.js` covers atomic rotation. **No test asserts that a refresh token is rejected as an access token**, and none asserts the reverse.

**Options considered.**

| Option | Mechanism | Assessment |
| --- | --- | --- |
| A. Token-purpose claim | `purpose: "access"` / `"refresh"` in the payload; `verifyAccessToken`/`verifyRefreshToken` reject the wrong purpose | Smallest complete fix; no key management; break-glass obvious |
| B. Separate signing keys | Distinct PASETO key pairs for the two token classes | Strongest separation, but adds two secrets to every environment and to rotation procedures; **not** required if A is enforced at both verification entry points |
| C. Refresh binding only | Add `sessionId` to refresh tokens | Necessary anyway (so revocation/expiry apply to refresh tokens too), but **not sufficient**: access-token validation would still accept a refresh token carrying a matching `sessionId` |
| D. Server-side session check on every request | Check the row in `authenticate` | Required for `C-10`, and it is a defence in depth; but a refresh token would still authenticate whenever its (new) `sessionId` row is alive |

**Recommendation — A + C, with the `C-10` check as a dependent requirement (not part of this approval).**

1. Add `purpose` to both generators; `verifyAccessToken` accepts only `"access"`, `verifyRefreshToken` only `"refresh"`. Reject a token with a missing purpose (**fail closed**).
2. Add `sessionId` to refresh tokens, keeping `userId`; rotation keeps passing the new session id.
3. `authenticate` additionally rejects any token whose `purpose !== "access"` before touching the database, and requires `sessionId` for session-scoped routes.
4. The `C-10` session-expiry check (`refresh_tokens.expiresAt` in `authenticate`) remains a separate requirement — it is recorded in canonical § 12.2 and is **not** approved or implemented here.
5. `S-1` is fixed independently of `DEC-6`'s cookies; it does not wait for `O-11`, but it also must not be silently bundled with it.

**Regression tests required (proposed, not written).**

| # | Test | Expected |
| --- | --- | --- |
| 1 | Refresh token sent as `Authorization: Bearer` to a protected route | `401` |
| 2 | Access token posted to `/auth/refresh` | `401` |
| 3 | Access token for a deleted/revoked session | `401` |
| 4 | Access token still inside `exp`, session row past `expiresAt` | `401` (this is `C-10`'s boundary; mark it as `C-10`, not `S-1`) |
| 5 | Legitimate login → refresh → rotate → access works | `200`, exactly one successor |
| 6 | Google, Apple, MFA-completion and passkey login each produce a working access token and a refresh token that is rejected as a bearer | all pass |

**Consequences and risks.** The fix **invalidates every token issued before deployment** (no `purpose` claim), forcing a one-time re-login for all users — acceptable for a single-operator application, but it must be stated in the release note and must not be done silently. The `sessionId` addition is invisible to clients. Risk: a partial fix (purpose check only in `authenticate`, not in `verifyAccessToken`) would leave the defect reachable from any other caller of `verifyAccessToken`; both entry points must be changed together. **Dependencies:** none on `O-11`; overlaps `C-10` (test 4), `DEC-9` (no) and the cookie work (no). **Order:** `O-12` can be implemented before or after `O-11`, but not split.

**Exact proposed owner approval wording.**

> **`O-12` — `S-1` token-purpose separation.** I approve a standalone security fix: access tokens and refresh tokens must be cryptographically distinguishable by a `purpose` claim enforced in both verification functions, refresh tokens must carry the `sessionId` of their session, and `authenticate` must reject any token that is not an access token. The fix is independent of `DEC-6`'s cookie and lifetime work, it is not implemented by this approval, and it does not change `T1`, `T2`, Remember Me or NFR-23. I understand that deploying it invalidates all existing tokens and requires a one-time re-login.

### 13.8 Cross-decision consistency matrix

`▲` consistent · `~` consistent with a caveat · `✗` conflicting/unsafe.

| Decision | `T1` 600 s | `T2` 12 h abs | Remember Me 30 d | `T3` 180 min | `T4` 60 min | `T5` 30 s | `O-4` persistence | `O-5` Next writer | `O-6` CSRF | `O-10` NFR-23 | `O-12` S-1 | `C-10` | `DEC-9` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **`T1` 600 s** | — | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ~ | ▲ | ▲ |
| **`T2` 12 h abs** | ▲ | — | ▲ (ceiling above it) | ✗ if `T3`+`T4` > 12 h | ▲ (720 ≥ 180+60) | ▲ | ▲ (`Max-Age` = deadline) | ▲ | ▲ | ✗ until `O-10` is applied | ▲ | ✗ (expiry unchecked today) | ▲ |
| **Remember Me 30 d** | ▲ | ▲ | — | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ~ (NFR-23 must not become "max") | ▲ | ✗ (same) | ▲ |
| **`T3` 180 min** | ▲ | ▲ | ▲ | — | ▲ (must add up) | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ |
| **`T4` 60 min** | ▲ | ▲ | ▲ | ▲ | — | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ |
| **`T5` 30 s** | ▲ | ▲ | ▲ | ▲ | ▲ | — | ▲ | ▲ | ▲ (separate from cookies) | ▲ | ▲ | ▲ | ▲ |
| **`O-4`** | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | — | ✗ if the backend still writes `Max-Age` | ~ (CSRF cookie stays session) | ▲ | ▲ | ✗ (cookie alive, row expired → 401) | ▲ |
| **`O-5`** | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ✗ if the backend keeps writing cookies | — | ▲ (one writer for `ps-*`) | ▲ | ▲ | ▲ | ▲ |
| **`O-6`** | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ (session-scoped CSRF) | ▲ | — | ▲ | ▲ | ▲ | ▲ |
| **`O-10`** | ▲ | ✗ while text says 8 h | ~ | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | — | ▲ | ▲ | ▲ |
| **`O-12` S-1** | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | — | ~ (`C-10` tests split out in § 13.12) | ▲ |
| **`C-10`** | ▲ | ✗ (session expiry unchecked) | ✗ | ▲ | ▲ | ▲ | ✗ | ▲ | ▲ | ▲ | ~ (overlap, not identical) | — | ▲ |
| **`DEC-9`** | ▲ | ▲ | ▲ | ▲ | ▲ | ▲ | ~ (access only) | ▲ | ▲ | ▲ | ▲ | ▲ | — |

**Conflicting or incomplete combinations, explicitly.**

1. **`T2` = 12 h with NFR-23 still saying 8 h** — the documented sizing rule is wrong until `O-10`; `T2` itself is fine.
2. **`T2` with `C-10` unfixed** — an access token can outlive its session; the approved absolute bound is not enforced at request time.
3. **`O-4` with a backend that still writes cookies** — two `Max-Age` policies; `INV-S1` cannot hold until `O-5` lands.
4. **Remember Me 30 d read as "maximum session lifetime"** — would contradict `O-10`'s corrected wording; the ceiling is per explicitly-remembered session.
5. **An idle timeout introduced as `T3`** — contradicts the approved `O-2` shape ("no idle timeout"); it would need its own decision (`O-13`).
6. **A rotation grace introduced as `T5`** — contradicts the atomic rotation design and would weaken replay detection; it would need its own decision, and is not recommended.
7. **A concurrent-session cap introduced as `T4`** — no such policy exists; it would need its own decision (`O-13`) plus a lockout-recovery statement for the single owner account.
8. **`O-12` applied only in `authenticate`** — leaves `verifyAccessToken` accepting refresh tokens for any other caller; unsafe partial fix.

**Assumptions still requiring owner decisions:** the actual `T3`/`T4`/`T5` values (§§ 13.3–13.5), the NFR-23 wording (`O-10`), the `S-1` fix (`O-12`), and — if the owner wants them at all — the three concepts the brief named, which need new numbers (`O-13`…).

### 13.9 Exact approval statements — status as of 2026-11-02

Each statement is individually approvable. None is approved by this section.

| # | Statement | Status |
| --- | --- | --- |
| **`O-7`** | Exam duration cap `T3` = **180 minutes** (nominal 90), enforced at assessment creation; a product cap, not an idle timeout. | **DEFERRED 2026-11-02 — academic domain** |
| **`O-8`** | Pre-exam login lead `T4` = **60 minutes**, documented as the second term of `T2 ≥ T3 + T4 + slack`. | **DEFERRED 2026-11-02 — academic domain** |
| **`O-9`** | Submission grace `T5` = **30 seconds** after `attempt.expiresAt`, submissions only, never a session grace. | **DEFERRED 2026-11-02 — academic domain** |
| **`O-10`** | NFR-23 corrected from "8 h" to **12 h**, restated as the **normal absolute session lifetime**, with Remember Me's 30-day ceiling separate. | **APPROVED as a design (2026-11-02)** — text not yet edited |
| **`O-12`** | Standalone `S-1` fix: `purpose` claim enforced in both verifiers, `sessionId` on refresh tokens, `authenticate` rejects non-access tokens; deployment invalidates existing tokens. | **APPROVED as a design (2026-11-02)** — not implemented |
| **`O-13`** *(candidate, not proposed for approval)* | Optional new decisions if the owner wants them: idle timeout, concurrent-session cap, rotation grace. None is recommended; each would need its own value and measurement. | **NOT PROPOSED — NEW SCOPE** |

### 13.10 Implementation order and dependencies (when authorised)

1. **`O-10`** — documentation only, no code, no dependency; can be applied first.
2. **`O-12`** — independent of the cookie work; invalidates all tokens once; must land as one change with its six regression tests.
3. **`O-7`/`O-8`/`O-9`** — only with the academic domain (assessment/attempt models); no effect until then.
4. **`T1`/`T2`/Remember Me + `O-4`/`O-5`/`O-6`** — under `O-11`, as one coherent session change (`INV-S1` cannot be half-implemented).
5. **`C-10`** — with or immediately after `O-12`; separate approval.

### 13.11 Verification of this section

- Approved state re-verified against today's code (§ 13.2), not copied: `TOKEN_ACCESS_TTL` `1m`, 2 h/30 d literals, `access_only` re-stamp, `SameSite=none`, unchanged CSRF.
- `T3`/`T4`/`T5` definitions taken from the canonical record and pack, and the brief's alternative labels are recorded as **not** being those decisions (§ 13.1).
- The idle-timeout, concurrent-session and rotation-grace questions are analysed separately and marked as new scope (§§ 13.3.1, 13.4.1, 13.5.1).
- Every `S-1` claim is verified in the source: same key/`iss`/`aud`, no purpose claim, `{ userId }`-only refresh payloads, session check gated on `sessionId` (`auth.middleware.js:51-59`).
- Tests are cited where they exist (`authn-audit-fixes.test.js:332-415`, `token-claims.test.js`) and **missing tests are stated as missing**.
- `O-7`–`O-9` are **deferred to the academic domain**, `O-10` and `O-12` are **approved as designs** (§ 13.12), and none of it is implemented; `DEC-6` remains **PARTIAL / OPEN**; Phase 1 remains **NO-GO**.
- Only this pack section and `task.md` changed; no runtime, test, configuration, schema, migration or database state was touched.

### 13.12 Approval record, test-scope correction and `T3`–`T5` deferral (2026-11-02)

**`O-10` — approved as a design.** NFR-23 is corrected from **8 h to 12 h** and defined as the **normal absolute session lifetime** (`T2`). Remember Me remains a separate 30-day absolute ceiling. `T2` is unchanged, **no runtime implementation is authorised**, and NFR-23's file still says 8 h until the documentation-only edit is applied.

**`O-12` — approved as an implementation design decision.** The six requirements (purpose claim on both token classes; both verifiers enforce it; `sessionId` on refresh tokens; middleware rejects non-access tokens; legitimate refresh continues to work; regression tests) are recorded in canonical § 14.1. **Not implemented** — `O-11` remains pending. Deploying it will invalidate every existing token once.

#### `O-12` and `C-10` — corrected test scope

The single table in § 13.7 mixed the two issues. Corrected split:

| Suite | # | Test | Statement |
| --- | --- | --- | --- |
| **`O-12`** | 1 | Refresh token sent to a protected route is rejected | `O-12` req. 1, 2, 4 |
| **`O-12`** | 2 | Access token posted to `/auth/refresh` is rejected | `O-12` req. 1, 2 |
| **`O-12`** | 3 | Token with no `purpose` claim is rejected (fail closed) | `O-12` req. 1, 2 |
| **`O-12`** | 4 | Legitimate login yields a working access token and a non-bearer refresh token | `O-12` req. 3, 5 |
| **`O-12`** | 5 | Rotate and `access_only` refresh still work; the rotated access token authenticates | `O-12` req. 3, 5 |
| **`O-12`** | 6 | Google, Apple, MFA-completion and passkey logins each yield a working access token and a non-bearer refresh token | `O-12` req. 5 |
| **`C-10`** | 1 | Valid access token whose session row **exists but is past `expiresAt`** is rejected | **`C-10` — NOT approved** |
| **`C-10`** | 2 | Valid access token whose session row was deleted (revoked) is rejected | **`C-10` — regression; already true today** |
| **`C-10`** | 3 | Boundary: accepted just before `expiresAt`, rejected at/after it | **`C-10` — NOT approved** |

§ 13.7's old test 4 (session row past `expiresAt`) is **`C-10`**, not `O-12`, and must not be implemented under this approval. Enforcing `refresh_tokens.expiresAt` in `authenticate` is a `C-10` behaviour; `O-12` must not add it.

#### `T3`–`T5` — deferred out of `DEC-6`

| Parameter | Meaning | Status |
| --- | --- | --- |
| `T3` | Maximum exam duration (nominal 90, proposed 180) | **DEFERRED — academic domain** |
| `T4` | Pre-exam login lead (proposed 60) | **DEFERRED — academic domain** |
| `T5` | Submission grace after `attempt.expiresAt` (proposed 30 s) | **DEFERRED — academic domain** |

They are academic product parameters, **not** authentication session parameters, and are **no longer `DEC-6` closure criteria**. The proposals remain unapplied. The idle-timeout, concurrent-session-cap and rotation-grace concepts (§§ 13.3.1–13.5.1) stay separate and must not carry these labels.

**Proposed destinations (not moved, not edited).** `T3` → an assessment-duration requirement in `software_requirements.md` plus a `BR-` exam rule in `business_rules.md`; `T4` → an operational exam-day rule in `business_rules.md` with a note in `implementation_roadmap.md`; `T5` → an attempt-submission `BR-` rule in `business_rules.md` and the `ATTEMPT_SUBMIT_GRACE_SECONDS` config entry in `system_architecture.md` when Phase 1 exists.

#### `DEC-6` after this revision

`O-1`–`O-6`, `O-10` are answered; `O-7`–`O-9` are deferred (no longer counted); **`O-11` is the only open item**. `DEC-6` therefore remains **PARTIAL / OPEN** until `O-11` is answered. `O-12` is a separate defect and never was a closure item. Phase 1 remains **NO-GO**. Nothing approved is implemented.

---

## 14. Final readiness review — `C-10` proposal, implementation plans and Phase 1 reconciliation (2026-11-02)

**Status: `C-10` WAS APPROVED ON 2026-11-02 AND IS NOW IMPLEMENTED (canonical § 15, § 14.2).** The rest of this section is the analysis as written before the decision. `O-11` remains PENDING; `O-11` remains PENDING; `O-12` remains an approved design with no implementation; `DEC-6` remains PARTIAL / OPEN; Phase 1 remains NO-GO.** No source, test, fixture, configuration, schema, migration, database, role or seed was changed. Only this pack and `task.md` were edited.

### 14.1 Confirmed state (re-read from the current files, not from summaries)

| Decision | Recorded status | Runtime evidence today |
| --- | --- | --- |
| `T1` = 600 s (`10m`) | Approved, **value only** | `config/index.js:17` default `1m` |
| `T2` = 12 h absolute, non-sliding | Approved, **value only** | rows and cookies still 2 h; rotation recomputes `now + 2 h` |
| Remember Me = 30 d absolute | Approved, **value only** | 30 d literal at the same sites |
| `O-4` persistent cookie, remaining lifetime | Approved, **design only** | `proxy.js` re-stamps `now + 2 h` on `access_only` |
| `O-5` Next sole browser-cookie writer, `Lax` | Approved, **design only** | backend still sets `none` cookies; `persistBackendCookies` relays headers |
| `O-6` session CSRF, one handshake + one retry | Approved, **design only** | per-mutation handshake exists; bounded retry does not |
| `O-10` NFR-23 = 12 h | Approved, **design only** | `software_requirements.md:209` still says 8 h |
| `O-12` token-purpose separation | Approved, **design only** | no `purpose` claim exists; `S-1` live |
| `INV-S1` one absolute deadline | Approved, **not implemented** | three different deadlines |
| `O-11` | **PENDING** | — |
| `C-10` | **UNRESOLVED** | no session-expiry check in `authenticate` |
| `T3`/`T4`/`T5` | **DEFERRED — academic domain** | no attempt/assessment model exists |

### 14.2 `C-10` — findings, invariant evaluation and proposal

**Status after the fact: APPROVED 2026-11-02 and IMPLEMENTED.** The five codes, the request-time check and the API-key exclusion were implemented as proposed in this subsection; the verified result, including the one documented limitation, is in canonical § 15. The text below is preserved as the proposal that was approved.

#### Verified authentication lifecycle

| Question | Verified answer | Evidence |
| --- | --- | --- |
| Where is access-token expiry checked? | In `decrypt` → PASETO `V4.verify` plus a manual `exp <= Date.now()` check, on every request | `core/utils/auth.js:106-141` |
| Where is session existence checked? | In `authenticate`, **only when `decoded.sessionId` is present** | `core/middlewares/auth.middleware.js:48-59` |
| Is session `expiresAt` checked on every authenticated request? | **No.** It is checked only in `refresh` and `refreshAccessOnly` | `auth.service.js:787-792`, `:1008-1013` |
| Is revocation checked on every authenticated request? | **Yes, for tokens that carry `sessionId`** — the row lookup 401s when the row is gone. Tokens without `sessionId` skip it entirely (`S-1`) | `auth.middleware.js:51-59` |
| Can an access token remain valid after its session expires? | **Yes, up to the access token's own `exp`** — the row still exists, so the presence check passes | same |
| Do refresh and `access_only` enforce the same deadline? | Both compare `storedToken.expiresAt < now`; `access_only` does **not** move the deadline, `rotate` recomputes it (sliding) | `:787-792`, `:1008-1013`, `:917-935` |
| Does cleanup affect correctness? | Yes, negatively: expired rows are deleted only every 6 h, so the presence check can still pass long after expiry | `token-cleanup.js:7-37`, `index.js:232` |
| Multiple sessions per user | Each login creates its own row and `sessionId`; revocation is per row; nothing aggregates them | `auth.service.js:397-478` |
| Any route intentionally authenticates without a session? | **Yes — API-key auth** (`authenticateApiKey`), a separate path that must keep working. Legacy `encrypt()` tokens also lack `sessionId`, but `encrypt()` has no call site | `auth.middleware.js:26-29`; `auth.js:88-104` |

**Conclusion.** `C-10` is real and narrower than "session handling is broken": revocation works for session-bound tokens, expiry does not. A stolen or merely old access token can outlive its session by up to `T1`.

#### The proposed invariant, evaluated explicitly

> An authenticated request is accepted only when the presented token is a valid access token and its associated session exists, is not revoked, and has not expired. Access-token validity must never extend the lifetime of the associated session.

**Assessment: correct, complete, and achievable without schema change.** Four points need to be made explicit so the implementation cannot drift:

1. **Mandatory `sessionId`.** "Its associated session" must mean the token *carries* a `sessionId`; a token without one cannot satisfy the invariant. This overlaps `O-12`'s requirement 4, but it is **not** the same test: `O-12` fixes token *type*, `C-10` fixes session *state*. `C-10` may land first only if it does not silently add purpose claims — it should reject a missing `sessionId` on the session-bound path, and leave token typing to `O-12`.
2. **API keys are out of scope.** They authenticate a machine, not a session, and follow a different path. The invariant applies to bearer/cookie access tokens.
3. **`expiresAt` must be compared at request time, not delegated to cleanup.** Deleting expired rows is housekeeping; correctness must not depend on a 6-hour timer.
4. **Revoked vs expired must be distinguishable to the client** (both `401`, different codes), so the UI can choose "session expired, sign in again" versus "session revoked".

#### HTTP and error semantics

| Situation | Status | Code (proposed) | Rationale |
| --- | --- | --- | --- |
| Missing token | `401` | `AUTH_MISSING` | Authentication failure |
| Malformed/invalid token | `401` | `AUTH_INVALID` | Authentication failure |
| Missing `sessionId` on a session-bound token | `401` | `AUTH_NO_SESSION` | Cannot prove a live session |
| Session row missing (revoked, logged out, logout-all) | `401` | `SESSION_REVOKED` | Authentication failure, not authorization |
| Session row exists, `expiresAt <= now` | `401` | `SESSION_EXPIRED` | The point of `C-10` |
| Valid token + valid session, wrong role/permission | `403` | `FORBIDDEN` | Authorization failure — unchanged |
| Account inactive / deleted | `403` / `401` | `ACCOUNT_INACTIVE` / `ACCOUNT_GONE` | Existing behaviour kept |
| API-key request | unchanged | — | Separate path |

`401` is correct for expiry because the credential no longer authenticates; `403` must stay reserved for an authenticated principal lacking a permission. The frontend already treats `401` from refresh as "clear and re-login"; the new codes let it avoid a refresh loop.

#### Design options

| Option | Security | Consistency / revocation latency | DB load | Failure behaviour | Complexity |
| --- | --- | --- | --- | --- | --- |
| **A. Session-row check on every authenticated request** (recommended) | Complete: expiry + revocation at request time | Immediate (0 s) | One indexed `findUnique` by primary key per request — the same lookup already happens today for session-bound tokens | Fails closed (401) | Minimal: add two conditions to an existing query |
| B. Bounded cache (e.g. 30 s TTL) keyed by `sessionId` | Good, but a revoked/expired session can be accepted for up to the TTL | Up to the TTL (30 s) | Lower | Fail-open on cache miss if implemented carelessly | Higher: invalidation on logout, logout-all, rotation, device revoke, password reset, role change |
| C. Rely on the 6-hour cleanup job | **Unsafe** — up to 6 h of post-expiry acceptance | 6 h | None | Silent acceptance | Trivial, but wrong |
| D. Shorten `T1` instead | Reduces the window, never removes it; hurts refresh volume and contradicts the approved `T1` | `T1` | — | — | — |

**Recommendation: Option A, no cache.** The application is single-owner; the query is a primary-key lookup already present on the session-bound path; there is no measured load problem (`A-3` remains unmeasured, but this adds no new query on the current path — it *completes* one). Caching would add invalidation obligations across logout, logout-all, rotation, device revocation and password reset — precisely the paths where a stale `alive` is most dangerous. If a cache is ever proposed, it must (a) be keyed by `sessionId`, (b) be invalidated synchronously in every revocation path, and (c) state its maximum stale window — for this application that window should be **0 s**, which is another way of saying "no cache".

**Implementation shape (not performed).** In `authenticate`: require `sessionId`, fetch the row by id, reject when absent (401 `SESSION_REVOKED`) or when `expiresAt <= now` (401 `SESSION_EXPIRED`), then continue to the existing user/role load. The row is already fetched, so the cost is unchanged; `token-cleanup` remains housekeeping only.

#### Exact owner approval wording — `C-10`

**Status: APPROVED 2026-11-02 — implemented (canonical § 15.1, § 15.2).**

> **`C-10` — session validity on every authenticated request.** I approve enforcing, in the ordinary authentication middleware, that an authenticated request is accepted only when the presented token is a valid access token **and** its associated session exists, is not revoked, and has not expired. A token that carries no `sessionId` on the session-bound path is rejected. Access-token validity must never extend the lifetime of its session, and correctness must not depend on the periodic cleanup job. Missing, invalid, session-less, revoked and expired cases return `401` with distinct error codes; `403` remains reserved for authorization failures. API-key authentication is unchanged. This is a separate decision from `O-12`; it does not add token typing, and implementing it does not implement `O-12`.

### 14.3 `O-11` — staged implementation plan for the approved DEC-6 decisions

No stage is authorised. Each row is the change a future `O-11` authorisation would cover.

#### Stage A — `T1`/`T2`/Remember Me lifetimes and `INV-S1`

| Field | Content |
| --- | --- |
| Files / functions | `core/config/index.js:15-18` (TTL schema); `core/utils/auth.js:56-86` (generators), `:137-147` (verifiers); `modules/auth/services/auth.service.js` session creation at `:397-478` (login), `:614-690` (`loginWithOAuth`), `:887-935` (`refresh`), `:1214-1274` (`googleLogin`), `:1499-1560` (`verifyMfa`), `:1695-1769` (`finalizePasskeyLogin`) |
| Existing behaviour | `rememberMe ? 30 d : 2 h` computed independently at six sites; rotation recomputes `now + TTL` (sliding); PASETO refresh `exp` is 7 d (`TOKEN_REFRESH_TTL`) and is unrelated to the row |
| Required change | One helper `computeSessionDeadline({ rememberMe, now })` → absolute `Date`; every site writes it to `expiresAt` **and** passes the remaining seconds to `generateRefreshToken`, so row, token `exp` and (Stage B) cookie share one instant; rotation copies the parent row's `expiresAt` and never recomputes; `TOKEN_ACCESS_TTL` default becomes `10m`; `T2`/Remember Me become configuration (`SESSION_TTL=12h`, `SESSION_REMEMBER_TTL=30d`) |
| Dependencies | Stage B consumes the same deadline; `C-10` makes the deadline enforceable |
| Schema / migration | **None** — `refresh_tokens.expiresAt` already exists; inheritance needs no new column |
| Tests | absolute deadline set at login; rotation inherits the parent deadline (no drift); Remember Me ceiling 30 d; `T1` = 600 s actually issued; boundary at the deadline; no `now + TTL` recomputation remains |
| Regression risks | Six sites can drift if the helper is not the only writer; PASETO `exp` and row must move together or refresh fails early/late; `refreshAccessOnly` must not touch the row |
| Rollback | Single config flip back to `2h`/`7d` and revert the helper; no schema to undo |
| Deployment order | 1st — everything else consumes the deadline |
| Blocked by | **`C-10`** for the *guarantee*; code can be written without it, but shipping it without `C-10` would advertise a session bound that requests do not enforce |

#### Stage B — `O-4` refresh-cookie persistence

| Field | Content |
| --- | --- |
| Files / functions | `frontend/lib/session.js:32-58` (`createSession`), `:76-115` (`refreshAccessOnly`); `frontend/proxy.js:176-195`; backend response shape in `auth.controller.js` (login/refresh/OAuth/MFA/passkey) must add `sessionExpiresAt` |
| Existing behaviour | `expires` = `now + 2 h` (or 30 d); `access_only` re-stamps the cookie while the row keeps its original deadline |
| Required change | Cookie `Max-Age`/`Expires` = **remaining** time to the row deadline returned by the server; a rewrite never computes a fresh TTL; login writes the full remaining deadline; logout, logout-all and account deletion clear through the shared helper |
| Dependencies | Stage A (deadline value); Stage C (the helper that writes) |
| Schema / migration | None |
| Tests | cookie expiry ≈ row `expiresAt`; successive `access_only` refreshes never extend it; logout/logout-all/delete-account clear; restart inside the window resumes |
| Regression risks | An additive API field is required; if the frontend falls back to a literal TTL the bug returns silently |
| Rollback | Revert the cookie writer to the 2 h literal; no data impact |
| Deployment order | 2nd (with Stage C) |
| Blocked by | Stage A; **`C-10`** for the same reason |

#### Stage C — `O-5` cookie ownership

| Field | Content |
| --- | --- |
| Files / functions | New `frontend/lib/cookies.js` (one `writeAuthCookie`/`clearAuthCookies`); `frontend/lib/session.js`; `frontend/proxy.js`; `frontend/actions/auth.js:21-38` (`persistBackendCookies`), call sites `:73`, `:236`, `:439`, `:528`, `:604`, `:814`; `frontend/app/api/auth/csrf/route.js:27-30`; backend removal/gating at `auth.controller.js:21-31`, `:73-82`, `:127-136`, `:176-185`, `:222-231`, `:344-348`, `:552-592`, `:629-638`, clearing at `:237-259`, `user.controller.js:193` |
| Existing behaviour | Two writers; `persistBackendCookies` re-emits raw `Set-Cookie` with `httpOnly`/`lax`/no expiry; backend uses `none` in production |
| Required change | Next is the only browser writer, through the helper; the backend returns tokens (and the WebAuthn challenge) in JSON and emits no browser cookies; the CSRF route returns the token in the body only; every clear uses one helper |
| Dependencies | Stage B (same helper); an additive API change for the WebAuthn challenge |
| Schema / migration | None |
| Tests | attribute assertions per endpoint (`Lax`, `Secure` in production, `HttpOnly`, `Path=/`, no `Domain`); WebAuthn cookies 300 s; no backend `Set-Cookie` reaches the browser; clearing matches creation |
| Regression risks | **The only stage with an external-behaviour risk:** if any deployment serves the API browser-facing, removing backend cookies breaks it. Verified for this repository: the browser calls only the Next origin (`next.config.mjs` has no rewrites; no browser code fetches `NEXT_PUBLIC_API_URL`). This must be re-verified per deployment before release |
| Rollback | Re-enable backend `res.cookie` behind a flag (keep the code until the stage is proven) |
| Deployment order | 3rd, with Stage B |
| Blocked by | Stage A/B; **`C-10`** for the guarantee |

#### Stage D — `O-6` CSRF lifecycle

| Field | Content |
| --- | --- |
| Files / functions | `frontend/lib/actions.js:7-57` (`getCsrfConfig`); a thin wrapper around every backend mutation (used by `actions/auth.js` and the other action modules); backend `csrf.middleware.js` unchanged; error code from `csrf-csrf` (`EBADCSRFTOKEN`) |
| Existing behaviour | Every mutation re-handshakes; there is no retry logic; a `403` surfaces as a failure |
| Required change | A single helper performs the handshake, sends the mutation, and on `403 EBADCSRFTOKEN` re-handshakes **once** and retries **once**; a second failure surfaces to the user; the first failure is never treated as logout; session isolation is unchanged |
| Dependencies | None on A–C, but it must land after Stage C if the CSRF cookie writer moves |
| Schema / migration | None |
| Tests | one re-handshake + one retry on 403; second 403 does not loop; no cookie clearing on 403; cross-session token rejection unchanged |
| Regression risks | An unbounded retry is the classic mistake; guard with a single boolean and a hard cap |
| Rollback | Remove the wrapper; behaviour reverts to "no retry" |
| Deployment order | 3rd/4th |
| Blocked by | Nothing; `C-10` unrelated |

#### Stage E — `C-10` dependency analysis

`C-10` is **not** a line of code shared with `O-11`'s stages; it is the **enforcement point** that makes their result true:

| Stage | Depends on `C-10`? | Why |
| --- | --- | --- |
| A (`T2` absolute) | **Yes, semantically** | Without the expiry check, a session "ends" only when its refresh fails; a valid access token keeps working for up to `T1` past the deadline |
| B (`O-4` cookie `Max-Age`) | **Yes, semantically** | A cookie that expires at the deadline is only meaningful if the server also rejects the session at that instant |
| C (`O-5`) | No | Pure writer consolidation |
| D (`O-6`) | No | CSRF lifecycle |

**Recommendation.** Do **not** authorise `O-11` fully before `C-10` is decided. Two safe sequences:

1. **Preferred:** owner approves `C-10` → one `O-11` authorisation covers A+B+C+D with `C-10` implemented **as its own approved change** (separate commit, separate tests).
2. **Split:** `O-11` covers C and D now (no session semantics), and A+B wait for `C-10`. This delivers cookie hygiene without claiming an enforced session lifetime.

What must **not** happen: `O-11` implementing the `expiresAt` check because Stage A "needs" it. That would silently implement `C-10` under an authorisation that never mentioned it.

### 14.4 `O-12` — security workstream plan (design approved, implementation not authorised)

| Area | Current | Required change |
| --- | --- | --- |
| Token generation | `core/utils/auth.js:56-86`: identical claim sets, same key, `iss`, `aud` | Add `purpose: "access"` / `purpose: "refresh"`; refresh tokens additionally carry `sessionId` |
| Verification | `:137-147` both call the same `decrypt` (`:106-135`) | `verifyAccessToken` rejects anything but `purpose === "access"`; `verifyRefreshToken` rejects anything but `purpose === "refresh"`; a missing claim fails closed |
| Middleware | `auth.middleware.js:33-59` accepts any valid token | Reject any token whose purpose is not `access` before any database work |
| Issuance sites | `auth.service.js:397-478`, `:614-690`, `:887-935`, `:1214-1274`, `:1499-1560`, `:1695-1769` | Refresh-token payloads gain the session id that the access token already carries; rotation passes the new id |
| Deployment | — | Every existing token lacks `purpose` → **all sessions invalidated once**; must be announced, and rollback re-deploy restores the old code but not the old tokens (users re-login again) |

**`O-12` tests (must not include session-expiry cases):** refresh token rejected on protected routes; access token rejected by `/auth/refresh`; missing/incorrect `purpose` rejected; legitimate access + refresh work; rotate and `access_only` still work; Google/Apple/MFA/passkey each yield a working access token and a non-bearer refresh token.

**`C-10` tests (separate approval):** expired-but-present session rejected; revoked (deleted) session rejected — already true today, regression; boundary at `expiresAt`.

**Overlap and separation.** `O-12` requirement 4 ("middleware rejects non-access tokens") is not `C-10`: it prevents the *wrong token class* from authenticating. `C-10` prevents a *valid access token* from outliving its session. Implementing both changes the same function, so they must be **separate commits with separate approvals** even if they land in one release. Neither closes `DEC-9`.

### 14.5 Phase 1 blocker reconciliation — documented status vs actual evidence

| Item | Documented status (canonical § 8.2 / Appendix B.2) | Actual code evidence | Test evidence | Live verification | Remaining gap | Correct status |
| --- | --- | --- | --- | --- | --- | --- |
| **A-1-g** multi-role | **UNDECIDED / BLOCKING** (§ 4.2 line 457; § 8.2 rows 1.2/1.5/1.7; Appendix B.2) — while the roadmap banner says the same and `system_architecture.md` says IMPLEMENTED | `UserRoleAssignment` model + `@@unique([userId, roleId])` (`schema.prisma:229-249`); migration `20261102090000_a1g_multi_role_assignments`; `authenticate` resolves the full role set and `requirePermission` uses the union with the ADMIN/SUPERADMIN bypass (`auth.middleware.js:62-126`, `:138-167`); additive API `POST/DELETE /api/admin/users/:userId/roles*` (`admin.routes.js:42-51`); frontend `getUserRoles`/`hasTeacherCapability` (`lib/roles.js`); bootstrap CLI `scripts/assign-role.js` | `multi-role-db.test.js` 13 tests against real PostgreSQL (dual persistence, duplicate rejection, union, removal, rotation, escalation blocked, bootstrap idempotency) | **None found.** `.playwright-mcp/` holds only June-2026 artifacts; 0 matches for `/teacher` or "Teacher Area" | No E2E artifact; live verification of the combined account is not evidenced in this repository | **IMPLEMENTED**, accepted as Phase 1 implementation; **not deployment-approved** (see gates below) |
| **A-1-h** role seed/bootstrap | NEEDS WORK (§ 5.3) | `prisma/role-catalogue.js` (create-only catalogue), `prisma/seed-roles.js` (any environment, `--dry-run`, no users), hardened `scripts/assign-role.js`, runbook `a1h_role_seed_bootstrap.md`; `npm run seed:roles` script present | `a1h-role-seed.test.js` 13 tests (double-run idempotency, unchanged ids/grants/assignments, no credentials, refusal paths, dry-run) against real PostgreSQL | Not run against the owner's production account — **and must not be run without approval** | Production execution is an owner action; no evidence it happened | **IMPLEMENTED**, execution **NOT PERFORMED** |
| **A-1-i** `/teacher/security` + shell | NEEDS WORK / BLOCKED (§ 8.2 rows 1.6/1.8) *(2026-11-05: row 1.8's **authorisation** is now **AUTHORIZED** — its verification status is separate; see the Correct status cell in this row)* | `app/teacher/{layout,page,loading,error}.jsx`, `app/teacher/security/page.jsx`, `app/teacher/notifications/page.jsx`; `lib/roles.js:47-66` routes TEACHER to `/teacher` and `/teacher/security`; `proxy.js:79-84` teacher-only redirect | `frontend/__tests__/teacher-security.test.jsx` 16 tests (TEACHER access, SUPERADMIN+TEACHER without switching, denial + redirect, real state, failure states, nav, no false empty states) | **None found** — no Playwright artifact references the teacher shell | Live browser verification not evidenced; the claim that it passed live E2E is **unsupported by this repository** *(superseded 2026-11-05 — see the Correct status cell in this row)* | **IMPLEMENTED (code + tests)**; live verification **PARTIALLY EVIDENCED** *(2026-11-05)* — the Phase 1.8 controlled live run on `ofppt-issam` recorded **`PARTIALLY VERIFIED — NOT ACCEPTED`**: 10 of the 12 required scenarios verified live, the `ADMIN` scenario an **owner-approved exclusion**, and the unknown/empty-role scenario **not verifiable** without unauthorised token forging. **This is owner-supplied evidence, not independently reproduced here.** The owner **separately authorised** the **existing** item 1.8 routing branches, the **existing** `/teacher` shell and this live verification on **2026-11-05**; that authorisation is **not** technical acceptance, does **not** authorise the `TEACHER` role seed (item 1.7) or migration 1, and does **not** change Gate 6. **Phase 1.8 remains `PARTIALLY VERIFIED — NOT ACCEPTED`.** |
| **A-1-c / A-1-d / B-3** | A-1-c/d NEEDS WORK; B-3 closed | `role-catalogue.js:263-280` — TEACHER holds exactly the 12 academic permissions; `:253-255` maps `publish-results` → `assessments:write` and appeal decision → `appeals:write` | `a1c-academic-permissions.test.js` 13 tests (counts, union, no grading mapping for publish, seed idempotency) | Not applicable (data-only) | Executing `seed:roles` on the owner database is an owner action | **IMPLEMENTED**, execution **NOT PERFORMED** |
| **A-1-f** webhook/AC-31 | RESOLVED (2026-11-02) | `api_contracts.md` AC-31 corrected; no role gate added; handlers scope to `req.user.userId` | `a1f-webhook-ac31.test.js` 8 tests over real routers (403 on admin/superadmin for TEACHER, own routes 200, other account 403, 401s) | Not applicable | None | **CLOSED** |
| **A-1-a** SUPERADMIN academic access | UNDECIDED / NEEDS DESIGN | `requirePermission` still bypasses `ADMIN`/`SUPERADMIN` (`auth.middleware.js:144-157`) | No test asserts academic access policy (no academic routes exist) | — | Genuine owner decision: does the SUPERADMIN bypass reach academic data, or must a TEACHER capability be required? | **OPEN — owner decision** |
| **Migration 1** (academic schema) | BLOCKED / not authorised | **No academic migration exists** in `prisma/migrations` (11 dirs, none academic) | None | None | Authorisation **and** a production rehearsal on a disposable database | **NOT IMPLEMENTED, NOT AUTHORISED** |
| **Production migration rehearsal** | Not evidenced | `scripts/verify-migration-image.sh` verifies the migrate image against disposable Postgres — but for existing migrations, not migration 1 | — | — | Rehearsal of migration 1 specifically, once it exists | **GATE UNMET** |
| **Owner account role assignment** | Owner action | `scripts/assign-role.js` exists; **no evidence it was executed** | Bootstrap idempotency tested, not the production account | — | Explicit owner approval and execution | **NOT PERFORMED — requires approval** |
| **DEC-6 implementation (`O-11`)** | PENDING | Nothing implemented; runtime still 60 s / 2 h / 30 d | — | — | `O-11` authorisation (+ `C-10` decision for A/B) | **BLOCKED — owner approval** |
| **`C-10`** | Unresolved | No expiry check in `authenticate` | None | — | Its own approval (this section proposes it) | **OPEN — owner decision** |

**Corrected Phase 1 view.** The role *architecture*, seed, teacher shell and academic permission mapping are **implemented and unit/integration-tested**; the canonical § 8.2 rows 1.2, 1.5, 1.6, 1.7 and 1.8 are **stale** and should be re-baselined. What actually blocks Phase 1 now is a much shorter list:

1. **Migration 1 authorisation** and its production rehearsal (schema does not exist yet).
2. **Academic domain implementation** (Phase 1 itself) — not started, not authorised.
3. **A-1-a** — the SUPERADMIN academic-access/bypass question.
4. **Owner execution** of `seed:roles` + `role:assign` on the real deployment (with explicit approval).
5. **`DEC-6`/`C-10`** — session correctness, not an academic-model dependency, but a production-readiness gate for authenticated academic traffic.
6. **Live verification** of the teacher shell and multi-role account (no E2E evidence in the repo). *(Partially addressed 2026-11-05 — owner-supplied: the Phase 1.8 controlled live run on `ofppt-issam` recorded **`PARTIALLY VERIFIED — NOT ACCEPTED`**, with the `ADMIN` scenario an owner-approved exclusion and the unknown/empty-role scenario not verifiable without unauthorised token forging. **This gate remains UNMET.** What is narrower is the **scope of the verification run**, not this acceptance criterion — the requirement above is unchanged in full, and no part of it is waived or downgraded.)*

**Phase 1 remains NO-GO** — gates 1, 2, 3 and 4 are unmet, and 5–6 remain unverified (gate 6 only **partially** evidenced as of 2026-11-05; see item 6). This is a *narrower* NO-GO than the documented one, not a clearance.

### 14.6 Canonical documentation change plan (proposed, not applied)

| Document | Section | Current wording | Proposed change |
| --- | --- | --- | --- |
| `software_requirements.md` | NFR-23 (line 209) | "…default deployment value 8 h…" | Replace 8 h with **12 h**, name `T2` as the normal absolute session lifetime, keep Remember Me's 30 d ceiling separate (`O-10`) |
| `system_architecture.md` | § 5.3 / risk table | "8 h" references; pending-status wording | Align with `O-10`; add the `INV-S1` invariant |
| `implementation_roadmap.md` | banner (line 9) and item 1.9 | Banner says `A-1-g` "UNDECIDED / BLOCKING"; item 1.9 says `T3`–`T5` pending | Re-baseline the banner to IMPLEMENTED; item 1.9 points to `O-11` only; `T3`–`T5` deferred |
| `phase_0_2_3_owner_decisions.md` | § 4.2, § 4.9, § 8.2 (1.2/1.5/1.6/1.7/1.8), § 8.7, Appendix B.2 | A-1-g "UNDECIDED / BLOCKING"; shells "BLOCKED" | Status correction only (a new revision), with the evidence in this section cited |
| `phase_0_2_3_owner_decisions.md` | § 8.2 rows 1.6/1.8, § 8.7 | "A-1-i page absent" | The page exists; replace with "live verification not evidenced" |
| `phase_0_2_3_owner_decisions.md` | § 8.2 row 1.1 | Migration 1 blocked | Unchanged (still blocked) but restate the rehearsal requirement |
| `api_contracts.md` | auth section | No `sessionExpiresAt`, no CSRF retry semantics | Add after `O-11`: the additive session-deadline field, the `401` codes for `C-10`, and the one-retry CSRF rule |
| `business_rules.md` / `database_schema.md` | — | — | Only if `T3`–`T5` move in; not part of this change set |

Order: `O-10` first (independent), then the A-1 status correction, then the `O-11`-dependent additions, then `C-10` codes.

### 14.7 Verification of this review

- `C-10` was **approved and implemented on 2026-11-02** (canonical § 15): the middleware now requires a live, unexpired, session-bound access token and returns the five approved codes. It remains **unrelated to `O-12`**, which is still a design only.
- `O-11` remains **PENDING**; § 14.3 is a plan, and § 14.3 Stage E states the `C-10` dependency and forbids silent implementation.
- `O-12` remains an approved **design only**; § 14.4 is a plan with separate tests from `C-10`.
- `T3`–`T5` remain **deferred academic-domain parameters**.
- Phase 1 remains **NO-GO**, with the blocker list re-baselined on evidence (implemented ≠ deployed ≠ rehearsed ≠ authorised).
- No runtime, test, configuration, schema, migration, database, role or seed change; only this pack and `task.md` were edited.

---

## Appendix A — Files inspected

**Backend:** `src/core/config/index.js`; `src/core/utils/auth.js`; `src/core/utils/token.service.js`; `src/core/utils/token-cleanup.js`; `src/core/middlewares/auth.middleware.js`; `src/core/middlewares/csrf.middleware.js`; `src/core/middlewares/rate-limit.middleware.js`; `src/index.js`; `src/modules/auth/services/auth.service.js`; `src/modules/auth/services/oauth.service.js`; `src/modules/auth/controllers/auth.controller.js`; `src/modules/auth/controllers/device.controller.js`; `src/modules/auth/controllers/user.controller.js`; `src/modules/auth/routes/auth.routes.js`; `src/modules/auth/routes/test.routes.js`; `src/modules/auth/schemas/auth.schemas.js`; `prisma/schema.prisma`; `.env.example`; `src/__tests__/auth*.test.js` (grep only).

**Frontend:** `lib/session.js`; `lib/config.js`; `data-access/auth/dal.js`; `actions/auth.js`; `proxy.js`; `app/api/auth/csrf/route.js`; `app/api/auth/session-check/route.js`; `components/auth/UserLoginClient.jsx`.

**Documents:** `phase_0_2_3_owner_decisions.md`; `phase_0_2_decision_closure.md` (§ A-2, A6.2.3); `software_requirements.md` (NFR-22/NFR-23); `system_architecture.md` (§ 5.3, § 9); `api_contracts.md`; `database_schema.md`; `database_relationships.md`; `business_rules.md`; `implementation_roadmap.md`; `academic_permission_policy_mvp_proposal.md`; `task.md`.

## Appendix B — What this pack did not do

**Original preparation (2026-11-02).** No file outside this pack and the two reference lines in `task.md` / `phase_0_2_3_owner_decisions.md` § 3.8 was modified. No application code, Prisma schema, migration, environment file, runtime configuration, cookie, token lifetime, role, permission or database record was changed.

**Approval update (2026-11-02).** This pack was updated to record `O-1`, `O-2` and `O-3` as approved values and, separately, `O-4`, `O-5` and `O-6` as approved design decisions (with `INV-S1`), and to reconcile the affected status statements. The update is documentation-only: no code, cookie, token lifetime, schema, migration, environment variable or database record was changed. `DEC-6` is **not** closed. Phase 1 is **not** declared GO. `O-11` remains the gate for any implementation, and `C-10` was recorded as an unresolved implementation requirement without being fixed.
