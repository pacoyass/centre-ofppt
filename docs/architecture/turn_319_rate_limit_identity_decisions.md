# Turn 319 — Rate-Limit Identity: Findings and Owner Decisions

**Status: blocked on three owner decisions. No limiter policy was changed.**

Turn 318 partitioned the two password-reset limiters by resource (account, reset
token). This document answers the four abuse paths raised for Turn 319. It could
not be implemented as specified, because the abuse paths share a single root cause
that cannot be resolved from repository evidence: **the browser's identity never
reaches the API process**, and the repository deliberately does not record the
deployment topology that would be needed to transport it.

Everything below is labelled:

* **VERIFIED** — read directly in source/config in this checkout.
* **OBSERVED** — measured by executing code in this checkout (tests, Redis).
* **INFERRED** — follows logically from verified facts, but not executed.
* **UNVERIFIED** — deployment fact not present in this repository.

---

## 1. Request path and topology

| Question | Finding | Label |
| --- | --- | --- |
| Where does the API obtain the client IP? | Nowhere. `app.set('trust proxy', config.trustProxy)` (`backend/src/index.js:50`); `req.ip` is resolved by Express from the socket peer plus trusted hops. | VERIFIED |
| Does Next.js forward any client identity? | No. Server Actions call `config.API_BASE_URL` with `fetch` and send only `Accept`, `Authorization`, `Content-Type`, `User-Agent` (`frontend/actions/auth.js`, `frontend/data-access/api-client.js:287-297`). No forwarding/IP header exists anywhere under `frontend/`. | VERIFIED |
| Are the reset endpoints called by the browser or by Next? | By Next. `ForgotPasswordClient.jsx` / `ResetPasswordClient.jsx` use `useActionState` with the Server Actions in `frontend/actions/auth.js:917-975`. | VERIFIED |
| Is any API traffic browser-originated? | No browser→Express path was found: DAL modules, route handlers, and `frontend/proxy.js` all fetch server-side. | VERIFIED |
| Does the ingress overwrite or append forwarding headers? | Not recorded. `docker-compose.yml` contains only Postgres, Redis and a migration job — no ingress, no app services. `README.md:50,56` states the repository supplies no production domain and selects no hosting provider. | UNVERIFIED |
| Is Express externally reachable? | Not recorded. No `backend` service in `docker-compose.yml`; `backend/Dockerfile` exists but the deployment is operator-defined. | UNVERIFIED |
| Do Next.js and Express share a trusted internal mechanism? | No. No service secret, no internal header, no mTLS config. The only `x-api-key` path is user-facing API-key auth (`authenticateApiKey`). | VERIFIED |
| Are Redis stores shared across instances? | Yes by construction: `createStore(prefix)` builds a `RedisStore` with prefix `rl:<prefix>:` over the shared client; `redis.required` defaults to `NODE_ENV === 'production'` (`backend/src/core/config/index.js:108`). Confirmed empirically in §5. | VERIFIED + OBSERVED |
| Does the global limiter run before the reset limiters? | Yes: `app.use('/api', globalApiLimiter)` (`index.js:144`) precedes route mounting. | VERIFIED |
| Reusable existing policies? | Yes — see §4. `authActionLimiter` and `apiLimiter` are defined but **never mounted** (`distributed-limiter.middleware.js:70`, `rate-limit.middleware.js:432`). | VERIFIED |

### 1.1 Consequence

All API requests arrive from one address, so **every address-keyed limiter is a
platform-wide bucket**. Measured: 2000 requests / 15 minutes for the entire
platform, shared across instances, plus 10 logins / 15 min, 5 e-mail
verifications / hour and 3 MFA-recovery e-mails / hour for the whole platform.
`TRUST_PROXY` cannot change this — the header is never sent, so every hop-count
setting still yields the Next.js server's address. Recorded as an open defect in
`threat_model.md` §1.3.

---

## 2. Design

Three architectures can address the four abuse paths. They differ in what they
require from the operator, so this is an owner decision, not an implementation
detail.

### Option A — Authenticated client identity from Next.js

Next.js reads the client address from its ingress headers, signs it, and Express
verifies the signature with a shared secret; limiters then key on the verified
address.

* Mechanics: `X-Client-Identity: <ip>` + `X-Client-Identity-Signature:
  HMAC-SHA-256(INTERNAL_IDENTITY_SECRET, ip + timestamp + nonce)`; Express rejects
  a missing/stale/forged signature, keeps `trust proxy = false`, and never reads
  `X-Forwarded-For` itself.
* Resolves: all four paths, uniformly, including the platform-wide buckets.
* Requires: (a) the ingress appends (does not pass through) the peer address —
  **UNVERIFIED**; (b) the exact hop count — **UNVERIFIED**; (c) Express reachable
  only from Next.js — **UNVERIFIED**; (d) a new provisioned secret on both sides.
* Risk: a wrong hop count makes the identity attacker-chosen, which is worse than
  no identity — and it silently degrades audit logs, not just limiters.

### Option B — No client address at all (resource identity only)

Every limiter keys on something the caller must already hold: session token for
authenticated traffic, account for login/forgot-password, reset/verification token
for token endpoints, invitation for invites. Turn 318 already did this for invites
and password reset.

* Resolves: platform-wide collapse, token-bucket cardinality (each client can mint
  at most one bucket per token it holds), and removes the need for any topology
  fact or secret.
* Does not resolve: targeted denial by naming a *victim's* account — with no
  caller identity there is nothing to attribute the request to.
* Cost: per-account ceilings concentrate collateral damage on one account, and
  authenticated traffic must be keyed on the session (available as
  `req.cookies.accessToken` after `cookieParser()`, before the global limiter).
* Not a drop-in: it changes the identity of every limiter, including login and
  MFA recovery, which is an architectural change beyond this task's scope.

### Option C — Hybrid (recommended)

* Password reset, invitation completion: keep the resource partition (done).
* Global and per-endpoint abuse ceilings: Option A, so a real client budget exists.
* Authenticated traffic: add session-hash keying *before* introducing addresses,
  because the session is already available and needs no deployment fact.

This gives complete coverage and keeps the address path only where a client budget
is genuinely required — at the price of the Option A prerequisites.

---

## 3. Abuse paths under each option

| Abuse path | A | B | C |
| --- | --- | --- | --- |
| 1. Targeted forgot-password denial by naming a victim | Per-client budget + per-account ceiling | Residual: victim receives 3 valid links they did not request, and is rate-limited for the hour | Per-client budget + per-account ceiling |
| 2. Unbounded reset-token buckets | Per-client budget bounds minting | Each caller can mint only buckets for tokens it sends; bounded per session/account | Per-client budget + token partition |
| 3. Platform-wide throttling from shared address | Fixed (real per-client identity) | Fixed (no address keying left) | Fixed |
| 4. Redis / multi-instance behaviour | Already shared; verified in §5 | Same | Same |

Path 1 under Option B is a partial fix and must be reported as such, not as a
closed path: the attacker still spends the victim's quota, but the victim *does*
receive the three reset e-mails, each with a working single-use link, so the
practical harm is mail-bombing and confusion rather than being unable to reset.

---

## 4. Threshold proposals (require approval — no value has been applied)

Every value below reuses an existing documented policy rather than inventing one.

| # | Layer | Identity | Limit | Precedent | Impact on legitimate users | Multi-instance |
| --- | --- | --- | --- | --- | --- | --- |
| A1 | `/auth/forgot-password` client budget | verified client IP | 10 / hour | `authActionLimiter` 10 / hour (defined, unmounted) | A user may request resets for up to 10 addresses/hour; normal use is 1 | Redis-shared |
| A2 | `/auth/forgot-password` account ceiling | account HMAC (existing) | 3 / hour, unchanged | Turn 318 | Unchanged | Redis-shared |
| B1 | `/auth/reset-password` client budget | verified client IP | 10 / hour | same 10 / hour precedent | 3 attempts/token already; 10/hour allows several tokens | Redis-shared |
| B2 | `/auth/reset-password` token ceiling | token HMAC (existing) | 3 / hour, unchanged | Turn 318 | Unchanged | Redis-shared |
| B3 | token bucket creation | token format gate | only 64-hex tokens get a bucket | `generateRandomToken(32)` shape | No effect on real tokens | n/a |
| C1 | `/api` global backstop | session hash, else verified client IP | 2000 / 15 min, **identity changes, threshold unchanged** | existing `globalApiLimiter` | Capacity becomes per caller instead of per platform | Redis-shared |
| C2 | login | account + verified client IP | 10 / 15 min, unchanged | existing `authLimiter` | Per-account lockout risk must be accepted or mitigated | Redis-shared |

C1/C2 change *who shares* an existing threshold rather than the threshold itself;
that is why they need approval even though no new number is introduced.

---

## 5. Verification performed this turn

Environment: Docker engine reachable (it was not in Turn 318), Redis 7 on
`127.0.0.1:6399`, Node 26.13.1. Suite added:
`backend/src/__tests__/password-reset-redis-multi-instance.test.js` — it starts
**two real API processes** (each importing the production
`rate-limit.middleware.js` and listening on its own port) against one Redis.

| Assertion | Result |
| --- | --- |
| Two processes derive byte-identical keys for the same account | OBSERVED — pass |
| 3 requests on instance A → 4th on instance B returns 429 | OBSERVED — pass |
| Same for a reset token | OBSERVED — pass |
| Endpoints stay independent across processes | OBSERVED — pass |
| Distinct accounts stay independent across processes | OBSERVED — pass |
| Instance key equals a locally computed HMAC | OBSERVED — pass |
| Redis key space contains no raw e-mail (`rl:*@*` = 0 keys) and no test identifier | OBSERVED |
| TTL of a bucket ≈ 1 h (`ttl` = 3586 s) | OBSERVED |
| Redis dies at runtime, `REDIS_REQUIRED=true` | OBSERVED — request returns **500 after ~3.6 s** (`maxRetriesPerRequest: 3`), i.e. **fail-closed**, limiter not bypassed |
| Redis returns | OBSERVED — next request 200 in 13 ms, no process restart |

Redis failure behaviour is therefore safe in the security direction (fail-closed,
no silent memory fallback when `REDIS_REQUIRED=true`) but has an availability
cost: every request through a Redis-backed limiter stalls ~3.6 s and then fails.

Also fixed (test harness only, disclosed): `redis-recovery-app.test.js` mocked
`config` without `config.import`, so importing `src/index.js` threw
`reading 'tempDir' of undefined`. With that key added, the suite's two real Redis
lifecycle tests now run and pass (previously skipped).

---

## 6. Decisions required

**D1 — Is Express reachable only from Next.js, and does the ingress append the
client address?** Needed for Option A/C. If the answer is "unknown", Option A is
unsafe and only B remains. This is a deployment fact, not a preference.

**D2 — Which option?** A (needs D1 + a new provisioning secret), B (no new
infrastructure, leaves path 1 partially open), or C (recommended; needs D1).

**D3 — Are the §4 thresholds approved?** Specifically A1/B1 = 10/hour per client
and C1/C2 keeping today's values with a changed identity. Without this, no new
limiter can be added, because any value would be invented policy.

Until D1–D3 are answered, the platform-wide buckets in `threat_model.md` §1.3
remain, and the four abuse paths stay as described in §3.

## 7. Out of scope / not done

No schema, migration, seed or stored-record change. No change to token
consumption, password update or session behaviour. No limiter identity or
threshold changed. No deploy, publish, e-mail or external action.