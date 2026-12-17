# API Contracts — OFPPT Class & Online Assessment Platform

**Document status:** Phase 0 design deliverable, reconciled by Phase 0.2.4. **No endpoint below exists yet** — these are proposed contracts for Phases 2–7.

> **Revision 0.2.3.18 (2026-12-12) — three assessment behaviours documented; the rest of § 5 is still proposed.** This entry supersedes the document-status banner **for three behaviours only** — `POST`'s required `kind`, the one-time `kind` assignment on `PATCH`, and the new `DELETE`. **It does not claim § 5 as a whole is implemented:** `PUT /api/assessments/:assessmentId/draft` and `POST /api/assessments/:assessmentId/draft` remain proposals with no route behind them, and are marked as such below. Everything else in § 5 keeps its Phase 0 status.
>
> 1. **`POST /api/assessments` requires `kind`.** `THEORETICAL` or `PRACTICAL` — a second axis, separate from the pre-existing `type` (`EXERCISE` | `EXAM`). This is a **breaking change** for any caller still posting the older body; the request schema is a `strictObject`, so the field is required and unknown fields are refused.
> 2. **`PATCH /api/assessments/:assessmentId` accepts `kind` once.** Every row written before the column existed carries `NULL`, and the teacher answers for those rows exactly once — **while the assessment is still a `DRAFT`**. A published or archived legacy row cannot be answered through this endpoint and stays `NULL`. The endpoint had **no section in this document at all** before this revision.
> 3. **`DELETE /api/assessments/:assessmentId` is new.** It removes an assessment only when no student has attempted any of its versions, answers `409 ASSESSMENT_HAS_HISTORY` otherwise, and deliberately leaves content-addressed Packet Tracer artifact files in place.
>
> Codes added: `ASSESSMENT_KIND_IMMUTABLE` and `ASSESSMENT_HAS_HISTORY` in § 1.4.5, and `ASSESSMENT_KIND_MISMATCH` in § 1.4.1 — the last one there because it is asserted end-to-end with its status and body code, which is that table's criterion. **The database column stays nullable** — that is for legacy rows; only the API requires the field on creation. Evidence: the route table, the Zod schemas, the controller, the service, the serializer and `src/modules/academics` (764 tests); **no database was contacted**.

> **Revision 0.2.3.17 (2026-11-07) — Phase 3.5 service behaviours, and the `resolution` refusal message is now specified.** The last unspecified string is decided: an illegal or `PENDING` resolution is refused with **`400 VALIDATION_FAILED`** carrying a single `resolution` entry whose message is `This resolution is not allowed for this row.`. Also fixed for clients: staging never pre-fills a conflict row, so an email-conflict row is stored and served with `resolution: "PENDING"` while `SKIP` remains its only legal value; `rowNumber` is the source file's line number (a CSV header is line 1, so the first data row is 2); `invalidRows` counts the rows whose stored `validationErrors` is non-empty after validation and is recomputed on every correction, with `validRows = totalRows − invalidRows`; a PDF batch stages every row unmapped (fields `null`, `raw` holding the extracted cells) and therefore reports `validRows: 0` until the teacher corrects it; `UPDATE_EXISTING` records outcome `"UPDATED"`, which is neither `createdCount` nor `enrolledCount`; `failedCount` is derived from rows whose outcome is `"FAILED"`; and the batch summary carries `detectedColumns`, `previewTruncated` and the staging file name. Decisions: `phase_0_2_3_owner_decisions.md` § 25. No enum, code, counter or response field is added.

> **Revision 0.2.3.16 (2026-11-07) — an email-conflict row carries no duplicate classification.** Such a row reports `duplicateKind: null` (not `"ALREADY_ENROLLED"`, not `"IN_FILE"`): no student-profile lookup and no in-file duplicate classification are performed for it, so no secondary in-file information is emitted either. Email ownership stays the decisive conflict and `SKIP` stays its only legal resolution, with no role or status disclosed, and the non-email student-number classification rules are unchanged (§ 4.1, `BR-3.16`). Only the exact `resolution` field-message string remains unspecified. Decision: `phase_0_2_3_owner_decisions.md` § 24. No response shape, code or counter changes.
>
> **Revision 0.2.3.15 (2026-11-07) — `duplicateKind` precedence and the `DEC-10` name comparison.** On the non-email number path, a matched profile already `ACTIVE` in the target class is reported as `duplicateKind: "ALREADY_ENROLLED"` (default `resolution: "SKIP"`); a matched profile that is not already active there is reported as `"EXISTING_STUDENT"` (default `"ENROLL_EXISTING"`), so both values and both defaults are reachable (§ 4.1, `BR-3.16`/`BR-3.17`). The name comparison that gates that default is trim + internal-whitespace collapse + lowercase on `firstName` and `lastName`, both of which must agree. Decision: `phase_0_2_3_owner_decisions.md` § 23. No response shape, code or counter changes.
>
> **Revision 0.2.3.14 (2026-11-06) — rejecting an illegal resolution; conflict precedence.** A request that submits a resolution other than `SKIP` for an email-conflict row is refused with the platform's existing **`400 VALIDATION_FAILED`** envelope carrying a `resolution` field entry — no new public code, and `STUDENT_EMAIL_TAKEN` is not reused for it (§ 4.1, § 4 `PATCH`/`bulk-resolution`). The conflict is the decisive classification when the row is also `ALREADY_ENROLLED`, and takes precedence over `IN_FILE` for the row's primary error and legal resolution. Decision: `phase_0_2_3_owner_decisions.md` § 22.
>
> **Revision 0.2.3.13 (2026-11-06) — email-conflict rows accept `SKIP` only.** For a row whose email is owned by any existing `User`, the only accepted resolution is `SKIP`; `CREATE`, `ENROLL_EXISTING` and `UPDATE_EXISTING` are refused even when the owner holds a legitimate `StudentProfile`, and the accepted set is identical for every role and status so it discloses nothing (§ 4.1, § 4 `PATCH`). An email conflict is not an existing-student match: `ENROLL_EXISTING` remains available only through the non-email identifier path. Decision: `phase_0_2_3_owner_decisions.md` § 21.
>
> **Revision 0.2.3.12 (2026-11-06) — import row email conflict.** `STUDENT_EMAIL_TAKEN` is the sole public code for a row whose email is owned by any existing `User`, used identically by the pre-check and by the uniqueness-race translation (§ 1.2, new § 4.1). `PRIVILEGED_EMAIL_CONFLICT` and the `privilegedConflicts` array in the confirmation response are **withdrawn** — never emitted — because they disclose that the owner is staff; the affected rows are still refused and still counted in `skippedCount`. Owner decision: `phase_0_2_3_owner_decisions.md` § 20. No other endpoint is affected.
>
> **Revision 0.2.3.5 (2026-11-02) — `DEC-6` `O-4`/`O-5`/`O-6` approved as design decisions.** The refresh cookie is persistent by default with one absolute deadline (`INV-S1`), Next.js is the sole browser-cookie writer, and CSRF stays session-scoped with a per-mutation handshake. Implementation is **not** authorised (`O-11`) and the runtime is unchanged. Where the banner or body text below lists `O-4`/`O-5`/`O-6` as pending, it is superseded **only as to those three**.
>
> **Revision 0.2.3.4 (2026-11-02) — `DEC-6` `O-1` (`T1`) is approved as a value only.** `T1` = 600 s (10 min) is now a decided value, not a pending one; the effective runtime value remains **60 s** and implementation is still unauthorised (`O-11`). Where the banner below still lists `T1` among the pending `DEC-6` items, it is superseded **only as to `T1`**; `T3`–`T5`, `DEC-6-R`/`O-4`, `O-5`, `O-6`, `O-10`, `O-11` and `O-12` remain as stated, and `C-10` remains an unfixed defect.
>
> **Phase 0.2.4 reconciliation.** This document was reconciled with `phase_0_2_3_owner_decisions.md` revision 0.2.3.1, then revision 0.2.3.2 (`DEC-4` closure, 2026-11-02), then revision 0.2.3.3 (`DEC-6` `O-2`/`O-3` approval, 2026-11-02). Approved decisions `DEC-1`, `DEC-2`, `DEC-3`, `DEC-4`, `DEC-7`, `DEC-8`, `DEC-9` and `DEC-10` constrain the text. `DEC-4` (**CLOSED 2026-11-02**: backend-generated internal `STU-XXXXXXXX` student number, globally unique, never client-supplied; `Enrollment` is the only membership); `DEC-6` (**`T2` = 12 h absolute/non-sliding and Remember Me = 30 d absolute/non-sliding APPROVED as values 2026-11-02**; `T1`/`T3`–`T5`, refresh-cookie persistence (`DEC-6-R`/`O-4`), `O-5`/`O-6`, NFR-23 (`O-10`) and implementation (`O-11`) remain pending; still PARTIAL/OPEN); `A-1-a` (UNDECIDED / NEEDS DESIGN), `A-1-c` (**IMPLEMENTED 2026-11-02 after owner approval**: the 12-permission academic set is seeded for `TEACHER`), `A-1-d` (**IMPLEMENTED 2026-11-02 after owner approval**: `publish-results` → `assessments:write`), `A-1-f` (**RESOLVED 2026-11-02**: AC-31 corrected to the verified route map; no webhook role gate) and `A-1-g` (**UNDECIDED / BLOCKING**: no technical representation selected) are marked with their current status. No unresolved item is silently decided. Phase 1 remains **NO-GO**.

---

## 1. Conventions inherited from the existing API

| Aspect | Convention (verified in the repository) |
| --- | --- |
| Base path | `/api/<resource>` (e.g. existing `/api/users`, `/api/notifications`) |
| Success envelope | `{ "status": "success", "data": { … }, "message"?: "…" }` |
| Error envelope | `{ "status": "error", "code": "ERROR_CODE", "message": "…", "requestId": "<uuid>" }` (single `errorHandler`; the same value is mirrored in the `X-Request-ID` response header). `code` is always present — a stable default is derived from the HTTP status when the error defines none. `errors: [{ field, message }]` is added only when the error carries field detail. `requestId` was added by Stage 3 (2026-11-06, see § 1.5); Stages 1 and 2 shipped without it. No timestamp |
| Validation errors | `400` with `code: "VALIDATION_FAILED"`, the safe general message `"Invalid request data"`, and `errors: [{ field, message }]` where `field` is the dotted path inside the parsed request (`body.status`, `params.classId`, `query.limit`). Body, params and query are covered by the same shape; no schema internals, raw issue objects or stack traces are returned (Stage 2 — see § 1.4) |
| Auth | `Authorization: Bearer <paseto-access-token>` **or** the `accessToken` httpOnly cookie (both handled by `authenticate`) |
| CSRF | Every `POST`/`PATCH`/`PUT`/`DELETE` requires `X-CSRF-Token` **plus** the `ps-csrf-token`/`ps-anon-id` cookies (existing `csrf-csrf` double-submit). Internal cookie forwarding is done by the Next server actions via `lib/actions.js#getCsrfConfig`. |
| Roles | `authorize('TEACHER' | 'USER' | 'ADMIN' | 'SUPERADMIN', …)`; teacher = **`TEACHER`**, student = `USER` (D-2′ / O-1, superseded in Phase 0.1). Academic routers accept **only** `TEACHER`; platform admin routers accept only `ADMIN`/`SUPERADMIN`. The approved policy (2026-11-02) gates mark overrides on `grading:write`, `publish-results` on `assessments:write` (`A-1-d`) and appeal decisions on `appeals:write` (B-3). `TEACHER` holds those 12 academic permissions and no platform permission; the one account holding both `SUPERADMIN` and `TEACHER` is implemented (`A-1-g`), so `requirePermission` is bypassed for it and every academic route must enforce ownership. No academic route exists yet. |
| Pagination | `?page=1&limit=20` (existing notification convention), response `data: { items, total, page, limit, totalPages }` |
| Sorting | `?sort=<field>&order=asc|desc` with an explicit allowlist per endpoint |
| Datetimes | ISO-8601 UTC strings (`2026-11-20T09:30:00.000Z`) |
| Scores | Decimal serialized as a **string** (`"12.50"`) to prevent float drift |
| Ids | UUID strings |
| Rate limits | Created with the existing `createRateLimiter` factory; per-endpoint limits named below |
| Audit | Mutations write `AuditLog`; no API surface exposes that write |

### 1.1 Authorization matrix

| Endpoint group | Teacher (`TEACHER`) | Student (`USER`) | Platform admin (`ADMIN`/`SUPERADMIN`) |
| --- | --- | --- | --- |
| `/api/classes*` | own classes: read/write | — | 403 |
| `/api/students*` | own students: read/write | — | 403 |
| `/api/enrollments*` | own classes: write | — | 403 |
| `/api/imports*` | own classes: write | — | 403 |
| `/api/assessments*` | own assessments: read/write | — | 403 |
| `/api/attempts*` | own assessments: read (review), override grade (`grading:write`) | own attempts: read/write | 403 |
| `/api/results*` | own assessments: read, publish (`assessments:write` — approved `A-1-d`, 2026-11-02) | own published results: read | 403 |
| `/api/appeals*` | own assessments: read/decide (`appeals:read` / `appeals:write` — approved B-3, 2026-11-02; the decision is not a mark edit and is not gated on `grading:write`) | own appeals: read/write | 403 |
| `/api/dashboard/teacher` | own data: read | — | 403 |
| `/api/users*`, `/api/admin*`, `/api/superadmin*` | 403 | 403 | unchanged existing behaviour |
| `/api/webhooks*` | own webhooks: read/write (`authenticate` only, scoped by the session user id, `403` for another account's webhook) — `A-1-f` resolved 2026-11-02: no role gate, not a platform surface | same | same |

Every teacher route applies an ownership guard (`D-4`); every student route applies an ownership guard on the attempt/result/appeal. Wrong-owner access returns **404** for student-owned resources (no existence leak) and **403** for clearly authorized-but-forbidden operations.

The `publish-results` permission is **`assessments:write`** (`A-1-d`, owner-approved 2026-11-02): publishing changes visibility, not a score, so it is an assessment lifecycle action rather than a mark edit. The competing `grading:write` grouping in `phase_0_1_review.md` line 114 is superseded. No route is implemented yet.

The appeal-decision permission is **`appeals:write`** (B-3, owner-approved 2026-11-02). Deciding an appeal is an appeal workflow action; the score adjustment it may carry (BR-8.12) is a consequence of the decision and is deliberately **not** gated on `grading:write`, which remains the permission for entering or overriding marks. No route is implemented yet.

### 1.2 Shared error codes (domain additions)

> Codes in this table are **proposed** unless § 1.4 says otherwise. § 1.4 is the authoritative catalogue of what is actually implemented — HTTP status, `errors` behaviour and display safety — and § 1.4.4 lists the ones that remain unimplemented.

| Code | HTTP | When |
| --- | --- | --- |
| `VALIDATION_FAILED` | 400 | Zod rejection; includes field errors |
| `CLASS_ARCHIVED` | 409 | Mutation on an archived class |
| `ASSESSMENT_NOT_AVAILABLE` | 403 | Availability rules fail (§ 4.4 of `business_rules.md`) |
| `NOT_ENROLLED` | 403 | Student not actively enrolled in an assigned class |
| `ALREADY_SUBMITTED` | 409 | Attempt already `SUBMITTED`/`GRADED`; body carries `attemptId`/`resultId` when allowed |
| `ATTEMPT_EXPIRED` | 409 | Write after `expiresAt + grace`; body `{ finalized: true }` |
| `QUESTION_NOT_IN_VERSION` | 400 | Answer batch references a foreign question |
| `ASSESSMENT_NOT_EDITABLE` | 409 | Mutation on a published version |
| `PUBLISH_VALIDATION_FAILED` | 400 | Publish preconditions (§ 4.2) |
| `DUPLICATE_ENROLLMENT` | 409 | Enrollment already exists |
| `STUDENT_NUMBER_ALLOCATION_FAILED` | 503 | Five generated candidates all collided on `studentNumberNormalized`; the transaction rolled back and no profile exists (`DEC-4`, BR-2.11) |
| `IMPORT_BATCH_EXPIRED` | 409 | Staging batch past TTL |
| `IMPORT_BATCH_CONFIRMED` | 409 | Second confirm on a non-`PARSED` batch (returns stored counts in `data`) |
| `APPEAL_WINDOW_CLOSED` | 403 | Outside the appeal window |
| `APPEAL_ALREADY_OPEN` | 409 | Duplicate open appeal for the same scope |
| `APPEAL_NOT_DECIDABLE` | 409 | Illegal status transition |
| `APPEAL_NOT_WITHDRAWABLE` | 409 | Withdrawal attempted on an appeal that is no longer `SUBMITTED`. Added 2026-12-03 (owner decision); it did not exist before. |
| `PRIVILEGED_EMAIL_CONFLICT` | 409 (preview row flag, never an HTTP body rejection at confirm time) | Import row whose email belongs to an `ADMIN`/`SUPERADMIN`/`TEACHER` account; only `SKIP` is legal (BR-3.18). **Superseded 2026-11-06 (§ 4.1, owner decision § 20.2 of `phase_0_2_3_owner_decisions.md`): never emitted.** Naming this marker would disclose that the owner is staff, so an import row whose email is owned by **any** existing `User` — privileged, inactive or soft-deleted alike — carries `STUDENT_EMAIL_TAKEN` with the generic message instead. The hard stop (no `CREATE`, only `SKIP`) still applies. |
| `DUPLICATE_IN_FILE` | preview flag | Same email/student number twice in one batch (BR-3.16) |
| `PDF_NOT_RELIABLY_PARSEABLE` | 422 | No text layer, or extraction below the confidence threshold (BR-3.3 / R-12) |
| `ATTEMPT_FINALIZED` | 409 | Autosave after submission/expiry; payload includes server time and `finalized: true` |
| `RATE_LIMITED` | 429 | Limiter hit |

### 1.3 Error-handling guarantees (Stage 1 — recorded 2026-11-06)

Applies to the single `errorHandler` / `notFoundHandler` in `backend/src/core/middlewares/error.middleware.js`. Evidence is repository + Vitest only; no database was contacted for this stage.

> **Addendum 2026-11-06 (Stage 2).** Every response quoted in this section now also carries a stable `code`. The shapes below show the Stage 1 fields only and are kept as the record of that stage; § 1.4 states the current contract.

| Behaviour | Status |
| --- | --- |
| An error is described to the client only when it is an `AppError` instance. A bare `statusCode` on any other error no longer authorises its message. | Implemented and tested |
| Unexpected errors answer `500` with `{ "status": "error", "message": "Internal Server Error" }` under `NODE_ENV=production`; outside production the original message is still returned for local diagnostics. No stack trace, SQL/Prisma detail, filesystem path, token or secret is placed in a response body. | Implemented and tested |
| Explicit application errors keep their status, message and optional `code`; `code` was omitted when unset, so every pre-existing response kept its exact shape. *(Superseded 2026-11-06 (Stage 2): `code` is now always present — see § 1.4.)* | Implemented and tested |
| The nine typed body-parser/raw-body failures are mapped explicitly: `entity.parse.failed`, `request.aborted`, `request.size.invalid`, `querystring.parse.rangeError` → `400`; `entity.verify.failed` → `403`; `entity.too.large`, `parameters.too.many` → `413`; `charset.unsupported`, `encoding.unsupported` → `415`. Raw parser messages are never forwarded, so a client-supplied charset or encoding is never echoed back. An untyped zlib decompression failure carries no recognised identifier and answers a generic `500`. | Implemented and tested |
| `csrf-csrf` rejections (`EBADCSRFTOKEN`) map explicitly to the pre-existing `403` `"invalid csrf token"` with `code: "EBADCSRFTOKEN"`. | Implemented and tested |
| Unknown `/api/*` paths answer `404` `{ "status": "error", "message": "Route not found" }`; unknown non-API paths keep Express's default HTML fallback. | Implemented and tested |
| Unexpected `5xx` errors log at `error` with `{ method, path, status, code, userId }`; expected `4xx` outcomes log at `warn`. The query string is stripped. Request-payload properties attached to an error (`body`, `rawBody`, `headers`, `cookies`, `query`, `params`, `request`, `response`, `config`) are removed before the error reaches the logger — body-parser attaches the raw request body to a parse failure — while the message and stack are preserved. Bodies, cookies and credentials are therefore never logged. | Implemented and tested |
| Winston preserves the error message and stack, and redacts sensitive keys, on the configured logger. | Implemented and tested |
| The dev-only test routes (`ENABLE_TEST_ROUTES`) forward failures via `next(error)` instead of returning `error.message`. | Implemented and tested |
| The `notFoundHandler` mount and the CSRF mapping are covered by unit-level and source-wiring assertions, not by booting the full server stack. | Implemented but not independently verified end-to-end |
| `code` support on `BadRequestError`/`NotFoundError`, a canonical `VALIDATION_FAILED` payload, unification of the `status: "fail"` / `{ error }` / `{ message }` producers (rate limiters, the CSRF-origin guard, the superadmin controller), request/correlation IDs, a central Prisma error adapter, and staging message masking. | Deferred to later stages — not implemented *(Superseded 2026-11-06 (Stage 2): `code` support on `BadRequestError`/`NotFoundError`, the canonical `VALIDATION_FAILED` payload and the unification of the `status: "fail"` / `{ error }` / `{ message }` producers are now implemented — see § 1.4. Request/correlation IDs, the central Prisma error adapter and staging message masking remain deferred.)* |

### 1.4 Standard error contract — Stage 2 (recorded 2026-11-06)

Every handled API error is answered by the single `errorHandler` in `backend/src/core/middlewares/error.middleware.js`:

```json
{ "status": "error", "code": "ERROR_CODE", "message": "Safe human-readable message" }
```

- `code` is **always** present. When an error does not define one, a stable default is derived from the HTTP status (§ 1.4.3).
- `errors: [{ field, message }]` appears **only** when the error carries field-level detail.
- HTTP status codes and every **successful** response shape are unchanged.
- No `requestId`, correlation id or timestamp is emitted in this stage.
- A rate-limit response always carries a numeric `Retry-After` header, in seconds.
- Evidence: repository + Vitest. The DB-free suite and the focused contract suite (`backend/src/__tests__/error-contract-p1.test.js`) were run; **no database was contacted**.

#### 1.4.1 Implemented and covered by a focused test

| Code | HTTP | Meaning and when it is returned | `errors`? | Message safe to display? |
| --- | --- | --- | --- | --- |
| `BAD_REQUEST` | 400 | A 400 without an explicit code (`BadRequestError` default) | no | yes |
| `VALIDATION_FAILED` | 400 | Zod rejection inside `validate()`, for body, params or query — and the roster query re-parse, which builds its error through the same factory | **yes** | yes (`"Invalid request data"`) |
| `MALFORMED_JSON` | 400 | body-parser `entity.parse.failed` | no | yes |
| `REQUEST_ABORTED` | 400 | body-parser `request.aborted` | no | yes |
| `REQUEST_SIZE_INVALID` | 400 | body-parser `request.size.invalid` | no | yes |
| `UNAUTHORIZED` | 401 | A 401 without an explicit code; `authorize()` with no authenticated context | no | yes |
| `AUTH_MISSING` | 401 | Missing or malformed access token | no | yes |
| `FORBIDDEN` | 403 | A 403 without an explicit code; the CSRF-origin guard | no | yes |
| `EBADCSRFTOKEN` | 403 | `csrf-csrf` rejection | no | yes |
| `ROLE_NOT_ALLOWED` | 403 | Authenticated, but the caller's role is not accepted by `authorize()` | no | yes |
| `PERMISSION_DENIED` | 403 | Role acceptable, required permission missing (`requirePermission`) | no | yes |
| `NOT_FOUND` | 404 | Unknown resource, or a resource intentionally hidden because it belongs to another owner; also an unknown `/api/*` route | no | yes |
| `CONFLICT` | 409 | A 409 without an explicit code | no | yes |
| `PAYLOAD_TOO_LARGE` | 413 | `entity.too.large`, `parameters.too.many`, a `multer` `LIMIT_FILE_SIZE`, or a 413 without an explicit code | no | yes |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | `charset.unsupported`, `encoding.unsupported`, or a 415 without an explicit code | no | yes |
| `RATE_LIMITED` | 429 | Any active limiter; `Retry-After` is always set | no | yes |
| `INTERNAL_ERROR` | 500 | Unexpected error; masked to `"Internal Server Error"` under `NODE_ENV=production` | no | yes in production |
| `ASSESSMENT_KIND_MISMATCH` | 409 | A record was offered to an assessment of the other kind — a Packet Tracer template set on a `THEORETICAL` assessment, `kind: "THEORETICAL"` on a version that already holds a template, or a question created on a `PRACTICAL` one. Removing a template or a question is **not** refused, only adding. Listed here because it is asserted end-to-end with its status and body code (`assessment-kind-routes.test.js`), which is this table's criterion. Added 2026-12-12 (§ 5) | no | yes |

**Privacy invariant.** A foreign resource and an unknown resource must stay indistinguishable: both answer `NOT_FOUND` with the same message, and that decision belongs to the ownership middleware, never to the error layer. Asserted directly in `ownership-middleware.test.js` (a foreign body equals a missing body) and in the focused contract suite.

#### 1.4.2 Implemented before Stage 2 — no focused *contract* test

These codes are produced by existing services and reach the client through the same `AppError` hierarchy, so they gained the `code` field automatically. They are exercised by their own feature suites where those exist, but they are **not** asserted by a Stage 2 envelope test.

| Code | HTTP | Meaning and when it is returned | `errors`? | Message safe to display? |
| --- | --- | --- | --- | --- |
| `AUTH_INVALID` | 401 | Access token present but not valid | no | yes |
| `AUTH_NO_SESSION` | 401 | Token valid, session no longer resolvable | no | yes |
| `SESSION_REVOKED` | 401 | Session revoked | no | yes |
| `SESSION_EXPIRED` | 401 | Session expired | no | yes |
| `NO_ACTIVE_SESSION` | 400 | Refresh or logout called without a refresh token | no | yes |
| `CLASS_CODE_TAKEN` | 409 | Class code already in use | no | yes |
| `CLASS_NAME_TAKEN` | 409 | Class name already in use | no | yes |
| `CLASS_ARCHIVED` | 409 | Mutation on, or enrollment into, an archived class | no | yes |
| `CLASS_NOT_ARCHIVED` | 409 | Restore attempted on a class that is not archived | no | yes |
| `DUPLICATE_ENROLLMENT` | 409 | The student already has an enrollment in this class | no | yes |
| `INVALID_ENROLLMENT_TRANSITION` | 409 | Illegal or superseded enrollment status transition | no | yes |
| `STUDENT_EMAIL_TAKEN` | 409 | The email already belongs to a user. Also the **only** row-level code for an import row whose email is owned by **any** existing `User` (§ 4.1): the pre-check and the uniqueness-race translation share this code, and there is no `IMPORT_EMAIL_CONFLICT`. It is a blocking conflict — the row's only legal resolution is `SKIP` (no `CREATE`, `ENROLL_EXISTING` or `UPDATE_EXISTING`, even when the owner holds a student profile) | no | yes |
| `SETUP_ALREADY_COMPLETED` | 409 | Account setup already completed | no | yes |
| `ROLE_NOT_SEEDED` | 500 | A required role row is missing at runtime | no | yes |
| `STUDENT_NUMBER_ALLOCATION_FAILED` | 503 | Every generated `studentNumber` candidate collided; the transaction rolled back | no | yes |

#### 1.4.3 Codes and behaviour introduced by this stage

Implemented here and covered by the focused tests in § 1.4.1: the **default status→code map** (`BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE`, `UNPROCESSABLE_ENTITY`, `RATE_LIMITED`, `INTERNAL_ERROR`, `SERVICE_UNAVAILABLE`, with `HTTP_ERROR` as the fallback for an unmapped status); the canonical `VALIDATION_FAILED` payload with `errors: [{ field, message }]`; the `ROLE_NOT_ALLOWED` / `PERMISSION_DENIED` split; the `RATE_LIMITED` payload plus `Retry-After`; the parser codes `MALFORMED_JSON`, `REQUEST_ABORTED` and `REQUEST_SIZE_INVALID`; the `multer` `LIMIT_FILE_SIZE` → `413 PAYLOAD_TOO_LARGE` mapping, recognised by the `MulterError` class name together with the code so an unrelated error that reuses the string is not trusted; and explicit `code` support on `BadRequestError` and `NotFoundError`.

`UNPROCESSABLE_ENTITY` (422), `SERVICE_UNAVAILABLE` (503) and `HTTP_ERROR` are mapped defaults with **no producer yet**; they are not claimed as exercised.

#### 1.4.4 Deferred — not implemented

| Item | Status |
| --- | --- |
| `requestId` / correlation id / timestamps in the error body | **Superseded 2026-11-06 (Stage 3):** `requestId` and the `X-Request-ID` header are implemented — see § 1.5. A timestamp is still not added. |
| Central Prisma error adapter (`P2002`, `P2025`, … → domain codes) | Deferred; per-call-site mapping is used instead |
| Staging message masking (S-5) | **Superseded 2026-11-06 (Stage 3):** unexpected errors are masked in every non-`development` environment — see § 1.5.3 |
| Multer `LIMIT_FILE_SIZE` mapped to a specific code (still a generic `500`) | **Implemented 2026-11-06** — `413 PAYLOAD_TOO_LARGE`, see § 1.4.1 |
| The remaining `multer` limit codes (`LIMIT_FILE_COUNT`, `LIMIT_UNEXPECTED_FILE`, `LIMIT_FIELD_*`, `MISSING_FIELD_NAME`) | Not mapped — they still answer a generic `500`. Only `LIMIT_FILE_SIZE` is mapped, because the single-file-size limit is the only `multer` limit the application configures. |
| `PDF_NOT_RELIABLY_PARSEABLE` (422) and every other § 1.2 code for endpoints that do not exist yet (`ASSESSMENT_NOT_AVAILABLE`, `NOT_ENROLLED`, `ALREADY_SUBMITTED`, `ATTEMPT_EXPIRED`, `QUESTION_NOT_IN_VERSION`, `ASSESSMENT_NOT_EDITABLE`, `PUBLISH_VALIDATION_FAILED`, `IMPORT_BATCH_EXPIRED`, `IMPORT_BATCH_CONFIRMED`, `APPEAL_WINDOW_CLOSED`, `APPEAL_ALREADY_OPEN`, `APPEAL_NOT_DECIDABLE`, `PRIVILEGED_EMAIL_CONFLICT`, `DUPLICATE_IN_FILE`, `ATTEMPT_FINALIZED`) | Not implemented — a code is not implemented because it is documented. `PRIVILEGED_EMAIL_CONFLICT` is the exception: it is **withdrawn** (never emitted), not merely unimplemented — see § 4.1 |

**Known gaps recorded by this stage.** Three `UnauthorizedError` / `ForbiddenError` sites still omit an explicit code and therefore fall back to the status default (`UNAUTHORIZED` / `FORBIDDEN`) instead of a specific one: `authenticate()` in `backend/src/core/middlewares/auth.middleware.js` — "User account no longer exists", "Account is inactive", and "MFA Recovery Pending: Reconfiguration Required". Two limiters (`apiLimiter`, 5 000 requests; `globalApiLimiter`, 2 000 requests) are not exhausted behaviourally by the suite; their rejection path is covered by the shared responder plus source-level assertions.

#### 1.4.5 Codes added 2026-12-12 — assessment kind and permanent deletion

Authored with an explicit `code` — **not** inherited from a status default, and **not** predating Stage 2, which is why they are not in § 1.4.2. Exercised by the focused assessment suites; not asserted by the Stage 2 envelope test.

| Code | HTTP | Meaning and when it is returned | `errors`? | Message safe to display? |
| --- | --- | --- | --- | --- |
| `ASSESSMENT_KIND_IMMUTABLE` | 409 | `PATCH /api/assessments/:assessmentId` answers `kind` on an assessment whose kind is already set. The kind is recorded exactly once, and the compare-and-swap against `kind IS NULL` is also what makes a second concurrent answer fail. | no | yes |
| `ASSESSMENT_HAS_HISTORY` | 409 | `DELETE /api/assessments/:assessmentId` on an assessment that at least one student has attempted, or that carries results or grade history. The foreign keys refuse the removal anyway; this code exists so the refusal is a structured `409` in the normal case instead of a `500` from the key. Archive instead. | no | yes |

`ASSESSMENT_KIND_MISMATCH` belongs to the same change but is recorded in § 1.4.1, because it is asserted end-to-end through the HTTP chain rather than only by a feature suite.

### 1.5 Request correlation and structured diagnostics (Stage 3, 2026-11-06)

Implemented in `backend/src/core/middlewares/request-id.middleware.js`, `error.middleware.js` and `backend/src/index.js`. Covered by `backend/src/__tests__/request-id-p2.test.js` plus the updated Stage 1/2 suites.

#### 1.5.1 Request-ID generation policy

- **Server-generated only.** The id comes from `crypto.randomUUID()` — an RFC 4122 v4 UUID: 122 bits from the CSPRNG, unguessable, and carrying no request content, no counter, no host and no user information.
- **One property, one value.** `req.requestId` holds it; nothing else is introduced.
- **Generated before anything can fail.** `requestIdMiddleware` is the first `app.use` in `backend/src/index.js`, ahead of `helmet`, CORS, `express.json`/`urlencoded`, the HTTP logger, `globalApiLimiter`, the CSRF guard and every router. An error raised by any of those — a malformed JSON body, a rejected origin, a CSRF failure, a rate-limit rejection or a route — therefore reaches the client with an id.
- **A client-supplied `X-Request-ID` is never trusted.** The inbound header is not read, not echoed and not stored. Adopting it would let a caller choose the value that later appears in the error body and in the server log.

#### 1.5.2 `X-Request-ID` behaviour

- The header is set on **every** response that passes through the middleware — success and error alike. Successful response **bodies are unchanged**; only the header is added.
- It is listed in `exposedHeaders` so a browser client can read it (the inbound-header allowlist is deliberately untouched).
- The same string appears in three places: the `X-Request-ID` header, `body.requestId`, and the `requestId` field of the corresponding log record.
- `requestId` sits after `message` and before `errors`, so field detail is always last:

```json
{
  "status": "error",
  "code": "VALIDATION_FAILED",
  "message": "Invalid request data",
  "requestId": "6ebfdfc7-d242-46d3-835a-021fede640b6",
  "errors": [{ "field": "query.limit", "message": "Limit must be at most 100" }]
}
```

- The three error responses that are **not** produced by `errorHandler` carry it as well: the `/api` JSON 404 fallback (`NOT_FOUND`), the rate-limit rejection (`RATE_LIMITED`, alongside `Retry-After`), and the same-origin guard that rejects a mutation without a trusted `Origin`/`Referer` (`FORBIDDEN`).
- `requestId` is a string. It is `null` — never absent — only when the error handler runs in an application that does not mount the middleware (a unit-test app or an embedded router). In the running server it is always a string.

#### 1.5.3 Message safety by environment

| Environment (`config.env`) | Unexpected non-`AppError` exception | Explicit `AppError` / mapped parser, multer or CSRF error | Stack in body |
| --- | --- | --- | --- |
| `development` | original `message` (debuggable) | configured message | never |
| `test` | `"Internal Server Error"` | configured message | never |
| `production` | `"Internal Server Error"` | configured message | never |
| any other non-`development` value | `"Internal Server Error"` | configured message | never |

- The masked branch always answers `500` with `code: "INTERNAL_ERROR"` and the generic message. Only errors the handler can positively classify — an `AppError` subclass, one of the recognised body-parser `type` values, a `MulterError` with a mapped code, or `EBADCSRFTOKEN` — are allowed to expose their configured message. A forged `statusCode` on an unknown error is not permission to expose anything.
- **Environment naming constraint.** `NODE_ENV` is a Zod enum of `development | production | test` (`backend/src/core/config/index.js`), so `NODE_ENV=staging` is rejected at boot and the process does not start. A staging deployment therefore runs as `production` (or `test`) and is masked. The masking condition itself is written as `config.env !== 'development'`, so any future non-`development` value is masked without a code change; the suite asserts exactly that by exercising an unlisted `staging` value.
- Development never returns a stack trace either: `stack` stays in the log record only.

#### 1.5.4 Logging fields and redaction policy

One structured record is written per handled error, at the level already established in Stage 2: `error` for `status >= 500`, `warn` for `4xx`. Expected 4xx outcomes are **not** logged at `error` level.

| Field | Content |
| --- | --- |
| `requestId` | the correlation id, matching header and body |
| `method` | HTTP method |
| `path` | URL path with the **query string removed** |
| `status` | numeric HTTP status |
| `code` | the stable error code returned to the client. *(Stage 4 amendment, 2026-11-06: for a `5xx` whose thrown error carries its own enumerable `code` — a Prisma `P####` code, for example — Winston's `errors` format spreads the error over the context and the driver's code wins. The response still carries the application code. See § 1.6.6.)* |
| `userId` | authenticated user id, `null` when unauthenticated |
| `errorName` | constructor name that was thrown (`AppError`, `MulterError`, `Error`, …) |
| `message` | the error message (server-side only) |
| `stack` | present for unexpected `5xx` errors; produced by Winston's `errors({ stack: true })` |

Never written: request bodies, raw headers, cookies, `Authorization`, CSRF or action secrets, passwords, tokens, temporary credentials, or **query-string values** — a value passed as `?token=…` cannot reach the log through `path`, and query contents are never copied into the context.

Redaction is unchanged from Stage 1: `logger.js` still runs `sanitizeFormat` over every record, replacing the 13 sensitive keys (`password`, `passwordHash`, `token`, `tokenHash`, `refreshToken`, `accessToken`, `secret`, `authorization`, `cookie`, `cookies`, `x-action-secret`, `x-csrf-token`, `csrfToken`, `mfaSecret`) with `[REDACTED]` anywhere in the record, and the error payload is still filtered by `loggableError` so body-parser's `body`/`headers` payloads never reach disk. Winston serialization (timestamp → errors → sanitize → JSON) is untouched, and Sentry keeps both its `beforeSend` scrubbing and its position immediately before the central error handler.

#### 1.5.5 Known limitations of this stage

- The id is **not** attached to Sentry's scope or tags, and no `Sentry.captureException` was added; Sentry behaviour is preserved exactly as it was.
- The Morgan access log (`httpLogger`) does not include the correlation id — its format is unchanged. Correlation relies on the error record, not on the access line.
- The id is not propagated to outbound calls or background jobs; there is no tracing, metric or log-shipping integration.
- Only errors that pass through `errorHandler`, the rate-limit responder, the `/api` 404 fallback and the same-origin guard carry `requestId` in the body. An error a service logs directly, without throwing, bypasses this context entirely.

---

### 1.6 Prisma error mappings (Stage 4, 2026-11-06)

One adapter, `backend/src/core/errors/prisma-error.adapter.js`, is the only place that decides what a Prisma failure means. It exports `isPrismaError(error)` and `toPrismaApplicationError(error)`; the second returns `null` for anything that is not a Prisma error, so a caller can fall through to its existing handling.

**Installed client.** `@prisma/client` reports `prismaVersion.client === 7.10.0` (`package.json` declares `^7.8.0`). In this build `@prisma/client` re-exports **no** named error class: the five classes exist only on the `Prisma` runtime namespace, which the adapter imports. Recognition is by `instanceof` against those real classes and never by a bare `code` string, so an unrelated error carrying `code: 'P2002'` cannot borrow a mapping. Application errors are excluded, so one is never re-wrapped or masked.

#### 1.6.1 Integration point

`toSafeApplicationError` in `error.middleware.js` calls the adapter immediately after the `AppError` passthrough and before every other branch — the parser, Multer, upstream and status-carrying checks. A Prisma failure is therefore classified before anything can decide to trust it, and the adapter is also reusable by a service that wants to translate before throwing.

#### 1.6.2 Implemented mappings

| Prisma failure | Status | `code` | Message |
| --- | --- | --- | --- |
| `PrismaClientKnownRequestError` `P1001`, `P1002`, `P1008`, `P1017`, `P2024` | `503` | `SERVICE_UNAVAILABLE` | `Service temporarily unavailable` |
| `PrismaClientInitializationError` whose `errorCode` is one of those five | `503` | `SERVICE_UNAVAILABLE` | `Service temporarily unavailable` |
| `PrismaClientKnownRequestError` `P2002` | `409` | `CONFLICT` | `The request conflicts with an existing record` |
| `PrismaClientKnownRequestError`, any other code | `500` | `INTERNAL_ERROR` | `Internal Server Error` |
| `PrismaClientInitializationError`, any other or absent `errorCode` | `500` | `INTERNAL_ERROR` | `Internal Server Error` |
| `PrismaClientValidationError` | `500` | `INTERNAL_ERROR` | `Internal Server Error` |
| `PrismaClientUnknownRequestError` | `500` | `INTERNAL_ERROR` | `Internal Server Error` |
| `PrismaClientRustPanicError` | `500` | `INTERNAL_ERROR` | `Internal Server Error` |

`P2002` is the only generic mapping, and it is allowed because it is generic in both directions: the response states that a conflict occurred and says nothing about which index, column, table or resource was involved. Every other outcome is either a transient connectivity failure or a masked `500`.

The `503` set is deliberately narrow: `P1001`, `P1002`, `P1008`, `P1017` and `P2024` are the failures a retry can plausibly clear. `P1000` (authentication failed), `P1010` (access denied) and `P1011` (TLS) are credential or configuration defects, and `P1012` is a schema defect; answering `503` would invite a retry that cannot succeed, so all four stay masked `500`s.

#### 1.6.3 Domain mappings that remain in the services

These are produced by service code and thrown as `AppError`s before the adapter is consulted, so none of them is replaced by `CONFLICT`:

| Code | Produced by | Trigger |
| --- | --- | --- |
| `CLASS_CODE_TAKEN` | `class.service.js` | `P2002` whose target names `code` |
| `CLASS_NAME_TAKEN` | `class.service.js` | `P2002` on any other class target |
| `STUDENT_EMAIL_TAKEN` | `student-credential.service.js` | `P2002` on `email` during student setup |
| `DUPLICATE_ENROLLMENT` | `enrollment.service.js` | `P2002` on the enrollment pair, by column list or constraint name |
| `STUDENT_NUMBER_ALLOCATION_FAILED` | `student.service.js` | retries exhausted in the student-number draw |
| `404 NotFoundError` | `admin.service.js` | `P2025` on its own member update |

A `P2002` on an index no service recognises now answers `409 CONFLICT` at the API boundary instead of the previous masked `500`. This is the one deliberate status change in this stage, and it is why the generic code was chosen rather than any resource name.

#### 1.6.4 Intentionally unmapped (deferred)

| Prisma failure | Why it is not mapped |
| --- | --- |
| `P2003` foreign-key violation | The same code covers a missing referenced row and a delete blocked by existing children, which imply different statuses; no single status would be accurate. |
| `P2025` required record not found | It refers to the target of the `update`/`delete`, which need not be the resource named in the URL, and a global `404` would collide with the ownership-privacy equivalence that services decide themselves. Services that know the domain meaning still translate it, as `admin.service.js` does. |
| `P2034` write conflict / deadlock | Belongs to a service-level retry loop; `Service temporarily unavailable` would misdescribe a write collision. |
| `P2021`, `P2022` missing table / column | Migration drift, i.e. our defect. The masked `500` already keeps the table and column names out of the response. |

Each of these still answers a masked `500 INTERNAL_ERROR`, so none of them leaks while it waits for a decision. A mapping is added when its meaning is unambiguous, not when a code is merely known.

#### 1.6.5 Disclosure guarantee

A Prisma failure's `message` and `meta` carry SQL text, bind parameters, column names, table names, constraint names and sometimes the connection target. None of it reaches a response body in **any** environment, `development` included: the adapter always returns an error with a fixed message, so the development branch of the handler — which echoes an unexpected error's own message — is never reached for a Prisma error. This closes a real disclosure that existed before this stage, where a `P2025` or a validation failure returned the driver's message with the query in it during local development.

The original error is kept as the adapted error's `cause` for server-side diagnostics. `cause` is never serialised into a response: the envelope is built from `status`, `code`, `message` and an optional `errors` array only.

#### 1.6.6 Log-field qualification (amends § 1.5.4)

For a `5xx`, the handler calls `logger.error(error, context)`. Winston's `errors` format spreads the `Error`'s own enumerable properties over the log record, so a Prisma error's own `code` (`P2034`, say) overwrites the context's application code. The record therefore reads `status: 500` with `code: 'P2034'` while the client received `INTERNAL_ERROR`; `requestId` links the two. This behaviour predates Stage 4 — Prisma is simply the first error family that reaches the `5xx` log path carrying its own `code`. It is preserved and pinned by a test rather than changed, because normalising it would alter the Stage 3 log contract that this stage was told to preserve.

#### 1.6.7 Known limitations of this stage

- No database was contacted; the mappings were verified against constructed instances of the installed classes, not against a live server's errors.
- The adapter recognises the five classes of this client build. A future major version that renames or re-homes them would stop being recognised, and would fall back to the existing masked handling rather than mis-mapping.
- `isOperational` is set on the mapped errors (`true` for the availability and conflict mappings, `false` for the masked `500`s) but no code reads it today.

### 1.7 Frontend consumption of the error contract (Stage 5, 2026-11-06)

The single transport in `frontend/data-access/api-client.js` is the only module that parses a backend response, so it is also the only place that interprets § 1.4–§ 1.6. It returns a discriminated result — `{ ok: true, … }` or `{ ok: false, status, data: null, message, error }` — and never throws and never turns a failure into an empty success. `ApiError` was extended in place; there is no second API error class.

#### 1.7.1 Normalized `ApiError` properties

| Property | Type | Source and normalization |
| --- | --- | --- |
| `status` | `number \| null` | The real HTTP status. `null` **only** when no response existed. |
| `code` | `string \| null` | The envelope's `code` when it is a non-empty string (trimmed). `null` for a documented envelope that carried none — that is the contract, not a gap. For a non-envelope response, a stable fallback derived from the status (§ 1.7.3). |
| `message` | `string` | Always displayable. The envelope's `message` when it is a non-empty string; otherwise the status fallback. Never HTML, never a stack, never driver or proxy output. |
| `errors` | `Array<{ field, message }>` | Always an array — `[]` when absent, unparsable or not an array. Only entries carrying two non-empty strings survive; order is preserved and the list is capped at 50. Only `VALIDATION_FAILED` carries these today. |
| `requestId` | `string \| null` | The envelope's `requestId` when it is a non-empty string, else the `X-Request-ID` response header, else `null`. |
| `retryAfter` | `number \| null` | Whole seconds parsed from `Retry-After` (§ 1.7.5). |
| `cause` | `unknown` | Present only when the caller or the transport supplied one (network and abort failures). Never serialised into a response. |

#### 1.7.2 Preserved behaviour

The constructor signature, the four existing exports (`ApiError`, `apiRequest`, `buildApiUrl`, `DEFAULT_CACHE`), the success branch, the `no-store` default, the Bearer/`Content-Type` header rules and the refusal to route a Decimal through floating point are unchanged. The new properties are additive, so a consumer that reads only `message`, `status` or `code` keeps working.

#### 1.7.3 Status → fallback code

Used only when the backend's own words are unavailable: a non-JSON body, an empty body, a proxy page, or a JSON body that is not the documented envelope. The codes are **not** invented by the frontend — they are exactly the status→code defaults this document records in § 1.4.3, plus `HTTP_ERROR`, which is the backend's own documented fallback for a status with no specific code.

| Status | Fallback code | Status | Fallback code |
| --- | --- | --- | --- |
| 400 | `BAD_REQUEST` | 429 | `RATE_LIMITED` |
| 401 | `UNAUTHORIZED` | 500 | `INTERNAL_ERROR` |
| 403 | `FORBIDDEN` | 503 | `SERVICE_UNAVAILABLE` |
| 404 | `NOT_FOUND` | 413 | `PAYLOAD_TOO_LARGE` |
| 409 | `CONFLICT` | 415 | `UNSUPPORTED_MEDIA_TYPE` |
| 422 | `UNPROCESSABLE_ENTITY` | any other | `HTTP_ERROR` |

`422` is mapped for completeness only: § 1.4.4 records that the backend produces no `422` today (`PDF_NOT_RELIABLY_PARSEABLE` is unimplemented), so no frontend behaviour depends on it. A meaningful application `code` always wins over the status default — a CSRF rejection still reads `EBADCSRFTOKEN` at `403`, not `FORBIDDEN`.

#### 1.7.4 Fallback behaviour for non-JSON responses

| Response | Result |
| --- | --- |
| Documented `{ status: 'error' }` envelope | Real status, backend `code`/`message`/`errors`/`requestId`. |
| JSON that is not an envelope | Real status, status fallback code, and the existing diagnostic message `Unexpected API response: …`. The body's own `message` is **not** echoed, because a non-envelope body is not trusted. |
| HTML page, empty body, invalid JSON | Real status, status fallback code and message. Raw body content never reaches a user; the parse error's own text is discarded. |
| `Request ID` header | Kept on every one of the rows above when present. |
| No HTTP response | `status: null`, `code: null`, `errors: []`, message `The backend API could not be reached.`, cause kept. A network failure is never reported as an HTTP error. |
| Aborted request | Identical to "no HTTP response", with the abort reason as `cause`. This is the pre-Stage-5 behaviour, preserved deliberately; distinguishing cancellation from failure is the caller's job via `cause`. |

#### 1.7.5 `Retry-After` and request correlation

`Retry-After` is read on every response, not only `429`, and both documented forms are accepted: delta-seconds (`120` → `120`) and an HTTP-date (converted to whole seconds from now). An absent or uninterpretable header yields `null`. It is **exposure only** — this module performs no retry, no re-send, no backoff and no duplicate submission, and a `429` produces exactly one `fetch` call.

`requestId` is the value a support report needs; it is available on the `ApiError` and, for an unauthenticated caller, from the `X-Request-ID` header alone.

#### 1.7.6 Known limitation: field-level errors have no consumer yet

Every form in the application today is either a server action returning `{ success, message }` or a page reading a typed DAL result. No form renders per-field messages, so there is nothing for `errors[]` to bind to, and this stage deliberately did not invent a form framework to create one. The consequence is concrete and worth recording: `frontend/data-access/classes/dal.js` reduces a failed mutation to `{ success: false, message }` and a failed read to `{ state, page, message }`, so `code`, `errors` and `requestId` are dropped at that boundary and never reach a component. Binding a field error to an input is therefore a follow-up that needs a form-level error UI, not a transport change.

---

## 2. Classes — `/api/classes`

### GET `/api/classes`
Authorization: `authenticate` + `authorize('TEACHER')`.
Query: `status=ACTIVE|ARCHIVED|ALL` (default `ACTIVE`), `search` (name/code), `page`, `limit` (≤ 100), `sort=name|createdAt|students`, `order`.

```json
{
  "status": "success",
  "data": {
    "items": [
      { "id": "c1…", "name": "SIO 1ère année A", "code": "SIO-1A",
        "status": "ACTIVE", "studentCount": 32, "assessmentCount": 4,
        "createdAt": "2026-09-01T08:00:00.000Z" }
    ],
    "total": 1, "page": 1, "limit": 20, "totalPages": 1
  }
}
```

### POST `/api/classes`
Rate limit: `createRateLimiter(60*60*1000, 60)`.
Body (Zod, `.strict()`-equivalent behaviour through `validate`):

```json
{ "name": "SIO 1ère année A", "code": "SIO-1A", "description": "…",
  "academicYearId": null }
```

Validation: `name` 1–120 after trim; `code` ≤ 32 and `[A-Za-z0-9._-]`; `academicYearId` must belong to the teacher if provided.
Responses: `201` `{ status:'success', data:{ class:{…} } }`; `400 VALIDATION_FAILED`; `409` duplicate name/code.

### GET `/api/classes/:classId`
Authorization: owner. Returns class + counters. `404` when not owned.

### PATCH `/api/classes/:classId`
Body: any of `name`, `code`, `description`. Archived → `409 CLASS_ARCHIVED`.

### POST `/api/classes/:classId/archive`
Idempotent: archiving an archived class returns `200` with the current state.
```json
{ "status": "success", "data": { "class": { "id": "c1…", "status": "ARCHIVED", "archivedAt": "2026-12-01T10:00:00.000Z" } } }
```

### POST `/api/classes/:classId/restore`
Only for `ARCHIVED`. `409` if the teacher already has an active class with the same normalized name.

### Not offered
`DELETE /api/classes/:classId` → not implemented (BR-1.8). Explicitly documented so clients do not attempt it.

---

## 3. Students and enrollments

### GET `/api/classes/:classId/students`
Authorization: owner. Query: `status=ACTIVE|WITHDRAWN|COMPLETED|ALL`, `search` (name/email/student number), `page`, `limit`, `sort=lastName|enrolledAt`.

```json
{ "status": "success", "data": { "items": [
  { "enrollmentId": "e1…", "studentProfileId": "s1…", "firstName": "Yassine",
    "lastName": "El Amrani", "email": "y.elamrani@ofppt.ma", "studentNumber": "STU-7K4M2QC9",
    "status": "ACTIVE", "enrolledAt": "2026-09-05T09:00:00.000Z",
    "gradedAttempts": 3, "average": "14.25" }
], "total": 1, "page": 1, "limit": 50, "totalPages": 1 } }
```

### POST `/api/classes/:classId/enrollments`
Body: `{ "studentProfileId": "s1…" }`. `409 DUPLICATE_ENROLLMENT` (including reactivation conflict), `403` foreign profile, `409 CLASS_ARCHIVED`.

### PATCH `/api/enrollments/:enrollmentId`
Body: `{ "status": "WITHDRAWN" | "COMPLETED" | "ACTIVE", "reason"?: "…" }`. Sets/clears `endedAt`. Audit logged.

Allowed transitions (**Option 2**, approved 2026-11-06):

| From | To | Result |
| --- | --- | --- |
| `ACTIVE` | `WITHDRAWN` | `200`, `endedAt = now` |
| `ACTIVE` | `COMPLETED` | `200`, `endedAt = now` |
| `WITHDRAWN` | `ACTIVE` | `200`, `endedAt = null` |
| `COMPLETED` | `ACTIVE` | `409 INVALID_ENROLLMENT_TRANSITION` |
| `WITHDRAWN` | `COMPLETED` | `409 INVALID_ENROLLMENT_TRANSITION` |
| `COMPLETED` | `WITHDRAWN` | `409 INVALID_ENROLLMENT_TRANSITION` |
| any | itself | `200`, no-op |

`COMPLETED` is **terminal**: no transition leaves it, and `WITHDRAWN → ACTIVE` is the only way to reactivate. `enrolledAt` is never rewritten, a no-op preserves the original `endedAt`, and no attempt, answer, grade, result, appeal or other historical record is modified or deleted (BR-2.4). A no-op and a refused transition both write no audit row, so exactly one audit row exists per successful transition.

The write is a compare-and-set inside one transaction: the update carries the status the request read, so a transition that commits in between leaves zero rows affected and is refused with the same `409 INVALID_ENROLLMENT_TRANSITION` instead of overwriting the newer state. That refusal names only the status the caller already observed, never the one that replaced it. The audit row is inserted in the same transaction, and only after the affected-row count confirms the update.

An audit insert failure **aborts** the transition. This endpoint is the only `AuditService` caller that opts into strict auditing (`{ strict: true }`), so an insert error is rethrown instead of swallowed, the transaction rejects, and the status change is rolled back with it: the response is a `500`, never a `200` carrying an unaudited change. Every other audited feature — classes, students, imports, authentication — keeps the default behaviour, where an audit failure is logged and swallowed so the primary operation still succeeds. Actual PostgreSQL `ROLLBACK` has not been verified without a database-backed test; the rejection and the discarded write are verified against a transactional mock, and the client-facing result is verified through the central error handler, which masks the cause.

### POST `/api/students`
Teacher creates a single student account **inside a class**. Body:

```json
{ "firstName": "Yassine", "lastName": "El Amrani",
  "email": "y.elamrani@ofppt.ma", "classGroupId": "c1…" }
```

**The body does not accept `studentNumber`.** The backend generates it (`STU-` + 8 base32 characters, `DEC-4`) and returns it; a request that supplies one is rejected as an invalid field. `User` + `StudentProfile` + `Enrollment` are written in **one transaction** (`BR-2.14`): a failure to enroll (archived class, duplicate enrollment, foreign class) rolls the whole creation back, so no profile exists without the requested enrollment.

Responses: `201` with `{ "student": { …, "studentNumber": "STU-7K4M2QC9" }, "temporaryPassword": "…" }` (returned **once**; never stored in plaintext; **[O-7]**), `409` email already used, `409 CLASS_ARCHIVED`, `404` class not found — a foreign class answers the same non-disclosing `404`, never `403`, so class ids cannot be probed (§ 1.1), `400` validation, `503 STUDENT_NUMBER_ALLOCATION_FAILED`. *(Corrected 2026-11-26: this line read `403` class not owned. The service throws `NotFoundError` (`student.service.js:615`, `ownership.middleware.js:93`).)*

### GET `/api/students/:studentProfileId`

Teacher-only, `students:read`, ownership required. Ownership is the academic chain `StudentProfile → Enrollment → ClassGroup.teacherId` — a profile carries no owner column (`DEC-1`, `BR-2.1`) — so the student is visible exactly while the caller owns a class the student is enrolled in. Class lifecycle state does not gate the read: a student whose only class is `ARCHIVED` is still readable (`BR-1.6`).

Returns the profile (including the generated `studentNumber`, with `email: null` when the address is a synthetic placeholder) + `enrollments` scoped to **the caller's own classes** + `summary`:

```json
{ "status": "success", "data": {
  "student": { "id": "s1...", "studentNumber": "STU-7K4M2QC9", "firstName": "Yassine",
    "lastName": "El Amrani", "notes": null, "email": "y.elamrani@ofppt.ma",
    "createdAt": "2026-09-05T09:00:00.000Z", "updatedAt": "2026-09-06T09:00:00.000Z" },
  "enrollments": [ { "id": "e1...", "studentProfileId": "s1...", "classGroupId": "c1...",
    "status": "ACTIVE", "enrolledAt": "2026-09-05T09:00:00.000Z", "endedAt": null } ],
  "summary": { "attempts": 2, "average": "15.0", "openAppeals": 1 } } }
```

`attempts` and `average` describe the same population — `GRADED` attempts whose result is published (`BR-10.3`), one decimal from the stored two (`BR-10.7`), and `"—"` when nothing is graded (`BR-10.6`). `openAppeals` counts `SUBMITTED`/`UNDER_REVIEW` appeals on those enrollments (`BR-8.4`, `BR-10.4`). Enrollments in another teacher's class are excluded from the response, and no credential, hash, `userId`, `studentNumberNormalized` or foreign `classGroupId` is ever serialised.

Errors: `400` invalid identifier, `401` unauthenticated, `403` wrong role or missing `students:read`, `404` unknown **or not owned** — reported identically, so the response cannot be used to enumerate another teacher's students.

### PATCH `/api/students/:studentProfileId`

Teacher-only, `students:write`, ownership required — the same chain and the same non-disclosing `404` as the read, so an update cannot reach a profile the caller could not read. Body: `firstName`, `lastName`, `notes`, at least one, unknown fields rejected.

**`studentNumber` is not editable** (`DEC-4`, `BR-2.12`): it is generated once and stable for the profile's lifetime, so a request supplying it is rejected rather than ignored. `email`, `userId`, `role`, `status`, `id` and `classGroupId` are rejected the same way. `notes` is free text of at most 2000 characters; `""` and `null` both clear it.

Writes only those three columns and never touches `users`, the temporary credential, the setup state, any enrollment or any academic-history row (`BR-2.4`). The update and its `STUDENT_UPDATED` audit row are written in one transaction; unlike the enrollment lifecycle the audit call is **not** strict, so an audit insert failure is logged and swallowed and the correction still stands.

Response: `200` with `{ "status": "success", "data": { "student": { ... } } }` — the same profile projection the read returns. Errors: `400` invalid identifier or body (an empty body included), `401`, `403`, `404` unknown or not owned.

---

## 4. Imports — `/api/imports`

Rate limit: **new** `importLimiter` = `createRateLimiter(15*60*1000, 10)`.

### POST `/api/imports` (multipart/form-data)

| Field | Type |
| --- | --- |
| `file` | the CSV/PDF (≤ `IMPORT_MAX_FILE_BYTES`) |
| `classGroupId` | target class |

Multer config (new, dedicated — do **not** modify `core/middlewares/upload.middleware.js`): `memoryStorage`, `limits.fileSize = IMPORT_MAX_FILE_BYTES`, single field, MIME allowlist `text/csv`, `text/plain`, `application/pdf`, magic-byte check, then parse.

Response `201`:

```json
{ "status": "success", "data": { "batch": {
  "id": "b1…", "classGroupId": "c1…", "fileName": "liste.csv", "fileType": "CSV",
  "status": "PARSED", "expiresAt": "2026-11-01T12:00:00.000Z",
  "totalRows": 34, "validRows": 31, "invalidRows": 3,
  "detectedColumns": { "firstName": "Prénom", "lastName": "Nom", "email": "Email" },
  "preview": [ { "rowNumber": 2, "firstName": "…", "lastName": "…", "email": "…",
                 "studentNumber": null, "validationErrors": [],
                 "duplicateKind": "NONE", "resolution": "PENDING" } ],
  "previewTruncated": false
} } }
```

Errors: `400` unsupported type / magic-byte mismatch / row cap exceeded / no extractable PDF text; `413` too large; `404` class not found — a foreign class answers the same non-disclosing `404`, never `403`, so class ids cannot be probed (§ 1.1); `409 CLASS_ARCHIVED`. *(Corrected 2026-11-26: this line read `403` class not owned. The service has always answered `NotFoundError` (`import.service.js:411`), and `class.routes.js:37` and § 4 itself (see the batch-ownership rule) both specify the non-disclosing `404`. The statement was stale, not the behaviour.)*

Nothing is persisted as a student at this step.

#### 4.1 Row-level conflict for an already-owned email

Owner-ratified 2026-11-06 (`phase_0_2_3_owner_decisions.md` § 20; the resolution set and the "never a match"
rule are fixed by § 21). This is the normative shape of that row error; it applies identically in the
preview, in `GET /:batchId/rows`, on re-validation by `PATCH /:batchId/rows/:rowId`, and at confirm time.

```json
{ "field": "email", "code": "STUDENT_EMAIL_TAKEN", "message": "A user with this email already exists" }
```

- **Every** existing `User` owning the email is a conflict — active, inactive, soft-deleted, and any role.
  The row is invalid, `duplicateKind` says nothing about the owner, and nothing is created for it.
- `STUDENT_EMAIL_TAKEN` is the **only** code for this conflict. There is no `IMPORT_EMAIL_CONFLICT`, and
  the same code is used whether the conflict was found by the pre-check or by translating a `P2002` on
  `users.email` during a concurrent write, so the two paths are indistinguishable to the caller.
- The message is generic and **identical for every owner**. The element carries exactly `field`, `code`
  and `message`: no `id`, no account email, no role, no status, no activation or deletion state, and no
  count or hint of other rows sharing that owner.
- `PRIVILEGED_EMAIL_CONFLICT` is **not used** (withdrawn, § 1.2), and no `privilegedConflicts` array is
  returned (§ 4) — both would disclose that the owner is staff.
- The existing account is never updated, reused, linked or merged; `CREATE` is never legal for such a row.
- **`SKIP` is the only legal resolution** for an email-conflict row, and the legal set is **identical for every
  owner** — privileged, student, active, inactive or soft-deleted. `CREATE`, `ENROLL_EXISTING` and
  `UPDATE_EXISTING` must all be refused, **even when the existing `User` owns a legitimate
  `StudentProfile`**: an email match never establishes an existing-student match. `PATCH
  /:batchId/rows/:rowId` and `POST /:batchId/rows/bulk-resolution` must therefore reject any other value
  for such a row, and editing the row's email to another already-owned address keeps it a conflict.
- The actions a client is allowed to offer must not differ by the owner's role or status, and must not
  imply one; a differing action set would disclose privilege or activation by itself.
- **Email conflict ≠ existing-student match.** `ENROLL_EXISTING` remains available only for a row matched
  by the independently documented **non-email** identifier path (a number-like column matching a committed
  `studentNumberNormalized` — BR-3.14/BR-3.16). The two situations carry different, non-interchangeable
  semantics and must not be presented as the same outcome. Within that number path the two live values are
  `"ALREADY_ENROLLED"` — the matched profile is already `ACTIVE` in the target class, default `"SKIP"` — and
  `"EXISTING_STUDENT"` — it is not, default `"ENROLL_EXISTING"` only when the `DEC-10` name comparison
  agrees (trim + internal-whitespace collapse + lowercase on `firstName` and `lastName`; § 23.2–23.3 of
  `phase_0_2_3_owner_decisions.md`).
- **An illegal resolution is refused with the existing mechanism.** A request that submits anything other
  than `SKIP` for an email-conflict row — `CREATE`, `ENROLL_EXISTING`, `UPDATE_EXISTING` or `PENDING` — is
  rejected with the platform's standard **`400 VALIDATION_FAILED`** envelope (§ 1.2, § 1.4.1) carrying a
  `resolution` field entry. No new public code is introduced, and `STUDENT_EMAIL_TAKEN` is **not** reused for
  this refusal: that code describes the row conflict, not the client's bad request. The rejection names no
  role, status, id, email or activation state, and writes no `User`, `StudentProfile`, `Enrollment` or stored
  resolution. *(Owner decision 2026-11-06, `phase_0_2_3_owner_decisions.md` § 22.1.)*
- **The conflict is decisive when the row is also `ALREADY_ENROLLED`.** The already-enrolled condition
  neither bypasses the refusal nor changes the legal resolution. Such a row is invalid (it carries this
  error) and at confirmation its outcome is `SKIPPED`, so it contributes to `skippedCount` and never to
  `createdCount` or `enrolledCount`; `invalidRows` remains a separate parse-time measure of rows carrying
  `validationErrors`, so appearing in both is not double counting. *(§ 22.2; BR-3.19/BR-3.20/BR-3.24.)*
- **Email ownership takes precedence over `IN_FILE`.** For a row that is both an in-file duplicate and an
  email conflict, this error and `SKIP` are what the client sees as the row's primary error and legal
  resolution; in-file duplicate information must not override, hide or weaken the refusal, and no additional
  account information may be exposed. Whether secondary in-file information is emitted alongside the
  conflict is **not defined by § 22.3**, and `DUPLICATE_IN_FILE` is published only as a preview flag (§ 1.2);
  the 2026-11-07 decision closes the classification side of this: an email-conflict row carries
  `duplicateKind: null`, so no secondary in-file classification is emitted either. *(§ 22.3; § 24.)*
- **`duplicateKind` on an email-conflict row is `null`** — decided 2026-11-07
  (`phase_0_2_3_owner_decisions.md` § 24). The row is not classified at all: no student-profile lookup and
  no in-file duplicate classification are performed for it, so neither a coincident `ALREADY_ENROLLED` label
  nor secondary in-file information is emitted. The conflict stays decisive and `SKIP` stays its only legal
  resolution. *(Amended 2026-11-07, § 25.2: the exact `resolution` field-message string and its raising layer
  are now decided — see the next bullet.)*
- **The refusal envelope and its message are fixed.** A submitted resolution that is illegal for the row —
  anything other than `SKIP` on an email-conflict row, or `PENDING` on any row — is refused with
  **`400 VALIDATION_FAILED`** and exactly one `resolution` entry whose `message` is
  `This resolution is not allowed for this row.`, raised through the shared `createValidationError` factory
  so the envelope matches every other validation failure in the platform (§ 1.4.1). Nothing is written: not
  the row, not a resolution, not a counter. A correction that keeps a legal value is unaffected.
  *(Owner decision 2026-11-07, `phase_0_2_3_owner_decisions.md` § 25.2 / Decision F.)*
- **Staging never pre-fills a conflict row.** `SKIP`-only means *only legal*, not *already chosen*: an
  email-conflict row is created and served with `resolution: "PENDING"` and its `STUDENT_EMAIL_TAKEN` error,
  and the client must submit `SKIP` explicitly (per row or in bulk). Every other default is the one
  `BR-3.17`/§ 23.3 publishes — `IN_FILE` → `SKIP`, `ALREADY_ENROLLED` → `SKIP`, an agreeing
  `EXISTING_STUDENT` → `ENROLL_EXISTING`, and `PENDING` where no default applies. Confirmation requires every
  *valid* row to be resolved and, when `invalidRows > 0`, `acknowledgeSkipped: true`; unresolved *invalid*
  rows never block it. *(Decision § 25.2/§ 25.4.)*
- **Row numbers are file lines.** `rowNumber` is the line number in the uploaded file as the accepted parser
  or extractor reported it, used verbatim in the preview, the row list and the per-row failure report. For a
  CSV that means the header is line 1 and the first data row is line 2; for a PDF it is the extracted row
  ordinal within the page sequence the extractor reports. *(BR-3.13a.)*
- **A PDF batch is staged unmapped.** Until the teacher maps them, a PDF row carries the extracted `cells`
  in `raw` with `firstName`/`lastName`/`email`/`studentNumber` all `null`, no `duplicateKind`, and
  `validationErrors`, so the batch reports `validRows: 0` / `invalidRows: totalRows`. Every such row is
  corrected through the same re-validating row endpoint as a CSV row before it can be confirmed.
  *(Owner decision 2026-11-07, § 25.5 / Decision I.)*

### GET `/api/imports/:batchId`
Batch metadata + counts. Pagination applies to rows via the next endpoint.

### GET `/api/imports/:batchId/rows`
Query: `resolution`, `duplicateKind`, `page`, `limit` (≤ 200). Row shape as in the preview plus `raw`, `outcome`.

### PATCH `/api/imports/:batchId/rows/:rowId`
Body (any subset):

```json
{ "firstName": "Yassine", "lastName": "El Amrani", "email": "y@ofppt.ma",
  "studentNumber": "STU-7K4M2QC9", "resolution": "CREATE" }
```

`studentNumber` here is a **lookup key for an existing profile only** (`DEC-4`, BR-3.14): it can never be written to a profile. `CREATE` always generates a new number; `UPDATE_EXISTING` never rewrites it. Re-validates the row and recomputes duplicates. `409 IMPORT_BATCH_EXPIRED` or when the batch is not `PARSED`. For an **email-conflict** row the only accepted `resolution` is `SKIP`: `CREATE`, `ENROLL_EXISTING` and `UPDATE_EXISTING` are refused with the row error of § 4.1, and the accepted set is identical for every owner — the response never reveals role, activation or deletion state. A `studentNumber` value establishes an existing-student match only when the row's email is owned by no existing `User` (§ 4.1).
Response includes the updated row and the recomputed batch counters. Submitting any other `resolution` for an email-conflict row is rejected with `400 VALIDATION_FAILED` and a `resolution` field entry (§ 4.1), **not** with `STUDENT_EMAIL_TAKEN`; nothing is written. *(Added 2026-11-07, § 25.2 — the refusal's message is `This resolution is not allowed for this row.`, and `PENDING` is refused on **every** row, not only on a conflict row. A correction re-validates the row and recomputes `duplicateKind` and the counters; the stored resolution survives the correction unless the correction moved the classification, in which case the recomputed default is used — a row that became an email conflict can therefore never keep an illegal value. Fixing an invalid row does not resolve it.)*

### POST `/api/imports/:batchId/rows/bulk-resolution`
Body: `{ "rowIds": ["…"], "resolution": "SKIP" }`. Max 500 ids.

A bulk request that names an email-conflict row with a resolution other than `SKIP` is rejected as a whole with `400 VALIDATION_FAILED` and a `resolution` field entry (§ 4.1) — the same mechanism as `PATCH`, no new code, and no partial write to any row in the set. *(Added 2026-11-07, § 25.2/§ 25.3: the refusal carries the same fixed message as `PATCH`, and an empty `rowIds` array, more than 500 ids, an id that is not in the batch, or a `PENDING` resolution are each refused with `400 VALIDATION_FAILED` before anything is written.)*

### POST `/api/imports/:batchId/confirm`
Body: `{ "acknowledgeSkipped": true }` (required when `invalidRows > 0`, enforcing FR-D-11's "no silent import").
Response `200`:

```json
{ "status": "success", "data": { "batch": {
  "id": "b1…", "status": "CONFIRMED", "confirmedAt": "2026-11-01T10:15:00.000Z",
  "createdCount": 28, "enrolledCount": 3, "skippedCount": 3, "failedCount": 0
}, "failures": [] } }
```

`409 IMPORT_BATCH_CONFIRMED` returns the same `data` (idempotency).

*(Added 2026-11-07, § 25.3/§ 25.4 — how the counters and outcomes are produced, and the order of the two
guards. The batch status is moved `PARSED → CONFIRMED` by a conditional compare-and-set **before** any row is
provisioned, so two concurrent confirmations cannot both import: the loser re-reads the stored counts and
answers like a second confirm. Rows are provisioned in chunks of **at most 100**, each in one transaction
through the shared `provisionStudent`, so the per-row `User` + `StudentProfile` + initial `Enrollment` write
is all-or-nothing per chunk. `CREATE` records outcome `CREATED` and `createdCount`; `ENROLL_EXISTING` records
`ENROLLED` and `enrolledCount`; `UPDATE_EXISTING` records `UPDATED` and neither count (it creates no student
and no enrollment); `SKIP`, an invalid row and every row that is never provisioned record `SKIPPED` and
`skippedCount`; a row in a failed chunk records `FAILED`. `failedCount` is derived from the rows whose
outcome is `FAILED` — the batch record has no such column. When a chunk fails, BR-3.23's behaviour is what
the client sees: that chunk's rows are `FAILED`, everything already committed stays committed, the batch
becomes `FAILED`, and `failures` lists one entry per row of the failed chunk (`{rowId, rowNumber, message}`
with the fixed message `This row could not be imported.`). `acknowledgeSkipped` is required whenever
`invalidRows > 0`; an unresolved **valid** row is refused first, with a `resolution` field entry whose
message is `Every valid row must have a resolution before confirming.`, and the missing acknowledgement uses
an `acknowledgeSkipped` field entry with the message `Confirming a batch with skipped rows must be
acknowledged.` The service returns the one-time credentials with its result; whether the endpoint exposes
them, and how, remains the item 3.7 decision recorded below.)*

A row refused as an email conflict is not persisted and its outcome is `SKIPPED`, so it is counted in `skippedCount` and never in `createdCount` or `enrolledCount` (BR-3.24). It is also part of the batch's `invalidRows`; that is a separate parse-time measure of rows carrying `validationErrors`, so a row appearing in both is not double counted. This holds whether or not the same row also corresponds to an already-enrolled student — the email conflict stays decisive (§ 4.1, `phase_0_2_3_owner_decisions.md` § 22.2).

Confirmation creates the students; **how their one-time temporary credentials reach the teacher is not
decided by this response** — see "Credential handoff for imported students" below, which records the
approved behaviour and marks the remaining contract detail as unspecified.

A row flagged `PRIVILEGED_EMAIL_CONFLICT` (BR-3.18) is always `SKIP`: confirmation never creates, converts, demotes or resets an account whose email belongs to an `ADMIN`, `SUPERADMIN` or `TEACHER`, and the response reports the conflict in `skippedCount` plus a dedicated `privilegedConflicts: [{ rowId, email }]` array (email only — no role internals beyond the conflict flag). **Superseded 2026-11-06 (§ 4.1, owner decision § 20.2):** the `privilegedConflicts` array is **withdrawn** — it names which rows belong to staff, which the uniform conflict must not disclose. Those rows are still never created, converted, demoted or reset and are still counted in `skippedCount`, but they appear only as ordinary skipped rows carrying `STUDENT_EMAIL_TAKEN` like any other existing-user conflict.

### Credential handoff for imported students — **specified 2026-11-26**

**Owner decision 2026-11-06 (`O-7` / `A-5`, option 1).** Imported students receive **one-time temporary
passwords**. After import confirmation the teacher receives a **one-time, non-cacheable credential
view/download**. **No bulk credential email is ever sent**, and the reset-link workflow is **not** used on
the import path. This **supersedes** the
`POST /api/imports/:batchId/students/:studentProfileId/reset-link` contract that previously appeared here
(removed 2026-11-06); the reset-link mechanism itself is unchanged everywhere else in the application.

**Settled 2026-11-26.** This section previously listed five details as "deliberately not specified yet —
do not invent". They are now decided; the full rationale is in `credential_handoff_contract.md`.

1. **The confirmation response carries them. There is no dedicated read.** `BR-3.23a` **[C]** is decisive:
   the plaintext *"never leaves the confirmation response"*. The precedent it cites, `POST /api/students`
   (§ 3), returns `temporaryPassword` on its own `201`.
2. **No read path exists.** The *"view/download"* above is the teacher-facing screen (roadmap item 3.8),
   not an endpoint: the response *is* the view.
3. **Body:** `data.credentials[]`, each item
   `{ rowNumber, studentProfileId, studentNumber, email, temporaryPassword }`. Present **only on the first
   confirm**; the repeat's `409` carries none, because only the hash is ever stored.
4. **Errors:** those already published for this route — `409 IMPORT_BATCH_CONFIRMED` (repeat, with the
   stored `data`), `409 IMPORT_BATCH_EXPIRED`, `409 CLASS_ARCHIVED`, `400 VALIDATION_FAILED` (unacknowledged
   skips), `404` (unknown or foreign batch). **No new code was introduced.**
5. **Rate limit:** `importLimiter` — the same `createRateLimiter(15 * 60 * 1000, 10)` budget the upload
   carries, applied to `confirm` as well (owner decision **A**, 2026-11-26).

Rules that bind the handoff, unchanged and reinforced:

- each created student's credential is revealed **exactly once**, on a response marked **`Cache-Control: no-store`**
  (with `Pragma: no-cache`) — set on the `200` **and** on the `409`, so neither branch can be cached;
- **the handoff is not retryable, by design:** if the first response is lost, the plaintext cannot be
  re-read — only the hash is stored, and the reset-link workflow is refused on this path. Recovery is a new
  import of the remaining rows;
- it is never logged, never stored in plaintext, and never included in an export or batch listing (`BR-3.22`, `BR-3.25a`);
- it is never delivered by email;
- access is scoped to the teacher who owns the batch's class — a batch or student they do not own answers the same non-disclosing `404` as an unknown one (§ 1.1).

> **Known gap, reported and not fixed here.** `BR-3.25a` calls `Cache-Control: no-store` *"the same
> treatment the project already applies to one-time secrets"*. It did not: before 2026-11-26 no backend
> response set that header. The import route sets it now; **`POST /api/students` (§ 3) still returns
> `temporaryPassword` without it**, and that route is outside Roadmap 3.7.

### POST `/api/imports/:batchId/cancel`
Sets `CANCELLED`; deletes any temp file; returns `200`.

---

## 5. Assessments — `/api/assessments`

### GET `/api/assessments`
Query: `type`, `status`, `search`, `classGroupId`, `page`, `limit`.

```json
{ "status": "success", "data": { "items": [{
  "id": "a1…", "type": "EXAM", "status": "PUBLISHED",
  "latestPublishedVersion": 2, "draftVersion": 3,
  "title": "Examen Réseaux — Configuration VLAN", "totalPoints": "40.00",
  "openAt": "2026-11-10T09:00:00.000Z", "closeAt": "2026-11-10T11:00:00.000Z",
  "classes": [{ "id": "c1…", "name": "SIO 1ère année A" }],
  "attemptCount": 18, "gradedCount": 15, "pendingAppeals": 2
}], "total": 1, "page": 1, "limit": 20, "totalPages": 1 } }
```

### POST `/api/assessments`

Body:

```json
{
  "type": "EXERCISE" | "EXAM",
  "kind": "THEORETICAL" | "PRACTICAL",
  "title": "…",
  "description": "…",
  "instructions": "…",
  "durationMinutes": 90,
  "openAt": "2026-11-10T09:00:00.000Z",
  "closeAt": "2026-11-10T11:00:00.000Z",
  "maxAttempts": 1,
  "classGroupIds": ["c1…"]
}
```

Creates the assessment + draft version 1. `201` with `data` = the assessment DTO. The DTO's `kind` is one of the two enum values, or `null` — the serializer answers `null` for any value outside the enum, which in practice means a row that predates the column. `type` is immutable afterwards.

**Required:** `type`, `kind`, `title`. Everything else is optional, including `openAt` and `closeAt`, which accept an ISO instant, `null`, or `""` (an empty string **clears** the window) — a draft may be prepared before its dates are known, and the database columns are nullable for the same reason. `classGroupIds` may also be omitted, or sent empty: a draft may be prepared before its classes are chosen, and publishing is what requires one.

**`kind` is not `type`.** They are two independent axes and both are stored:

| Field | Values | Decides |
| --- | --- | --- |
| `type` | `EXERCISE`, `EXAM` | the assessment's weight and ceremony in the catalogue |
| `kind` | `THEORETICAL`, `PRACTICAL` | **what the record may contain** — the wizard steps, and whether the version holds questions or a Packet Tracer configuration |

`kind` is required at creation because the two kinds hold records the other forbids — a theoretical assessment may not carry a Packet Tracer template, and a practical one may not carry questions — so a default would silently put every assessment into one of them. It is settled **once**: see the `PATCH` section below for the legacy-`NULL` case, which is the only way a kind is ever assigned after creation.

**Errors.** The body is a `strictObject`, so an unknown field is refused rather than ignored.

The validation rejections are all one response — `400 VALIDATION_FAILED`, with the safe message `Invalid request data` and `errors: [{ field, message }]` carrying the dotted path (`body.kind`):

- missing or invalid `type`, `kind` or `title`; an unrecognised field;
- `durationMinutes` outside 1–600, `maxAttempts` outside 1–10, `classGroupIds` holding more than 50 entries.

Authentication and CSRF answer differently, as they do on every mutating route — neither is a `400` and neither carries `errors`:

- `401` — not authenticated. `403` — authenticated but not a `TEACHER`, or missing `assessments:write`.
- `403 EBADCSRFTOKEN` — missing CSRF token on this mutation.

⚠️ **Creation does not validate the window.** `closeAt` earlier than `openAt` is **accepted** here; the ordering is checked when the assessment is published, and refused there as `PUBLISH_VALIDATION_FAILED` with a violation of `AVAILABILITY_WINDOW_INVALID`. Likewise `maxAttempts` accepts 1–10 at creation, but publishing refuses anything above 1 under the MVP rule. Both are recorded here so a client is not surprised by a publish-time refusal of a create-time-accepted field.

### GET `/api/assessments/:assessmentId`
Owner only. Returns the assessment, the draft version (if any) with questions/options/accepted answers, the latest published version metadata, and assignments.

### PATCH `/api/assessments/:assessmentId`
The draft's editable fields. Owner only; `assessments:write`; CSRF required. `200` with `data` = the assessment DTO.

```json
{ "kind": "THEORETICAL", "title": "…", "description": "…", "instructions": "…",
  "durationMinutes": 90, "openAt": "…", "closeAt": "…", "maxAttempts": 1 }
```

Only a `DRAFT` assessment may be corrected — once published the version is frozen. `type` and the class assignment are therefore **absent from this body by design**: changing either after publication would silently alter an assessment students may already have taken. The body is a `strictObject`, so sending them is a `400` rather than a no-op, and it must carry **at least one field** — `{}` is refused with `400 VALIDATION_FAILED` and the message `At least one field must be supplied`.

#### `kind` is settable **once**, and only while the assessment is a draft

`kind` is optional here and exists for exactly one situation: a row written before the column existed, whose kind is `null`. The teacher answers for those rows instead of having one guessed for them.

**The draft check comes first.** The service refuses any non-`DRAFT` assessment before it looks at `kind` at all, so a **published or archived** legacy row answers `409 ASSESSMENT_NOT_DRAFT` and is never answered — it stays `NULL` for good. Only the branch below applies once the assessment is a draft.

- `kind` **absent** → the update proceeds and the kind is untouched.
- `kind` present, stored kind is `null`, assessment is `DRAFT` → the answer is recorded. `200`.
- `kind` present, stored kind already set → **`409 ASSESSMENT_KIND_IMMUTABLE`**, message `This assessment already has a type, and it cannot be changed`. This is also what a second concurrent answer receives: the write is a compare-and-swap against `kind IS NULL`, so exactly one of two racing requests can win.
- `kind: "THEORETICAL"` on a version that already carries a Packet Tracer template → **`409 ASSESSMENT_KIND_MISMATCH`**, message `This assessment has a Packet Tracer template, so it cannot become theoretical`. The version row is read under `SELECT … FOR UPDATE`, so a template written by a transaction still in flight is waited for and then seen.

```json
{ "status": "error", "code": "ASSESSMENT_KIND_IMMUTABLE", "message": "This assessment already has a type, and it cannot be changed" }
```

The reverse pairing — answering `PRACTICAL` on a legacy row that already holds questions — is **not** refused. Questions can be removed, so that state is reachable and repairable, and the guard on question creation is what keeps it from spreading.

Other errors: `400 VALIDATION_FAILED` (bad or unknown field, or an empty body), `404 NOT_FOUND` (unknown assessment, another teacher's — deliberately indistinguishable — or a draft with no current version), `409 ASSESSMENT_NOT_DRAFT` when the assessment is not a `DRAFT`.

### DELETE `/api/assessments/:assessmentId`

Permanently removes an assessment and its versions. Owner only; `assessments:write`; CSRF required. This is the only destructive verb on this resource — **archiving is the normal end for an assessment**, and this exists for the drafts a teacher creates by mistake (a duplicate, a title typed against the wrong class) that archive cannot remove.

The mistaken-draft case is the motivating one, **not a restriction**: the only preconditions are ownership and the absence of history, so a published or archived assessment that nobody has attempted can be deleted too.

`200`:

```json
{ "status": "success", "data": { "id": "a1…", "title": "…", "versionsRemoved": 2 } }
```

**The history-protection rule.** The assessment is removed only when **no student has attempted any of its versions**. `Attempt`, `AttemptResult` and `GradeHistory` are `Restrict` into the version in the database, so this is the database's own rule and the check only reports it — with one deliberate deviation: the counts exist so that, **in the normal case**, the refusal is a structured `409` rather than a foreign-key violation surfacing as a `500`. The counts are read before the delete transaction opens, so an attempt committed inside that window still reaches the foreign key and therefore still answers `500`; the window is narrow and the data is safe either way, because the key refuses the removal.

- `409 ASSESSMENT_HAS_HISTORY` — at least one attempt, result or grade-history row exists for any version. Message: `This assessment has student attempts or results, so it cannot be deleted. Archive it instead.` **Archive instead**, or leave it in place.
- `404 NOT_FOUND` — unknown assessment, or another teacher's. The two are answered identically on purpose.
- `401` / `403` — not authenticated, not a `TEACHER`, missing `assessments:write`, or missing CSRF.

```json
{ "status": "error", "code": "ASSESSMENT_HAS_HISTORY", "message": "This assessment has student attempts or results, so it cannot be deleted. Archive it instead." }
```

**What is deliberately NOT deleted.** Nothing on disk. `PacketTracerArtifact.storageKey` is content-addressed by SHA-256, so one `.pka` file can be referenced by several versions and by the template it was built from; deleting a file because one assessment stopped referencing it would break the others. **The rows go; the artifact store is untouched.** A caller must not read a successful `DELETE` as erasure of stored artifacts.

**Every version, not only the latest.** A published-then-republished assessment has several, and all of them are removed — a version left pointing at a deleted assessment is a row nobody can reach and nobody can fix. The removal is one transaction: the assessment, its versions, and the `Restrict` children (`PacketTracerViewer`, `PacketTracerArtifact`) that must go first. Questions, options, accepted answers, class assignments and test runs cascade from the versions. The audit entry is written **after** the commit, so the trail cannot record a deletion that rolled back.

### PUT `/api/assessments/:assessmentId/draft`

> ⚠️ **Proposed, not implemented.** No `PUT` route exists for this path. The draft's editable fields are served by `PATCH /api/assessments/:assessmentId` above, which is the endpoint a client should use. The body below is kept as the Phase 0 proposal for a version-level draft replacement.

Replaces draft metadata. Body:

```json
{ "title": "Examen Réseaux", "description": "…", "instructions": "…",
  "durationMinutes": 90, "openAt": "2026-11-10T09:00:00.000Z",
  "closeAt": "2026-11-10T11:00:00.000Z", "resultsVisibility": "MANUAL",
  "appealWindowDays": 7, "maxAttempts": 1 }
```

- `409 ASSESSMENT_NOT_EDITABLE` when no draft exists (create one with `POST /api/assessments/:assessmentId/draft` — see below).
- Validation: `closeAt > openAt`; `durationMinutes` 1–600; `maxAttempts` 1 (MVP) ; `appealWindowDays` 0–60.

### POST `/api/assessments/:assessmentId/draft`

> ⚠️ **Proposed, not implemented.** No handler exists for this path. Creating a new version from the latest published content is not exposed yet.

Creates a new draft version from the latest published content (BR-4.11). `409` if a draft already exists. `201` with the new draft.

### POST `/api/assessments/:assessmentId/draft/questions`
Body (discriminated by `type`):

```json
{ "type": "MULTIPLE_CHOICE", "prompt": "Sélectionnez les protocoles de routage…",
  "points": "4.00", "position": 3,
  "gradingConfig": { "partialCredit": "PROPORTIONAL", "distractorPenalty": "SUBTRACT_PER_WRONG" },
  "options": [
    { "key": "A", "label": "OSPF", "isCorrect": true },
    { "key": "B", "label": "RIP", "isCorrect": true },
    { "key": "C", "label": "HTTP", "isCorrect": false }
  ] }
```

Command example:

```json
{ "type": "CISCO_CLI", "prompt": "Configure l'interface Gi0/1 …", "points": "4.00",
  "gradingConfig": { "matchMode": "TOKEN_GROUPS", "caseSensitive": false,
    "groups": [
      { "id": "g1", "points": 2, "anyOf": ["interface gi0/1", "int gigabitethernet0/1"] },
      { "id": "g2", "points": 1, "anyOf": ["ip address 192.168.1.1 255.255.255.0"] },
      { "id": "g3", "points": 1, "anyOf": ["no shutdown"] }
    ],
    "forbidden": [{ "id": "f1", "sequences": ["shutdown"], "penalty": 1 }] },
  "acceptedAnswers": [] }
```

Validation: `points` `> 0` and ≤ 2 decimals; per-type option/accepted-answer rules; `Σ groups[].points === points` for `TOKEN_GROUPS`; `prompt` ≤ 5 000; ≤ 200 questions per version (guard). `gradingConfig` is stored as JSON: keys the server does not know are accepted and preserved (so an existing config survives an edit untouched) but are **not** honoured by grading. `stripComments` is the known case -- it was withdrawn on 2026-12-02 and has no effect on matching (`business_rules.md` § 6.6 step 5); sending it stores it as an unknown key rather than enabling comment removal. `anyOf` strings and `forbidden` sequences/patterns are limited to **500 characters**; a violation is `400 GRADING_CONFIG_TOO_LONG` with the offending `path`. The limit applies to new or changed strings only — an existing longer value is preserved as long as it is unchanged (`business_rules.md` § 6.6).

### PATCH `/api/assessments/:assessmentId/draft/questions/:questionId`
Partial update, same validation. Draft only.

### DELETE `/api/assessments/:assessmentId/draft/questions/:questionId`
Draft only; renumbers `position`; `204`-style `200 { status:'success' }`.

### PUT `/api/assessments/:assessmentId/draft/questions/order`
Body: `{ "order": ["q1…", "q2…", "q3…"] }` — must be a permutation of the draft's question ids (`400` otherwise).

### POST `/api/assessments/:assessmentId/draft/classes`
Body: `{ "classGroupIds": ["c1…", "c2…"] }`. Classes must be owned and `ACTIVE` (`409 CLASS_ARCHIVED` otherwise).

### DELETE `/api/assessments/:assessmentId/draft/classes/:classGroupId`
Removes an assignment from the draft.

### POST `/api/assessments/:assessmentId/publish`
No body. Runs the publish validation list (`business_rules.md` § 4.2).
`200 { status:'success', data:{ version:{ versionNumber: 1, publishedAt, totalPoints } } }` or `400 PUBLISH_VALIDATION_FAILED` with:

```json
{ "status": "error", "message": "Publish validation failed",
  "data": { "errors": [
    { "code": "QUESTION_UNGRADEABLE", "questionId": "q7…", "message": "No accepted answer or token groups defined" },
    { "code": "NO_CLASS_ASSIGNED", "message": "Assign at least one class before publishing" }
  ] } }
```

**Not implemented.** This example predates the Stage 2 envelope (§ 1.4): it puts a per-item `code` inside `data.errors`. When § 5 is implemented it must either be reconciled to `{ status, code, message, errors: [{ field, message }] }` or an owner decision must record why the richer per-item form is kept. `PUBLISH_VALIDATION_FAILED` itself is **deferred — not implemented**.

### POST `/api/assessments/:assessmentId/close`
Sets `Assessment.closedAt = now()` (BR-4.15, audit-logged). `409` if not published. The published version is **not** written to: `AssessmentVersion.closeAt` keeps its own meaning and is unchanged by closure.

### POST `/api/assessments/:assessmentId/archive`
`200`; blocks new attempts; preserves everything else.

### POST `/api/assessments/:assessmentId/versions/:versionId/publish-results`
Authorization (**approved `A-1-d`, 2026-11-02; not implemented**): `authenticate` + `authorize('TEACHER')` + `requirePermission('assessments:write')` + ownership. `assessments:write` is the approved mapping; no academic route exists yet.
Publishes all graded attempts of a version (`resultsVisibility = MANUAL` only). `200` with `{ published: 18, skipped: 2 }`.

### GET `/api/assessments/:assessmentId/submissions`
Query: `status=GRADED|SUBMITTED|IN_PROGRESS|EXPIRED|VOID`, `classGroupId`, `search`, `page`, `limit`.

```json
{ "status": "success", "data": { "items": [{
  "attemptId": "t1…", "student": { "id": "s1…", "firstName": "…", "lastName": "…" },
  "status": "GRADED", "submittedAt": "2026-11-10T09:52:11.000Z",
  "score": "31.50", "maxScore": "40.00", "percentage": "78.75",
  "publishedAt": null, "openAppeals": 1, "resultRevision": 1
}], "total": 18, "page": 1, "limit": 20, "totalPages": 1 } }
```

### GET `/api/assessments/:assessmentId/attempts/:attemptId`
Teacher review: version snapshot, per-question answers, per-answer grades with breakdown, ledger timeline.

---

## 6. Student-side assessment discovery and attempts

### GET `/api/student/assessments`
Authorization: `authenticate` + `authorize('USER')` + `StudentProfile` required.
Returns assessments available to the student's active classes plus in-progress/completed ones.

```json
{ "status": "success", "data": { "items": [{
  "assessmentId": "a1…", "versionId": "v2…", "type": "EXAM",
  "title": "Examen Réseaux", "totalPoints": "40.00", "durationMinutes": 90,
  "openAt": "…", "closeAt": "…",
  "state": "AVAILABLE" | "IN_PROGRESS" | "SUBMITTED" | "RESULT_PUBLISHED" | "CLOSED",
  "attemptId": null, "resultId": null, "serverTime": "2026-11-10T09:00:00.000Z"
}], "total": 3 } }
```

### GET `/api/student/assessments/:versionId`
Returns the version content the student needs to start/resume: title, instructions, duration, `expiresAt` of an existing attempt, question list **without** correctness data, options (labels only), and a flag per question type. Never returns `isCorrect`, `gradingConfig`, or accepted answers.

**Implemented 2026-12-02.** Both endpoints are live (`backend/src/modules/academics/routes/student-assessment.routes.js`); they were documentation only before. The additions below are additive and were needed by the student UI:

- The list envelope also carries `serverTime`, so one response describes one instant. Items are ordered by **publication, newest first** — the database's own order; the UI groups by state.
- The content response also carries `state` (the same five values), `attemptId`, `remainingSeconds` and `serverTime`. `remainingSeconds` is display-only (BR-5.3): no write is ever validated against it.
- `options[]` carries `id`, `key` and `label` — the `key` is what renders "A. OSPF", and it discloses nothing. **No `isCorrect`**: it is not selected from the database at all, not merely filtered.
- `resultId` is present **only when the result is published** (BR-7.3). An unpublished result id would already tell the student a score exists.
- A version is readable when the student may start it **or** already holds an attempt on it: an `IN_PROGRESS` attempt stays readable and submittable after the window closes (§ 11), so the start-gate must not refuse a resume.
- Refusals reuse the two § 1.2 codes: `403 NOT_ENROLLED` / `ASSESSMENT_NOT_AVAILABLE`, and `404` for an unknown version.

### POST `/api/attempts`
Body: `{ "assessmentVersionId": "v2…" }`. Idempotent: returns the existing `IN_PROGRESS` attempt if present.
`201` (new) / `200` (resumed):

```json
{ "status": "success", "data": { "attempt": {
  "id": "t1…", "status": "IN_PROGRESS", "startedAt": "2026-11-10T09:03:00.000Z",
  "expiresAt": "2026-11-10T10:33:00.000Z", "revision": 4,
  "serverTime": "2026-11-10T09:20:00.000Z",
  "answers": [ { "questionId": "q1…", "selectedOptionIds": ["o2…"], "textAnswer": null } ]
} } }
```

Errors: `403 NOT_ENROLLED` / `ASSESSMENT_NOT_AVAILABLE`, `409 ALREADY_SUBMITTED`, `404` unknown version.

### GET `/api/attempts/:attemptId`
Owner (student) or owning teacher. Student view hides grading until publication. Includes `serverTime`, `expiresAt`, answers, and `remainingSeconds`.

### POST `/api/attempts/:attemptId/answers`
Authorization: `authenticate` + `authorize('USER')` + `StudentProfile` required, and the attempt must be the caller's own — a foreign attempt answers the same `404` a missing one does.
Rate limit: `autosaveLimiter` — 60 s window, 120 requests, keyed on the student **account** rather than the client address (§ 11). `createRateLimiter(60*1000, 120)` fixes the budget; its address partition would put a whole class behind one institutional NAT into a single bucket, so the account partition `attemptStartLimiter` already argues for is used instead. The numbers are the documented ones.
Body: `baseRevision` is **required** — BR-5.14 compares it with the server's revision — and every entry is **strict**: `points`, `awardedPoints`, `score`, `isCorrect` or any other field answers `400 VALIDATION_FAILED`, so no request can appear to write a mark. `textAnswer` is capped at 2 000 characters (`AUTHORING_LIMITS.ANSWER_MAX_CHARS`).

```json
{ "baseRevision": 4,
  "answers": [
    { "questionId": "q1…", "selectedOptionIds": ["o2…"] },
    { "questionId": "q5…", "textAnswer": "interface Gi0/1" }
  ] }
```

Responses:

```json
{ "status": "success", "data": {
  "revision": 5, "savedAt": "2026-11-10T09:21:04.000Z",
  "expiresAt": "2026-11-10T10:33:00.000Z", "conflict": false,
  "rejected": [] } }
```

The batch is **atomic** (BR-5.10): an unknown question id answers `400 QUESTION_NOT_IN_VERSION`, and a shape violation answers `400 VALIDATION_FAILED` with field-level `errors[]` — a text answer on a choice question, more than one selection for `SINGLE_CHOICE`/`TRUE_FALSE`, an option that does not belong to its question, the same question or option twice in one batch. In every case **nothing is written and the revision does not move**.

- `rejected` is always `[]`: the batch is all-or-nothing, so nothing is ever partially rejected. The key stays in the contract so a client can read it unconditionally.
- Saving is an upsert on `@@unique([attemptId, questionId])`, and selections are deleted before they are re-created, so a re-save replaces rather than appends. Clearing (empty `textAnswer`, empty `selectedOptionIds`) deletes the answer row (BR-5.13).
- A `baseRevision` below **or above** the stored revision is accepted and reported as `conflict: true` — BR-5.14 forbids optimistic rejection, and a client cannot be ahead of the server.
- Errors: `404 NOT_FOUND` — missing **or** foreign attempt, identical answers (this supersedes the `403` not-owner this line used to claim); `409 ALREADY_SUBMITTED` — `SUBMITTED`/`GRADED`, and also a status that changed mid-write; `409 ATTEMPT_EXPIRED` — status already `EXPIRED`; `409 ATTEMPT_NOT_SUBMITTABLE` — `VOID`, a case the contract did not cover, which reuses the submit code rather than minting one.
- **`{ finalized: true }` is not emitted.** The shared error envelope carries field-level detail only as an array — `error.middleware.js` copies `details` into `errors[]` when it is one — so an object-shaped payload has nowhere to live without changing the envelope for every route. The status and code are correct; the payload is deferred rather than faked.
- **The deadline is enforced (2026-12-03).** `ATTEMPT_SUBMIT_GRACE_SECONDS` is configured at **30** and a batch is accepted only while `now <= expiresAt + ATTEMPT_SUBMIT_GRACE_SECONDS` (BR-5.9). The bound is inclusive; an untimed attempt (`expiresAt = null`) never closes. A late batch answers `409 ATTEMPT_EXPIRED` **and the attempt is finalized first** — its saved answers are graded on demand and the attempt becomes `GRADED`, so nothing is written after the window and nothing is lost behind the refusal. The `{ finalized: true }` payload § 1.2 sketches is **not** emitted: the shared envelope only carries array-shaped `details`, so the status and code carry the state.

### POST `/api/attempts/:attemptId/submit`
Authorization: `authenticate` + `authorize('USER')` + `StudentProfile` required — the student's own act, like starting an attempt. Optional body `{ "confirm": true }`, and the body is **strict**: any other field — notably `score`, `points`, `awardedPoints` or `answers` — answers `400 VALIDATION_FAILED`, so no request can appear to submit a mark (BR-6.6). `confirm` is validated and has no behaviour attached to it yet.
`200` (first submission or idempotent repeat):

```json
{ "status": "success", "data": {
  "attemptId": "t1…", "status": "GRADED",
  "submittedAt": "2026-11-10T10:30:00.000Z",
  "alreadySubmitted": false, "result": null } }
```

`result` is **`null` until that attempt's result is published** — BR-7.3 is a confirmed rule: *"until published, student endpoints return attempt state and submission timestamp without score, percentage or per-answer correctness."* Submission never publishes (`AttemptResult.publishedAt` is written `null` on purpose), so this is the shape of every submission until `publish-results` (§ 7) exists. An earlier revision of this section showed `result` carrying `score` while `published: false`; that contradicted BR-7.3 and is superseded. Once a result is public the same response carries it:

```json
  "result": { "score": "31.50", "maxScore": "40.00", "percentage": "78.75",
              "published": true }
```

A graded attempt that already has a result is **not** an error: it answers `200` with `alreadySubmitted: true` (BR-6.5 idempotency).

Errors — verified against `academics/services/grading.service.js`, which this route calls:

- `401` `ATTEMPT_INVALID_INPUT` — the id guard rejected the attempt or student identifier (missing, blank, or longer than 64 characters). A real route reads the student from the session, so this is a guard, not a client-facing case.
- `404` `NOT_FOUND` — the attempt does not exist, **or** it belongs to another student. Both answer identically, so attempt ids cannot be probed. (This supersedes the `403` not-owner this line used to claim.)
- `409` `ATTEMPT_NOT_SUBMITTABLE` — the status is neither `IN_PROGRESS` nor `SUBMITTED` (e.g. `VOID`).
- `409` `ATTEMPT_ALREADY_FINALIZED` — the status is `GRADED` but no `AttemptResult` row exists. That state cannot be repaired by submitting again, and a second result is never written over it.
- `409` `ATTEMPT_SUBMIT_RACE` — another writer moved `Attempt.revision` between the read and the write. Nothing is persisted and the attempt is untouched, so the client re-reads and retries.
- `409` `ATTEMPT_VERSION_NOT_PUBLISHED` — the attempt's `AssessmentVersion.publishedAt` is null; grading it would score content the student never saw.
- `503` `GRADING_UNAVAILABLE` — the cover search could not decide an answer; see *Grading could not complete* below.

**`409 ATTEMPT_EXPIRED` is implemented (2026-12-03).** `ATTEMPT_SUBMIT_GRACE_SECONDS = 30`; a submission is accepted until `expiresAt + 30 s` (inclusive), and one arriving later answers `409 ATTEMPT_EXPIRED` **after** the attempt has been finalized on demand — the saved answers are graded, the attempt becomes `GRADED` with `submittedAt` left `NULL` (the student never submitted), and the result is created **unpublished**, so nothing reaches the student before the teacher publishes it. Finalization is idempotent and takes the attempt row lock plus a compare-and-set, so a save, a submit and a finalization cannot interleave. BR-5.8's sweeper is **not** implemented: an overdue attempt is finalized the first time a save or a submission touches it, and a plain read (`GET /api/attempts/:attemptId`) never mutates it. The `{ finalized: true }` payload is still not emitted — see the answers endpoint above.

Every one of these answers the standard envelope `{ "status": "error", "code", "message", "requestId" }` and carries **no** `errors[]`: none of them attaches field-level detail. `code` is the stable field to branch on; `message` is human-readable text and may be reworded. No error here returns a `score`, an `awarded` value, a `breakdown`, or the identifiers of questions that could not be graded.

#### Grading could not complete

If the cover search cannot decide an answer inside its node budget, the attempt is **not** scored. The response is:

```json
{ "status": "error", "code": "GRADING_UNAVAILABLE", "message": "...", "requestId": "..." }
```

- **`503`**, not `400`: the request is well formed and the attempt is valid; a server-side limit stopped the decision. It is the same class of answer as the existing `SERVICE_UNAVAILABLE` code.
- **Nothing is written.** The whole operation rolls back: no `AnswerGrade`, no `AttemptResult`, and no change to `Attempt.status`. The attempt remains `IN_PROGRESS`/`SUBMITTED` and stays submittable.
- **No score or grading detail is returned.** Which questions were undecidable is server-side diagnostic information and is deliberately **not** exposed; the response carries no `score`, `awarded`, `breakdown` or question identifiers. The handler logs them internally, with the attempt id and the request id of the response, before passing the error to the central handler — so the failure is diagnosable without the student being told which answers the engine gave up on.
- **Resubmitting is possible but not guaranteed.** It can succeed if the cause was transient, but the same answers may fail again. **Changing an answer can change the score**, including lowering it.

This is a failure to decide, never a zero: recording `0` would misgrade a student because of an engine limit (`business_rules.md` § 6.6 step 2a, BR-6.13).

---

## 7. Results and grading overrides

### GET `/api/results`
Student: own published results. Query: `page`, `limit`, `assessmentId`, `from`, `to`.

```json
{ "status": "success", "data": { "items": [{
  "resultId": "r1…", "attemptId": "t1…", "assessmentTitle": "Examen Réseaux",
  "type": "EXAM", "score": "31.50", "maxScore": "40.00", "percentage": "78.75",
  "publishedAt": "2026-11-12T08:00:00.000Z", "revision": 2,
  "appealWindowClosesAt": "2026-11-19T08:00:00.000Z", "openAppeals": 1
}], "total": 1, "page": 1, "limit": 20, "totalPages": 1 } }
```

### GET `/api/results/:attemptId` (student) / `GET /api/attempts/:attemptId/result` (teacher)
Student view, only after publication:

```json
{ "status": "success", "data": { "result": {
  "attemptId": "t1…", "score": "31.50", "maxScore": "40.00", "percentage": "78.75",
  "revision": 2, "publishedAt": "…",
  "questions": [
    { "questionId": "q1…", "position": 1, "type": "MULTIPLE_CHOICE", "prompt": "…",
      "points": "4.00", "awarded": "2.67", "maxPoints": "4.00",
      "selectedOptionIds": ["o1…","o2…"],
      "correctOptionIds": ["o1…","o2…","o3…"],
      "breakdownSummary": "2 of 3 correct selections", "appealable": true }
  ],
  "history": [ { "at": "2026-11-10T10:30:02.000Z", "source": "AUTO_GRADING",
                 "previousScore": null, "newScore": "31.50", "reason": null } ] } } }
```

Hidden fields before publication: `score`, `percentage`, `awarded`, `correctOptionIds`, `breakdownSummary`.
`404` if the attempt is not the student's; `403` if unpublished (return `{ state: 'NOT_PUBLISHED' }` in `data` rather than leaking a partial score).

**No score may leave the server before `publishedAt`** — not in the attempt status, the answers response, the submission response, a header, or an aggregate. The attempt response carries `state` and timestamps only; the submission response says `graded: true, visible: false`. A revised score after an appeal is marked as such (`revision > 1`, `revisedByAppeal: true`) so the student sees both the original and the revised value, never a silent replacement (BR-8.16).

**Implemented 2026-12-02 — what the implementation decided, and why.**

- **Routes that exist now:** `GET /api/assessments/:assessmentId/submissions`, `GET /api/assessments/:assessmentId/attempts/:attemptId`, `POST /api/assessments/:assessmentId/versions/:versionId/publish-results` (all `assessments:read` / `assessments:write` plus ownership, per `A-1-d`), `GET /api/results` and `GET /api/results/:attemptId` (`USER` + `StudentProfile`). Grade override, `void`, `finalize` and appeals are **not** implemented.
- **Publication body is `{ published, skipped, publishedAt }`.** § 7 sketched `{ published, skipped }`; `publishedAt` is added so a client can tell "published just now" from "nothing to publish" without a second read. A repeat call publishes `0` and answers `200` (BR-7.2 idempotency), never a conflict.
- **The `MANUAL`-only rule has no documented code.** A version whose `resultsVisibility` is `IMMEDIATE`/`AFTER_CLOSE` is refused with a generic `409 CONFLICT` rather than a minted code; a **draft** version answers `409 ASSESSMENT_NOT_EDITABLE` (the closest existing 409 in the assessment family). Both are recorded as gaps in the code catalogue, not as decisions.
- **`submissions` rows also carry `versionId` and `versionNumber`** (additive). Publication is per **version**, so the review page must know which version a row came from; without it the page would have to guess. `openAppeals` is **omitted**: appeals do not exist in this build, and a constant `0` would be a lie.
- **An unpublished student result answers `403 RESULT_NOT_PUBLISHED`.** § 7 sketched `{ state: 'NOT_PUBLISHED' }` inside `data` on a `403`; the shared envelope has no object-shaped slot (only array-shaped `details` reach `errors`), so the code carries the state and the payload is deferred — the same limitation as `{ finalized: true }` on `ATTEMPT_EXPIRED`.
- **`breakdownSummary` is always `null`.** The engine's `breakdown` array is the stored truth (BR-6.2) and is published as-is; nothing in this codebase composes the prose summary § 7 sketches, and inventing one here would be a second description of the same grade.
- **`history` is empty after auto-grading.** The grading service writes no `GradeHistory` row on initial grading, so § 7's example `AUTO_GRADING` entry has no producer yet. Recorded, not fabricated; the field carries the rows that do exist (none today, overrides and appeals later).
- **The audit row (`RESULT_PUBLISHED`) is written after the commit and only when `published > 0`.** A repeat that publishes nothing, a refused visibility mode and a rolled-back transaction all write none.

### PATCH `/api/attempts/:attemptId/answers/:answerId/grade` (teacher override)
Authorization: `authenticate` + `authorize('TEACHER')` + `requirePermission('grading:write')` + ownership. The handler locks the attempt row for the duration of the transaction (BR-6.12), so a concurrent override or appeal decision waits rather than interleaving.
Rate limit: `createRateLimiter(60*1000, 30)`.
Body: `{ "awardedPoints": "3.50", "reason": "Réponse partiellement correcte (voir commentaire)" }`.
Validation: `0 ≤ awardedPoints ≤ answer maxPoints`; `reason` 10–1 000 chars.
`200` with the updated grade, the recomputed attempt result summary and `gradeHistoryId`. `409` if the attempt is not `GRADED`.

### POST `/api/attempts/:attemptId/void` (teacher)
Body: `{ "reason": "…" }`. Sets `VOID`; excluded from statistics; reversible only by a new audited action (**[P]**: not reversible in MVP).

### POST `/api/attempts/:attemptId/finalize` (teacher)
Manually finalizes an overdue `IN_PROGRESS` attempt (same path the sweeper uses). Idempotent.

---

## 8. Appeals — `/api/appeals`

### POST `/api/appeals` (student)
Rate limit: `createRateLimiter(60*60*1000, 10)`.

**Mounted 2026-12-03.** `middlewares/appeal-write-limiter.middleware.js` builds it from the project's own factory with the store prefix `appeal-write` (the factory refuses to build without one, because two limiters sharing a key generator share a counter in production). The pair is exported once as `APPEAL_WRITE_LIMIT` — `{ windowMs: 3 600 000, max: 10 }` — and asserted against § 8/§ 11 by `appeals-rate-limit.test.js`. It runs **after** `authorize('USER')` and **before** `loadStudentProfile`, so an unauthenticated flood never spends a student's budget and a refused request costs no database work.

**Known trade-off, recorded rather than silently changed:** the factory keys on the client address, so a class behind one institutional NAT shares a bucket of ten appeals per hour. `attemptStartLimiter` and `autosaveLimiter` solved the same problem by keying on the authenticated account; re-keying **this** limiter would be inventing a different limiter than § 8 names, so the partition is left as published and the choice is flagged for the owner (see `task.md`).
Body:

```json
{ "attemptId": "t1…", "scope": "QUESTION", "answerId": "an1…",
  "message": "Selon le cours, la commande `int gi0/1` est équivalente…" }
```

`201` with the appeal. Errors: `403 APPEAL_WINDOW_CLOSED`, `409 APPEAL_ALREADY_OPEN`, `400` when `scope = QUESTION` without `answerId` (or `OVERALL` with one), `403` not the student's attempt.

### GET `/api/appeals`
Role-scoped. Student: own appeals. Teacher: appeals for own assessments.
Query: `status`, `assessmentId`, `scope`, `page`, `limit`, `sort=createdAt`.
Notification: an `IN_APP` notification is created for the teacher (existing `Notification` model).

### GET `/api/appeals/:appealId`
Returns the appeal, its attempt/result context, the disputed answer with grade breakdown, the message thread (excluding `INTERNAL` for students), and allowed actions for the caller.

**Completed 2026-12-03** — the disputed answer and the context were documented but not returned. The response now also carries:

- **`disputedAnswer`** — `{ answerId, questionId, textAnswer, selectedOptionIds (sorted), grade: { awardedPoints, maxPoints, gradingStrategy, gradingEngineVersion, breakdown, source, gradedAt } }`, or **`null`** for an `OVERALL` appeal, which disputes no single answer. `breakdown` is the engine's stored rule-level record (BR-6.2), passed through rather than re-described.
- **`attempt`** — `{ attemptId, status, submittedAt, result: { score, maxScore, percentage, revision, publishedAt, published }}`. The three numbers are mapped **only** when `publishedAt` is set: BR-8.2 makes an unpublished appeal impossible, and the serializer enforces the rule anyway so the guarantee does not rest on that precondition holding for ever.
- **Disclosure boundaries are unchanged.** A student reaches only their own appeal (`studentProfileId` predicate → the same `404` a missing one gives, asserted on this route); `INTERNAL` messages are filtered **in the query** for a student and loaded only for the owning teacher. A student therefore sees their own answer and its grade — which the published result already discloses (BR-7.4) — and no other student's data.
- **Not added:** `correctOptionIds` and per-option `isCorrect`. § 8 asks for the disputed answer and the breakdown, not the answer key; the published-result endpoint (§ 7) already serves the key to its own audience, and this route stays within what it names.

### POST `/api/appeals/:appealId/messages`
Body: `{ "body": "…", "visibility": "STUDENT_VISIBLE" | "INTERNAL" }`. `visibility = INTERNAL` is teacher-only. `409 APPEAL_NOT_DECIDABLE` in terminal states.

**Implemented 2026-12-03 (owner decisions).** `body` is **1–4 000 characters**, trimmed before the length check so a whitespace-only message is empty. `visibility` defaults to `STUDENT_VISIBLE`. Structure, so the rules are not misread:

- **Identity and side come from the session.** `authorSide` and `authorUserId` are `STUDENT`/`TEACHER` and the caller's `User` id, taken from the verified session; the body is a `strictObject`, so naming either is a `400`, not a silently ignored field.
- **A student writes `STUDENT_VISIBLE` only.** Asking for `INTERNAL` answers **`403`** rather than being downgraded — a caller must never believe it wrote something it did not.
- **The teacher may choose either** (BR-8.15). An `INTERNAL` note is excluded **in the query** for a student reader, so it is never loaded for them, let alone serialized.
- **Both sides write only while the appeal is open** — `SUBMITTED` or `UNDER_REVIEW` (BR-8.6). Every other status answers `409 APPEAL_NOT_DECIDABLE`, matching the line above.
- **The status is re-read inside the transaction, after the attempt row lock**, so a message cannot slip in behind a decision that is committing at the same moment.
- **Not audited.** Messages are conversation, not academic records: BR-0.7 and NFR-09 name publish, grade, override and appeal **decisions**. One ledger row per reply would bury the events that ledger exists to make readable.

### POST `/api/appeals/:appealId/withdraw` (student)
Only from `SUBMITTED`. `200`.

**Implemented 2026-12-03 (owner decisions).** A student act (`authorize('USER')` + `loadStudentProfile`), so a caller can only withdraw their own appeal; a foreign one is the same `404` a missing one gives.

- **`SUBMITTED` only**, which is what BR-8.6 (*"may withdraw while `SUBMITTED`"*) and the line above both say. Every other status — including `UNDER_REVIEW`, once the teacher has opened it — answers **`409 APPEAL_NOT_WITHDRAWABLE`**, a code added to § 1.2 for this behaviour.
- **`WITHDRAWN` is terminal and frees nothing.** The row is updated, never deleted, so `@@unique([attemptId, scope, answerId])` still refuses a second appeal for the same scope — the same default O-12 gives a rejected appeal, and `createAppeal` refuses it explicitly rather than relying on the constraint.
- **No decision is recorded.** `decisionMessage`, `decidedAt` and `decidedByUserId` stay `NULL`: those columns mean *a teacher decided*, and this was the student. No `GradeHistory` row is written, because no grade changed.
- **`APPEAL_WITHDRAWN` is audited after the commit**, and only for a withdrawal that actually happened — a refused or rolled-back one writes nothing.
- **A withdrawal and a decision cannot both win:** the attempt row lock plus a compare-and-set on `status = 'SUBMITTED'` mean whichever commits first leaves the other with `count === 0`, and that other is refused.

### PATCH `/api/appeals/:appealId` (teacher decision)
Body:

```json
{ "status": "ACCEPTED",
  "decisionMessage": "La commande abrégée est bien acceptée par l'équipement.",
  "adjustments": [ { "answerId": "an1…", "awardedPoints": "4.00", "reason": "Commande équivalente" } ] }
```

`adjustments` is required for `ACCEPTED` when a score changes; optional/absent for `REJECTED`.
`200` with the appeal, affected `GradeHistory` rows and the updated result summary.
Errors: `409 APPEAL_NOT_DECIDABLE` (illegal transition), `400` adjustment exceeds max points, `403` not the owning teacher.

**Implemented 2026-12-02, corrected 2026-12-03 (owner decision) — the ledger shape.**

Each adjustment updates one `AnswerGrade` and appends **one `GradeHistory` row**, so a decision with *N* adjustments writes *N* rows. All rows of one decision carry the **same** `resultRevisionAfter`, the **same** `appealId`, and therefore one `AttemptResult.revision` increment for the whole decision — not one per row. `previousPoints`/`newPoints` are the adjusted answer's award before and after; `previousScore` is the attempt total **before** the decision and `newScore` is the **final** total **after all** its adjustments, both repeated unchanged on every row of the decision (the total is computed before any ledger row is written, never as a running value). `Appeal.resolutionGradeHistoryId` names the **first** row; the rest are found through `GradeHistory.appealId`. An accepted decision with no adjustment, and a rejected decision, write **no** row at all.

**No unique constraint is placed on `GradeHistory.appealId`.** BR-8.17's earlier wording asked for one; a multi-answer decision makes several rows legitimate, and a unique index would have to reject them or force a single JSON row that loses the per-answer detail FR-I-08 requires. What BR-8.17 protects — that two decisions cannot race — is enforced instead by the `SELECT … FOR UPDATE` on the attempt plus the compare-and-set on the `Appeal` status, with `Appeal.resolutionGradeHistoryId @unique` as the durable "one decision" anchor.

`AnswerGrade.source` becomes **`APPEAL_ACCEPTED`** (the value exists in `GradeSource`); it was briefly written as `TEACHER_OVERRIDE`, which mislabelled an appeal-driven change as an override. `AttemptResult.gradingEngineVersion` is left untouched — it records the grading engine, and a human adjustment is not an engine version.

- **Routes live:** `POST /api/appeals`, `GET /api/appeals`, `GET /api/appeals/:appealId`, `PATCH /api/appeals/:appealId`. **Not implemented, and not pretended:** `POST /:appealId/messages` and `POST /:appealId/withdraw`. The thread is read from what exists — `studentMessage`, `decisionMessage` and any stored `AppealMessage` rows — and `actions.canWithdraw` is always `false` because the endpoint it would call does not exist.
- **Decision permission is `assessments:write`,** not `grading:write`: the latter is named for the § 7 override, which is not implemented, and requiring a permission that is not seeded would lock every teacher out. Ownership of the assessment is the decisive gate and the service enforces it (`404` for a foreign appeal, before any state check).
- **Refusal codes:** `APPEAL_WINDOW_CLOSED` (`403`) outside `[publishedAt, publishedAt + appealWindowDays]`; `APPEAL_ALREADY_OPEN` (`409`) while a previous appeal on the same scope is `SUBMITTED`/`UNDER_REVIEW`; a previous appeal in a **terminal** state answers a generic `409` because **O-12** (re-appeal after a decision) is open and its default is "not allowed" — the same default the schema's `@@unique([attemptId, scope, answerId])` enforces. `VOID` and ungraded attempts answer `403`; an unpublished result answers `403 RESULT_NOT_PUBLISHED`.
- **`decisionMessage` is 1–4 000 characters** (BR-8.10 names the ceiling and no floor); whitespace-only is refused. `adjustments` are accepted only with `ACCEPTED`.
- **A score change** runs in one transaction that first takes `SELECT … FOR UPDATE` on the attempt (the mechanism the `Appeal` model's own comment names, and BR-8.17's serialisation): each adjustment updates `AnswerGrade`, the attempt total is **recomputed from all grades** (never old score + delta), `AttemptResult.revision` increments, and one `GradeHistory` row per adjustment is inserted with `source = APPEAL_ACCEPTED`, the previous and new values and the new revision. `resolutionGradeHistoryId` stores the first such row; the rest are linked through `GradeHistory.appealId`. **BR-8.12 and BR-8.17 disagree** on how many rows a multi-adjustment decision produces — 8.12 says one per adjustment, 8.17 says one per decision — and the implementation follows 8.12, recording the conflict rather than silently choosing.
- **Schema gap, recorded and not fabricated:** BR-8.16 **[C]** requires `AnswerGrade.previousPoints` and `AttemptResult.previousScore` *on the row*; neither column exists. The previous values survive in `GradeHistory` (`previousPoints`/`newPoints`/`previousScore`/`newScore`), which is what the ledger exists for, and adding the two nullable decimals is a **proposed migration**, not something this slice applied.
- **`AnswerGrade.source` becomes `TEACHER_OVERRIDE`** on an adjustment: `GradeSource` has no `APPEAL_ACCEPTED` member, while `GradeHistory.source` does and carries it. `AttemptResult.gradingEngineVersion` is left untouched — it records the engine, and a human adjustment is not an engine version.
- **Audit:** `APPEAL_SUBMITTED` and `APPEAL_DECIDED` are written **after** the commit. A rolled-back filing or decision writes none; a decision that changes no score still audits, because it is a decision. The owning teacher also receives an `IN_APP` notification (UC-05) after the commit, best-effort.
- **The student result payload now carries `answerId` per question.** § 7 did not list it, but FR-I-01 (appeal a specific answer) is impossible without it: the appeal body needs an answer id and a student has no other way to obtain one. It is the student's own row and discloses nothing.

---

## 9. Dashboard — `/api/dashboard/teacher`

`GET /api/dashboard/teacher` — teacher only, `cache: no-store` from the DAL.

```json
{ "status": "success", "data": {
  "totals": { "classes": 5, "students": 148, "exercises": 22, "exams": 6,
              "draftAssessments": 3, "pendingAppeals": 4, "ungradedAttempts": 2 },
  "classes": [ { "id": "c1…", "name": "SIO 1A", "students": 32,
                 "gradedAttempts": 40, "averagePercentage": 74.2 } ],
  "recentSubmissions": [ { "attemptId": "t1…", "studentName": "Y. El Amrani",
                           "assessmentTitle": "Examen Réseaux", "submittedAt": "…",
                           "percentage": 78.75, "published": false } ],
  "pendingAppeals": [ { "appealId": "ap1…", "studentName": "…", "assessmentTitle": "…",
                        "scope": "QUESTION", "createdAt": "…" } ]
} }
```

`averagePercentage` is `null` (rendered "—") when a class has no graded attempts (BR-10.6).

**Implemented 2026-12-03 — the definitions the implementation had to fix, and the two it had to interpret.**

- **Route:** `GET /api/dashboard/teacher`, `authenticate` + `authorize('TEACHER')` + `requirePermission('assessments:read')`. **No query parameters** — § 9 documents none, and BR-10.3's "unless a teacher-only filter says otherwise" names a filter the contract never specifies; inventing one would be inventing the metric. The owner id comes from the session and every query is scoped by it, so no request field can widen the view (BR-10.1).
- **`students`** counts distinct `StudentProfile` with an `ACTIVE` enrollment in one of the teacher's **active** classes (BR-10.2). The query uses `distinct`, so a student in two of the teacher's classes counts once — the number is not a count of enrollments.
- **`classes`** is the teacher's **active** classes only. An archived class cannot hold an active enrollment, so including it would make the class count describe a different population from every other figure on the page.
- **`exercises`/`exams`** are `PUBLISHED` assessments by type; `draftAssessments` counts `DRAFT` separately, so a draft is never counted twice; `ARCHIVED` appears in neither.
- **`ungradedAttempts`** is `SUBMITTED` attempts with no result. Submission grades inside its own transaction in this build, so this is expected to be `0`; it is computed rather than hard-coded so a deferred-grading path would show up here instead of staying invisible.
- **`classes[].averagePercentage`** averages the **stored** 2-dp `percentage` of **published** results only (BR-10.3), rounds the *result* half-up to 1 dp (BR-10.7), and excludes `VOID` attempts (BR-5.7). It is `null` — not `0` — when the class has nothing to average. **Interpretation recorded:** a class with graded attempts whose results are all still unpublished also reports `null`, because BR-10.3 forbids averaging an unpublished score while BR-10.6's "zero graded attempts" is only the common case. The count (`gradedAttempts`) still moves, so the page shows that work exists without disclosing a hidden average.
- **`recentSubmissions`** — last `submittedAt` attempts, newest first, `VOID` excluded, capped at 10 (BR-10.5), each with the student name, the version snapshot's title, the score when a result exists, and the publication state.
- **`pendingAppeals` list — two interpretations.** § 9 shows the list without stating an order or a cap. It is ordered **oldest first** (a queue is worked oldest-first, and the counting rule BR-10.4 is by age-agnostic status) and capped at the same default 10 as BR-10.5. Both are choices, not contract text.
- **Number shapes.** `averagePercentage` and `recentSubmissions[].percentage` are published as **numbers**, which is the shape § 9 shows for this surface; `score`/`maxScore` stay fixed-2-dp **strings**, the repository rule for a stored decimal. `null` survives everywhere, so BR-10.6 and "not graded" never become `0`.

---

## 10. Validation summary

Every endpoint takes a Zod schema in `modules/<domain>/schemas/*.schemas.js` shaped `{ body, params, query }` and is wired with the existing `validate()` middleware.

| Endpoint family | Key validation rules |
| --- | --- |
| Classes | name length/uniqueness (normalized), code charset/length, enum status |
| Enrollments | uuid params, enum transitions, no duplicate |
| Imports | MIME + magic bytes + size + row cap (middleware/service layer), row field lengths, email syntax, resolution enum |
| Draft content | discriminated union per `QuestionType`; points > 0, ≤ 2 dp; option/correct rules; `Σ groups[].points === points`; positions unique |
| Publish | the ten preconditions in `business_rules.md` § 4.2 |
| Attempts | batch shape, question membership, option membership, text length, `baseRevision` integer |
| Grade override | `awardedPoints` bounds, mandatory reason length |
| Appeals | scope/answer consistency, message length, adjustment bounds, status transition allowlist |
| Queries | `page ≥ 1`, `limit ≤ 100` (200 for import rows), sort allowlist per endpoint |

Cross-cutting rules: unknown body keys are stripped by the schemas' explicit field lists (never spread `req.body` into Prisma); path params are always `z.string().uuid()`; enum values are never taken from unvalidated query strings.

---

## 11. Rate limiting plan (uses the existing factory)

| Limiter | Window | Max | Applies to |
| --- | --- | --- | --- |
| existing `globalApiLimiter` | 15 min | 2 000 / IP | all `/api` |
| `importLimiter` | 15 min | 10 | `POST /api/imports`, `/confirm` |
| `autosaveLimiter` | 1 min | 120 | `POST /api/attempts/:id/answers` |
| `attemptStartLimiter` | 15 min | 20 | `POST /api/attempts` |
| `appealWriteLimiter` | 1 h | 10 | `POST /api/appeals`, `/messages` |
| `gradeWriteLimiter` | 1 min | 30 | grade override, publish, decisions |

All are Redis-backed when `config.redis.required`, memory otherwise — identical semantics to existing limiters.

**Partition of the attempt limiters (added 2026-12-02).** `autosaveLimiter` (120/min) and `attemptStartLimiter` (20/15 min) are keyed on the **authenticated account** (`req.user.userId`), falling back to the hashed client address for a request with no session. The plan above states the budgets; the partition is fixed here because the default `createRateLimiter` key is the client address, and a whole class behind one institutional NAT would share one bucket — thirty students autosaving four times a minute would exhaust the 120-request budget between them mid-exam. The numbers are unchanged.

**`appealWriteLimiter` is account-keyed too (owner decision, 2026-12-03).** It guards the three appeal writes — filing, adding a message and withdrawing — at the unchanged 1 h / 10, and it keys on `req.user.userId` under its own store prefix (`rl:appeal-write:`) rather than the address the factory defaults to. A whole class behind one NAT would otherwise share ten appeals an hour. A request with no session falls back to the hashed address, so an unauthenticated flood is still bounded. **Residual risk, stated:** one account per bucket means an attacker with several accounts gets several budgets; bounding that needs a second, address-keyed limiter mounted alongside, which is a separate decision.

---

## 12. Explicitly out of contract for MVP

- No `DELETE` for classes, assessments, versions, questions of published versions, attempts, results, appeals, grade history.
- No bulk grade entry endpoint (grades are computed, not typed).
- No public/anonymous endpoints. Everything requires authentication.
- No WebSocket/SSE stream; the exam runner polls `GET /api/attempts/:id` at a low frequency (default 60 s) for server time and status reconciliation.
- No command execution endpoint of any kind.
