import { STUDENT_EMAIL_MAX } from '../schemas/student.schemas.js';

/**
 * Import row validation for the class-list import (roadmap item 3.4, Phase 3).
 *
 * Scope: a pure module. It performs no I/O of its own, opens no database connection, knows nothing
 * about HTTP and never persists anything. The one database read it needs (does this email already
 * belong to a user?) is injected as a port, so the decision logic is unit-testable without a
 * database and without mocks of Prisma's query builder.
 *
 * Implemented here (roadmap item 3.4 — field validation, email normalisation, duplicate detection,
 * resolution defaults, and the existing-user email refusal):
 *
 * - **Required fields** (BR-3.14): `firstName`, `lastName` and `email` must be present and non-blank.
 *   `studentNumber` is never an import field — no imported value is ever adopted as a number
 *   (BR-3.14, DEC-4) — and is used only as a lookup key, matched exclusively against an existing
 *   committed `studentNumberNormalized` after the DEC-2 normalisation.
 * - **Email** (BR-3.15): trimmed, lowercased, matched against a conservative pattern and capped at
 *   254 characters.
 * - **The existing-user email conflict** (BR-3.18a **[C]**, owner-ratified 2026-11-06 — `O-5`, option
 *   1): a row whose email is already owned by **any** existing `User` is invalid. The existing account
 *   is **never** updated, reused, merged or linked, `SKIP` is its only legal resolution (BR-3.17,
 *   § 21), and the conflict takes precedence over duplicate classification for the row's primary error
 *   (§ 22.3). BR-3.18's privileged-account hard stop holds by construction: because the conflict
 *   covers **every** account, an `ADMIN`/`SUPERADMIN`/`TEACHER` owner is necessarily refused, and this
 *   module deliberately does **not** distinguish that case (`PRIVILEGED_EMAIL_CONFLICT` is withdrawn,
 *   § 20.2).
 * - **Duplicate classification** (BR-3.16): `IN_FILE` (the same normalized email or student number
 *   appearing earlier in the same batch), then the single non-email profile match, which is
 *   `ALREADY_ENROLLED` when that profile is already `ACTIVE` in the target class and
 *   `EXISTING_STUDENT` when it is not (owner decision 2026-11-07, § 23.2).
 * - **Default resolutions** (BR-3.17): `IN_FILE` → `SKIP`; `ALREADY_ENROLLED` → `SKIP`;
 *   `EXISTING_STUDENT` → `ENROLL_EXISTING` only when the row's name agrees with the matched profile's
 *   under the DEC-10 comparison (both names, after trim + internal-whitespace collapse + lowercase —
 *   owner decision 2026-11-07, § 23.3). A name disagreement, and a row with no duplicate at all,
 *   carries **no** default: it stays `PENDING`.
 * - BR-3.19 **[C]**: the result is inert data for `ImportRow.validationErrors`,
 *   `duplicateKind`, `existingStudentProfileId` and `resolution`; it creates no user, profile or
 *   enrolment, and mutates nothing.
 *
 * The lookup is deliberately unfiltered. `User.email` is a single-column unique index
 * (`schema.prisma`), so `{ email }` is the whole predicate: no `isActive`, `roleAssignment`,
 * `deletedAt` or `profile` filter exists to add, and this module takes no role or status into its
 * result. An inactive, soft-deleted, teacher or superadmin owner is therefore indistinguishable from
 * an active student owner — by construction, not by convention.
 *
 * Concurrency: a pre-check cannot be atomic with the later write, so a unique-constraint violation
 * raised while persisting must produce **the same** row outcome. `isEmailConflictViolation` recognises
 * that violation (mirroring the project's existing detection in `student.service.js`) and
 * `emailConflictValidationError` produces the identical payload, so the two paths cannot drift.
 * The database guarantee itself is the unchanged `users.email` unique index; this module neither
 * weakens it nor replaces it.
 *
 * Deliberately not decided, and therefore not emitted — no new code, enum value, counter or
 * disclosure is invented to fill them:
 * - **The `duplicateKind` value of an email-conflict row.** § 22.2 and § 22.4 leave it undecided, so a
 *   refused row is not classified at all: `duplicateKind` stays `null` and no profile is looked up
 *   for it. Whether such a row should instead carry `ALREADY_ENROLLED` remains an open owner question.
 * - **Secondary `IN_FILE` reporting alongside a conflict** (§ 22.3): in-file duplicate information is
 *   not emitted for a conflict row, and `DUPLICATE_IN_FILE` remains an unpublished preview flag.
 * - **Batch counters.** The derivation of `invalidRows` is the open item § 22.4 records, so this
 *   module returns per-row results only and derives no count.
 * - **The `resolution` field-message string** for the illegal-resolution refusal (§ 22.4 item 1): the
 *   mechanism is the existing `400 VALIDATION_FAILED` with a `resolution` entry, but its wording is
 *   unpublished, so this module exposes the legality predicate only and mints no message.
 */

/** The `ImportRow` column the conflict belongs to. */
export const EMAIL_CONFLICT_FIELD = 'email';

/**
 * Published code for "the email already belongs to a user" (`api_contracts.md` § 1.2, 409), reused
 * here so the import row speaks the project's existing vocabulary instead of inventing a code.
 */
export const EMAIL_CONFLICT_CODE = 'STUDENT_EMAIL_TAKEN';

/** Deliberately generic: it states the conflict and nothing about the owning account. */
export const EMAIL_CONFLICT_MESSAGE = 'A user with this email already exists';

/**
 * Normalise an email the way the rest of the project does before any comparison or write.
 *
 * @param {unknown} value raw cell value from a parsed row.
 * @returns {string|null} trimmed lowercase address, or `null` when there is no address.
 */
export function normalizeImportEmail(value) {
  if (value === null || value === undefined) return null;
  const normalized = String(value).trim().toLowerCase();
  return normalized === '' ? null : normalized;
}

/**
 * Build the `validationErrors` entry for this conflict.
 *
 * A fresh frozen object per call, so a row cannot share mutable state with another row.
 *
 * @returns {{field: string, code: string, message: string}}
 */
export function emailConflictValidationError() {
  return Object.freeze({
    field: EMAIL_CONFLICT_FIELD,
    code: EMAIL_CONFLICT_CODE,
    message: EMAIL_CONFLICT_MESSAGE,
  });
}

/**
 * Is this Prisma error a unique-constraint violation on the email column?
 *
 * Mirrors the detection already used by `student.service.js` (`meta.target` joined and probed for
 * `email`), which covers both the array form (`['email']`) and a named constraint. Any other
 * `P2002` — or any other error — is not treated as an email conflict: it must surface as itself
 * rather than be relabelled.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isEmailConflictViolation(error) {
  if (error?.code !== 'P2002') return false;
  const target = error?.meta?.target;
  const columns = Array.isArray(target)
    ? target.join(',')
    : String(target ?? '');
  return columns.includes(EMAIL_CONFLICT_FIELD);
}

/**
 * Decide whether a parsed row's email is already owned by an existing user.
 *
 * @param {unknown} rawEmail the row's email cell, before normalisation.
 * @param {{findUserByEmail: (where: {email: string}) => Promise<unknown>}} ports
 *   `findUserByEmail` receives the exact Prisma `where` clause, so the caller can hand it straight to
 *   `prisma.user.findUnique({ where, select: { id: true } })`. It must not filter by role, status or
 *   soft deletion, and it must select only what it needs — this module discards the value entirely.
 * @returns {Promise<{email: string|null, validationError: {field: string, code: string, message: string}|null}>}
 *   `validationError` is `null` when the row may proceed. A row with no email is never a conflict.
 * @throws {TypeError} when the port is missing — a wiring mistake must not silently pass every row.
 */
export async function checkExistingUserEmailConflict(
  rawEmail,
  { findUserByEmail } = {},
) {
  if (typeof findUserByEmail !== 'function') {
    throw new TypeError(
      'checkExistingUserEmailConflict requires a findUserByEmail port',
    );
  }

  const email = normalizeImportEmail(rawEmail);
  if (email === null) return { email: null, validationError: null };

  const existingUser = await findUserByEmail({ email });

  return {
    email,
    validationError: existingUser ? emailConflictValidationError() : null,
  };
}

/* ---------------------------------------------------------------------------------------------- */
/* Item 3.4 — field validation, duplicate classification and default resolutions (BR-3.14–BR-3.17) */
/* ---------------------------------------------------------------------------------------------- */

/** Required import fields, in the order their errors are reported (BR-3.14). */
export const REQUIRED_IMPORT_FIELDS = Object.freeze([
  'firstName',
  'lastName',
  'email',
]);

/** The only legal resolution for an email-conflict row (BR-3.17, owner decisions § 21). */
export const EMAIL_CONFLICT_RESOLUTION = 'SKIP';

/**
 * The conservative email pattern the profile schema applies (`student.schemas.js`, its private
 * `EMAIL_PATTERN`). Kept identical on purpose: an imported address must satisfy the same rule as an
 * address typed into the student form (BR-3.15), and that module does not export the pattern.
 */
const IMPORT_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

/** A cell that is present but blank is absent: `''`, `'   '`, `null` and `undefined` all mean none. */
function trimmedOrNull(value) {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * DEC-2 normalisation of a student number: trim, collapse internal whitespace, uppercase.
 *
 * A local copy of `student.service.js#normalizeStudentNumber`, which lives in a module that imports
 * the Prisma client and therefore cannot be imported here. The rule is DEC-2's, and
 * `import-validator.test.js` asserts its behaviour directly against the rule.
 *
 * @param {unknown} value raw cell value.
 * @returns {string|null} the normalised lookup key, or `null` when there is no number.
 */
export function normalizeImportStudentNumber(value) {
  const normalized = trimmedOrNull(value);
  if (normalized === null) return null;
  return normalized.replace(/\s+/gu, ' ').toUpperCase();
}

/**
 * The DEC-10 comparison normalisation for a person's name (owner decision 2026-11-07, § 23.3):
 * trim, collapse internal whitespace, lowercase.
 *
 * Deliberately narrower than a general "name equality": accents, punctuation and token order are not
 * folded, so any of those differences still counts as a disagreement and leaves the row needing
 * manual resolution.
 *
 * @param {unknown} value raw cell or profile name.
 * @returns {string|null} the comparison form, or `null` when there is no name.
 */
export function normalizeImportName(value) {
  const normalized = trimmedOrNull(value);
  if (normalized === null) return null;
  return normalized.replace(/\s+/gu, ' ').toLowerCase();
}

/**
 * BR-3.15's remaining clauses: a present email must be well formed and within the length cap.
 *
 * @param {string|null} email already normalised.
 * @returns {boolean}
 */
function isWellFormedEmail(email) {
  return (
    email !== null &&
    email.length <= STUDENT_EMAIL_MAX &&
    IMPORT_EMAIL_PATTERN.test(email)
  );
}

/**
 * Required-field and email validation (BR-3.14, BR-3.15).
 *
 * `studentNumber` has no presence requirement: it is a lookup key, not an import field (BR-3.14).
 * Field entries are `{field, message}` with no `code`, matching the accepted parser's own row-level
 * errors (`csv-parser.js`); the only coded row error published for this flow is the email conflict.
 *
 * @returns {Array<{field: string, message: string}>}
 */
function collectFieldErrors({ firstName, lastName, email }) {
  const errors = [];
  if (firstName === null) {
    errors.push({ field: 'firstName', message: 'First name is required.' });
  }
  if (lastName === null) {
    errors.push({ field: 'lastName', message: 'Last name is required.' });
  }
  if (email === null) {
    errors.push({ field: 'email', message: 'Email is required.' });
  } else if (email.length > STUDENT_EMAIL_MAX) {
    errors.push({
      field: 'email',
      message: `Email must be at most ${STUDENT_EMAIL_MAX} characters.`,
    });
  } else if (!IMPORT_EMAIL_PATTERN.test(email)) {
    errors.push({
      field: 'email',
      message: 'Email is not a valid email address.',
    });
  }
  return errors;
}

/**
 * Accept either a parsed parser row (`{rowNumber, values, ...}`) or a flat candidate-row object.
 *
 * @param {unknown} row
 * @returns {object} the object holding the four candidate fields.
 */
function readRowSource(row) {
  if (row === null || typeof row !== 'object') return {};
  const values = row.values;
  return values !== null && typeof values === 'object' ? values : row;
}

/**
 * BR-3.16 detection 1: does the same normalized email or student number appear earlier in the batch?
 *
 * Comparison is between normalised values only, and a blank/absent value never matches.
 *
 * @param {{email: string|null, studentNumber: string|null}} values normalised row fields.
 * @param {unknown[]} earlierRows rows that appeared before this one.
 * @returns {boolean}
 */
function isEarlierDuplicate(values, earlierRows) {
  if (!Array.isArray(earlierRows) || earlierRows.length === 0) return false;
  const email = values.email;
  const studentNumber = normalizeImportStudentNumber(values.studentNumber);
  if (email === null && studentNumber === null) return false;

  return earlierRows.some((peer) => {
    const peerValues = readRowSource(peer);
    if (email !== null && normalizeImportEmail(peerValues.email) === email) {
      return true;
    }
    return (
      studentNumber !== null &&
      normalizeImportStudentNumber(peerValues.studentNumber) === studentNumber
    );
  });
}

/**
 * The DEC-10 "the name agrees" test (BR-3.16/BR-3.17, owner decision § 23.3).
 *
 * Both names are compared in their normalised form and both must agree. The number clause of DEC-10 is
 * satisfied by construction — the row matched because its DEC-2-normalised number equals the
 * profile's committed `studentNumberNormalized` — so no second number comparison is made here.
 *
 * @returns {boolean}
 */
function namesAgree(values, profile) {
  const firstName = normalizeImportName(values.firstName);
  const lastName = normalizeImportName(values.lastName);
  const profileFirstName = normalizeImportName(profile?.firstName);
  const profileLastName = normalizeImportName(profile?.lastName);
  if (
    firstName === null ||
    lastName === null ||
    profileFirstName === null ||
    profileLastName === null
  ) {
    return false;
  }
  return firstName === profileFirstName && lastName === profileLastName;
}

/**
 * Fail loudly on a wiring mistake instead of silently passing or misclassifying rows.
 *
 * @param {{classGroupId: string, findUserByEmail: unknown, findProfileByStudentNumber: unknown,
 *   findActiveEnrollment: unknown}} wiring
 */
function assertWiring({
  classGroupId,
  findUserByEmail,
  findProfileByStudentNumber,
  findActiveEnrollment,
}) {
  const ports = [
    ['findUserByEmail', findUserByEmail],
    ['findProfileByStudentNumber', findProfileByStudentNumber],
    ['findActiveEnrollment', findActiveEnrollment],
  ];
  for (const [name, port] of ports) {
    if (typeof port !== 'function') {
      throw new TypeError(`validateImportRow requires a ${name} port`);
    }
  }
  if (typeof classGroupId !== 'string' || classGroupId === '') {
    throw new TypeError('validateImportRow requires a classGroupId');
  }
}

/**
 * Validate one import row: fields, the existing-user email conflict, duplicate classification and the
 * default resolution. Pure apart from the three injected read ports; writes nothing and reveals no
 * role, status or privilege.
 *
 * @param {{rowNumber?: number, values?: object, firstName?: unknown, lastName?: unknown,
 *   email?: unknown, studentNumber?: unknown}} row a parsed parser row (its `values`) or a flat row.
 * @param {{classGroupId: string, earlierRows?: unknown[],
 *   findUserByEmail: (where: {email: string}) => Promise<unknown>,
 *   findProfileByStudentNumber: (where: {studentNumberNormalized: string}) => Promise<unknown>,
 *   findActiveEnrollment: (where: {studentProfileId: string, classGroupId: string})
 *     => Promise<unknown>}} options
 *   `classGroupId` is the batch's target class — the class the `ALREADY_ENROLLED` test is scoped to.
 *   `earlierRows` are the rows that appeared **before** this one in the same batch; only those are
 *   in-file duplicate candidates (BR-3.16). `findProfileByStudentNumber` receives the exact Prisma
 *   `where` clause for a committed `StudentProfile.studentNumberNormalized`; teacher/class scoping the
 *   caller needs belongs in that port. `findActiveEnrollment` must return a truthy value only when the
 *   matched profile is already `ACTIVE` in `classGroupId`.
 * @returns {Promise<{rowNumber: number|null, values: {firstName: string|null, lastName: string|null,
 *   email: string|null, studentNumber: string|null}, validationErrors: Array<object>,
 *   emailConflict: boolean, duplicateKind: string|null, existingStudentProfileId: string|null,
 *   resolution: string}>}
 *   `values.studentNumber` is trimmed, not uppercased: the normalised form is a lookup key and is never
 *   persisted (DEC-4). `duplicateKind` is `null` when the row was not classified — it is invalid, or it
 *   is an email-conflict row whose duplicate kind is the undecided value § 22.2 records.
 */
export async function validateImportRow(row, options = {}) {
  const {
    classGroupId,
    earlierRows = [],
    findUserByEmail,
    findProfileByStudentNumber,
    findActiveEnrollment,
  } = options;
  assertWiring({
    classGroupId,
    findUserByEmail,
    findProfileByStudentNumber,
    findActiveEnrollment,
  });

  const source = readRowSource(row);
  const email = normalizeImportEmail(source.email);
  const values = {
    firstName: trimmedOrNull(source.firstName),
    lastName: trimmedOrNull(source.lastName),
    email,
    studentNumber: trimmedOrNull(source.studentNumber),
  };

  const validationErrors = collectFieldErrors(values);
  let emailConflict = false;

  // The conflict test needs a well-formed address to look up; an address that fails BR-3.15 is already
  // invalid on its own, so it is never probed. The lookup is unfiltered by design.
  if (isWellFormedEmail(email)) {
    const { validationError } = await checkExistingUserEmailConflict(email, {
      findUserByEmail,
    });
    if (validationError !== null) {
      validationErrors.push(validationError);
      emailConflict = true;
    }
  }

  const result = {
    rowNumber: row?.rowNumber ?? null,
    values,
    validationErrors,
    emailConflict,
    duplicateKind: null,
    existingStudentProfileId: null,
    resolution: 'PENDING',
  };

  // BR-3.19/BR-3.20: an invalid row is never persisted as a student and blocks nothing, so it is not
  // classified as a duplicate and carries no default resolution — `PENDING` is the column default, not
  // a decision made here. § 22.3: for a conflict row this also means no in-file information is emitted.
  if (validationErrors.length > 0) return result;

  if (isEarlierDuplicate(values, earlierRows)) {
    result.duplicateKind = 'IN_FILE';
    result.resolution = 'SKIP';
    return result;
  }

  const studentNumberNormalized = normalizeImportStudentNumber(
    values.studentNumber,
  );
  if (studentNumberNormalized === null) {
    result.duplicateKind = 'NONE';
    return result;
  }

  const profile = await findProfileByStudentNumber({ studentNumberNormalized });
  if (profile === null || profile === undefined) {
    result.duplicateKind = 'NONE';
    return result;
  }

  result.existingStudentProfileId = profile.id ?? null;

  const activeEnrollment = await findActiveEnrollment({
    studentProfileId: profile.id,
    classGroupId,
  });
  if (activeEnrollment) {
    result.duplicateKind = 'ALREADY_ENROLLED';
    result.resolution = 'SKIP';
    return result;
  }

  result.duplicateKind = 'EXISTING_STUDENT';
  result.resolution = namesAgree(values, profile)
    ? 'ENROLL_EXISTING'
    : 'PENDING';
  return result;
}

/**
 * Validate a batch in order, so each row's in-file duplicate check sees exactly the rows above it.
 *
 * No counters are derived: the derivation of `invalidRows` is the open item `phase_0_2_3_owner_decisions.md`
 * § 22.4 records, so the caller (roadmap item 3.5) owns them.
 *
 * @param {unknown[]} rows parsed rows in file order.
 * @param {object} options as `validateImportRow`, minus `earlierRows`.
 * @returns {Promise<{rows: object[]}>} one result per input row, same order.
 */
export async function validateImportRows(rows, options = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const results = [];
  for (let index = 0; index < list.length; index += 1) {
    results.push(
      await validateImportRow(list[index], {
        ...options,
        earlierRows: list.slice(0, index),
      }),
    );
  }
  return { rows: results };
}

/**
 * Is this row refused because its email is already owned? Significant because such a row is `SKIP`-only.
 *
 * @param {{validationErrors?: Array<object>}} row a `validateImportRow` result (or any row carrying
 *   `validationErrors`).
 * @returns {boolean}
 */
export function isEmailConflictRow(row) {
  if (!Array.isArray(row?.validationErrors)) return false;
  return row.validationErrors.some(
    (entry) =>
      entry?.field === EMAIL_CONFLICT_FIELD &&
      entry?.code === EMAIL_CONFLICT_CODE,
  );
}

/**
 * § 22.1: for an email-conflict row, `SKIP` is the only legal resolution — `CREATE`, `ENROLL_EXISTING`,
 * `UPDATE_EXISTING` and `PENDING` are all refused, through the platform's existing
 * `400 VALIDATION_FAILED` mechanism (whose `resolution` message is not this module's to mint).
 *
 * The rest of BR-3.17's menu is the service layer's, so this predicate restricts only what is ratified:
 * it returns `true` for every row that is not an email conflict.
 *
 * @param {{validationErrors?: Array<object>}} row
 * @param {unknown} resolution the submitted resolution.
 * @returns {boolean}
 */
export function isResolutionLegalForRow(row, resolution) {
  if (!isEmailConflictRow(row)) return true;
  return resolution === EMAIL_CONFLICT_RESOLUTION;
}
