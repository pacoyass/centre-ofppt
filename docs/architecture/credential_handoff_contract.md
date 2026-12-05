# Credential handoff for imported students — proposed contract

**Status: PROPOSED — awaiting owner approval. No code has been written.**
**Closes:** the single `BLOCKED` row of `task.md` (Roadmap 3.7, `api_contracts.md` § 4).
**Date:** 2026-11-26.

---

## 1. Why it was blocked, and why it no longer is

`api_contracts.md` § 4 (L717–720) still says:

> **Deliberately not specified yet — do not invent:** whether the credentials are returned by the
> confirmation response or by a dedicated one-time read, that read's path, its response body, its
> error codes and its rate limit. They must be settled when roadmap item 3.7 is implemented.

Those five were open **in that section**. They are **not** open in the repository: four ratified
documents and the implemented service already answer them. The gap is a documentation defect, not a
missing decision — § 4 was never updated after items 3.5 and 3.23a were ratified.

The rule that settles almost all of it is **BR-3.23a [C]** (owner decision § 25.3):

> … the plaintext temporary password **never leaves the confirmation response** — it is hashed
> before the transaction opens, never stored on a row or a batch, and never logged.

"Never leaves the confirmation response" is not a description of an option. It **excludes** the
dedicated read that § 4 was still offering.

---

## 2. The five decisions

| # | Decision | Resolution | Evidence |
| --- | --- | --- | --- |
| 1 | Confirmation response **vs** dedicated one-time read | **Confirmation response.** No separate read endpoint exists or is added. | **BR-3.23a [C]**: the plaintext *"never leaves the confirmation response"*. § 4 L720 names `POST /api/students` as the precedent, and it does return `temporaryPassword` on its own response (`student.controller.js:45`). `importService.provisionRows` already returns `credentials` (`import.service.js:1194`). |
| 2 | Read endpoint path | **N/A — none.** | Follows from 1. BR-3.25's *"one-time credential view/download"* describes the **teacher-facing screen** (roadmap 3.8), not an endpoint: the response is the view. |
| 3 | Response body | `data.credentials[]` on the confirm response, each item `{ rowNumber, studentProfileId, studentNumber, email, temporaryPassword }`; **present only on the first confirm**. | Already the service's shape (`import.service.js:1194`, `:1243-1249`). A repeat confirm returns `confirmedResult(...)` (`:1381`) which carries **no** credentials — BR-3.25's *"exactly once"*. |
| 4 | Error codes | Already published and implemented: `409 IMPORT_BATCH_CONFIRMED` (repeat, with the same `data`), `409 IMPORT_BATCH_EXPIRED`, `409 CLASS_ARCHIVED`, `400 VALIDATION_FAILED` (unacknowledged skips), `404` (unknown or foreign batch). **No new code is introduced.** | `import.service.js:449-475`, `:1031`; `import.routes.js`; `task.md` checkpoint L32. |
| 5 | Rate limit | **`importLimiter` (10 / 15 min) on `confirm`** — the only decision that is **not** settled by a ratified document. See § 3. | Proposal, not evidence. |

### 3. The one open point — decision 5

`confirm` is the heaviest, most sensitive import call: it provisions up to `IMPORT_CHUNK_SIZE` rows
per transaction and returns plaintext credentials. Today it is bounded only by
`globalApiLimiter` (2000 / 15 min), which is a floor, not a budget.

Three options:

| | Option | Consequence |
| --- | --- | --- |
| **A** | `importLimiter` on `confirm` as well | Consistent with the upload: 10 confirms per 15 min per client. **Risk**: a teacher with more than ten batches is throttled on the operation that finishes the work. |
| **B** | Leave it on `globalApiLimiter` only | No throttling surprise; the ceiling stays 2000/15 min for a call that creates accounts. |
| **C** | A third limiter, e.g. 30 / 15 min | Between the two, but introduces a number no document publishes. |

**Recommendation: A.** Rationale: the upload and the confirm are two halves of one operation and
both create state; ten batches in fifteen minutes is already far above the documented teaching
workflow, and the limiter is per client address, not per teacher. It also keeps one published
number (`15 * 60 * 1000, 10`) rather than inventing a third.

**This needs your decision before implementation.** Option A is assumed by the plan in § 5; if you
choose B or C, step 3 changes and nothing else does.

---

## 4. The contract (as proposed)

### `POST /api/imports/:batchId/confirm`

**Auth chain** — unchanged: `authenticate` → `authorize('TEACHER')` → *(new: `importLimiter`)* →
`validate(confirmImportBatchSchema)`.

**Request**

```json
{ "acknowledgeSkipped": true }
```

Required only when `invalidRows > 0` (FR-D-11, "no silent import"). A body-less POST is accepted
when nothing was skipped.

**Response — first confirm, `200`**

```json
{ "status": "success", "data": {
  "alreadyConfirmed": false,
  "batch": {
    "id": "b1...", "status": "CONFIRMED", "confirmedAt": "2026-11-01T10:15:00.000Z",
    "createdCount": 28, "enrolledCount": 3, "skippedCount": 3, "failedCount": 0,
    "totalRows": 34, "validRows": 31, "invalidRows": 3
  },
  "failures": [],
  "credentials": [
    { "rowNumber": 2, "studentProfileId": "s1...", "studentNumber": "STU-7K4M2QC9",
      "email": "y.elamrani@ofppt.ma", "temporaryPassword": "<plaintext, shown once>" }
  ]
} }
```

**Headers — required on every confirm response that carries credentials**

```
Cache-Control: no-store
Pragma: no-cache
```

**Response — repeat confirm, `409`**

```json
{ "status": "error", "code": "IMPORT_BATCH_CONFIRMED",
  "message": "This batch has already been confirmed",
  "data": { "alreadyConfirmed": true, "batch": { "...": "stored counts" }, "failures": [] } }
```

**No `credentials` field.** The plaintext is not re-derivable: it is never stored.

---

## 5. Implementation plan (no code written)

| # | File | Change |
| --- | --- | --- |
| 1 | `backend/src/modules/academics/controllers/import.controller.js` | `confirmBatch`: `res.set('Cache-Control', 'no-store')` (and `Pragma`) **before** either response; the `credentials` array is already returned by the service and already forwarded unchanged — no reshaping |
| 2 | `backend/src/modules/academics/routes/import.routes.js` | add `importLimiter` to the `confirm` route only (**if decision 5 = A**) |
| 3 | `backend/src/modules/academics/__tests__/import-routes.test.js` | assert `Cache-Control: no-store` on **both** the `200` and the `409`; assert `credentials` is forwarded on the first confirm and **absent** on the repeat; assert `importLimiter` is on the confirm chain |
| 4 | `backend/src/__tests__/import-limiter.test.js` | unchanged (it already covers the limiter itself) |
| 5 | `docs/architecture/api_contracts.md` § 4 L717–720 | replace "not yet specified" with the contract above — **only after the owner approves**, and as a separate documentation change |

### Order

1. Decide **5** (A / B / C).
2. Write the `no-store` header (file 1) + its tests (file 3).
3. Add the limiter if A (file 2) + its test (file 3).
4. Run the backend suite and lint.
5. Only then update `api_contracts.md` (file 5), as a documentation-only change.

### Verification

- `Cache-Control: no-store` asserted on the wire, not in source.
- Credentials present on first confirm, absent on the repeat — asserted behaviourally.
- The existing 58 route tests must stay green.
- Full suite baseline: **1931 passed / 7 skipped / 0 failed**, lint **200 files**.

---

## 6. Defects found while settling this (not fixed — reported)

### 6.1 🔴 `Cache-Control: no-store` exists **nowhere** in the backend

`BR-3.25a [C]` says the view must carry *"the same `Cache-Control: no-store` treatment the project
already applies to one-time secrets"*. It does not: a repository-wide search finds **zero**
occurrences outside tests.

Concretely today:

- `POST /api/imports/:batchId/confirm` returns `data.credentials[].temporaryPassword` with **no**
  `no-store` — shipped in Turn 624 when the route was added.
- `POST /api/students` returns `temporaryPassword` with **no** `no-store` — pre-existing
  (`student.controller.js:36-48`).

So the rule is documented, ratified, and unimplemented on **both** one-time-secret responses. The
import one is in scope for this contract (§ 5, file 1). The student one is **out of Roadmap 3.7**
and is reported, not fixed.

### 6.2 🟡 "Exactly once" means unrecoverable, by design

If the first confirm response is lost in transit, the plaintext credentials are gone: the service
stores only the hash, a repeat confirm returns `409` without `credentials`, and the reset-link
workflow is **refused on this path** (`O-7`). The only recovery is a new import of the remaining
rows, which creates new accounts.

This follows from the ratified rules rather than contradicting them, but it is a consequence worth
recording explicitly before a teacher meets it: **the credentials view is not retryable**.

### 6.3 🟡 `O-7` is an overloaded identifier

`business_rules.md:565` uses `O-7` for *credential delivery*; `phase_0_2_3_owner_decisions.md`
uses `O-7` for `T3` (exam duration, deferred). Both are in force and neither can be renamed without
touching ratified documents. This contract resolves them by context (credential delivery) and adds
no new identifier.

---

## 7. What approval would mean

Approving this document approves **decision 5 only** — every other point is already ratified
elsewhere. Implementation then touches **two backend files and one test file**, and adds **no new
route, no new error code, and no new number** beyond the limiter choice.