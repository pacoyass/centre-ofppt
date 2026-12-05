import { toServerTimeIso } from '../../../core/utils/serialize.js';
import {
  isPlaceholderEmail,
  ROSTER_AVERAGE_NO_DATA,
} from '../services/student.service.js';

/**
 * Student response shaping — `api_contracts.md` § 3 (Students).
 *
 * The serializer is the only place a `StudentProfile` row becomes JSON, and it
 * is an explicit allow-list rather than a spread of the row. That is the
 * mechanism behind two hard requirements:
 *
 * - `temporaryPasswordHash` (`users`) is **never** emitted. It is not a field of
 *   `StudentProfile` at all, but the allow-list means a future `include` can
 *   never leak it by accident either — no read endpoint may return it, and the
 *   only place the *plaintext* credential appears is the single creation
 *   response assembled by `StudentController.createStudent`.
 * - `studentNumberNormalized` (BR-2.12) and `userId` are private keys. The
 *   normalized form exists only for case-insensitive uniqueness and search, and
 *   the owning user id carries nothing a client can act on.
 *
 * Dates go through `toServerTimeIso` so every instant is the same UTC ISO-8601
 * string the rest of the API publishes.
 */

/**
 * @param {object|null|undefined} profile `StudentProfile`, optionally with
 *   `user` included for the account email
 * @returns {object|null}
 */
export function toStudentSummaryDTO(profile) {
  if (!profile) return null;

  const accountEmail = profile.user?.email ?? null;

  return {
    id: profile.id,
    studentNumber: profile.studentNumber,
    firstName: profile.firstName,
    lastName: profile.lastName,
    notes: profile.notes ?? null,
    // A student created without an address carries a synthetic placeholder in
    // `users.email` purely to satisfy the NOT NULL UNIQUE column (owner
    // decision, 2026-11-05). It is not a contact address and must never be
    // presented as one, so it is reported as `null`. `requiresEmailAtSetup`
    // in the creation response is what tells the teacher an address is still
    // owed; any future read endpoint must derive it the same way.
    email: isPlaceholderEmail(accountEmail) ? null : accountEmail,
    createdAt: toServerTimeIso(profile.createdAt ?? null),
    updatedAt: toServerTimeIso(profile.updatedAt ?? null),
  };
}

/**
 * The `Enrollment` created alongside the profile (BR-2.14). Only the fields a
 * caller can act on: the class it targets, its lifecycle state and the two
 * instants. `createdByUserId` is the acting teacher and is not emitted.
 *
 * @param {object|null|undefined} enrollment
 * @returns {object|null}
 */
export function toEnrollmentSummaryDTO(enrollment) {
  if (!enrollment) return null;

  return {
    id: enrollment.id,
    studentProfileId: enrollment.studentProfileId,
    classGroupId: enrollment.classGroupId,
    status: enrollment.status,
    enrolledAt: toServerTimeIso(enrollment.enrolledAt ?? null),
    endedAt: toServerTimeIso(enrollment.endedAt ?? null),
  };
}

/**
 * The student-detail payload — `api_contracts.md`:484.
 *
 * The contract names three parts — the profile, its enrollments and a summary of
 * "attempts, average, open appeals" — and this envelope is exactly those three.
 * It composes the two DTOs above rather than redeclaring their fields, so the
 * profile can never be published in two different shapes and the enrollments stay
 * identical to the ones the creation response returns.
 *
 * The `enrollments` it receives are already ownership-scoped by
 * `loadOwnedStudent`, so this function cannot widen the caller's view: it maps
 * whatever it is given and never fetches.
 *
 * `attempts` and `average` describe the **same** population (graded, published
 * attempts) and `openAppeals` counts `SUBMITTED`/`UNDER_REVIEW` (BR-10.3,
 * BR-10.4). The `"—"` sentinel is the roster's own no-data value from BR-10.6, so
 * "nothing graded yet" reads the same on both surfaces.
 *
 * @param {{ profile?: object, enrollments?: object[], summary?: object }} [detail]
 * @returns {{ student: object|null, enrollments: object[], summary: object }}
 */
export function toStudentDetailDTO(detail = {}) {
  const summary = detail.summary ?? {};

  return {
    student: toStudentSummaryDTO(detail.profile),
    enrollments: (detail.enrollments ?? []).map(toEnrollmentSummaryDTO),
    summary: {
      attempts: summary.attempts ?? 0,
      average: summary.average ?? ROSTER_AVERAGE_NO_DATA,
      openAppeals: summary.openAppeals ?? 0,
    },
  };
}

/**
 * One roster row — `api_contracts.md`:140-145.
 *
 * The shape is a *projection*, not the stored row: it flattens the enrollment
 * and its profile into the single object the contract publishes. `enrollmentId`
 * and `studentProfileId` are both present because the caller needs the former
 * to later change the enrollment and the latter to open the student.
 *
 * `gradedAttempts` / `average` are computed by `StudentService.listClassRoster`
 * (BR-10.3, BR-10.6, BR-10.7). A row that reaches the serializer without them
 * reports `0` and `"—"` rather than `undefined`, so the response shape and its
 * nullable/sentinel values stay stable.
 *
 * @param {object|null|undefined} enrollment `Enrollment` with `studentProfile`
 *   (and that profile's `user`) selected
 * @returns {object|null}
 */
export function toRosterStudentDTO(enrollment) {
  if (!enrollment) return null;

  const profile = enrollment.studentProfile ?? {};
  const accountEmail = profile.user?.email ?? null;

  return {
    enrollmentId: enrollment.id,
    studentProfileId: enrollment.studentProfileId,
    firstName: profile.firstName ?? null,
    lastName: profile.lastName ?? null,
    // The same rule as `toStudentSummaryDTO`: a synthetic `.invalid` address is
    // not a contact address and must never be presented as one, so it is
    // reported as absent rather than echoed back.
    email: isPlaceholderEmail(accountEmail) ? null : accountEmail,
    studentNumber: profile.studentNumber ?? null,
    status: enrollment.status,
    enrolledAt: toServerTimeIso(enrollment.enrolledAt ?? null),
    gradedAttempts: enrollment.gradedAttempts ?? 0,
    average: enrollment.average ?? ROSTER_AVERAGE_NO_DATA,
  };
}

/**
 * Paginated roster envelope, matching `toClassListDTO` and the notification
 * list: `{ items, total, page, limit, totalPages }`.
 *
 * @param {{ items?: object[], total?: number, page?: number, limit?: number }} page
 * @returns {object}
 */
export function toClassRosterDTO(page = {}) {
  const total = page.total ?? 0;
  const limit = page.limit ?? 0;
  const currentPage = page.page ?? 1;

  return {
    items: (page.items ?? []).map(toRosterStudentDTO),
    total,
    page: currentPage,
    limit,
    totalPages: limit > 0 ? Math.ceil(total / limit) : 0,
  };
}

/**
 * One row of `GET /api/students` — the teacher's global student list.
 *
 * Two differences from `toRosterStudentDTO`, both deliberate:
 *
 *   - the subject is a `StudentProfile`, not an `Enrollment`, because a student
 *     enrolled in several owned classes must appear **once**. The roster's
 *     `enrollmentId` therefore has no meaning here and is not emitted;
 *   - `notes` is omitted. `toStudentSummaryDTO` carries it, but a list row is
 *     read at a glance and free-text notes do not belong in that scan. The
 *     detail endpoint remains the place to read them.
 *
 * `gradedAttempts` and `average` are also omitted: they are per-enrollment
 * figures, and this row spans several enrolments. Reporting one would require
 * picking an arbitrary class.
 *
 * @param {object|null|undefined} profile
 * @returns {object|null}
 */
export function toStudentListEntryDTO(profile) {
  if (!profile) return null;

  const accountEmail = profile.user?.email ?? null;

  return {
    studentProfileId: profile.id,
    studentNumber: profile.studentNumber ?? null,
    firstName: profile.firstName ?? null,
    lastName: profile.lastName ?? null,
    // The same rule as every other student read: a synthetic `.invalid` address
    // is not a contact address and is reported as absent.
    email: isPlaceholderEmail(accountEmail) ? null : accountEmail,
    createdAt: toServerTimeIso(profile.createdAt ?? null),
    // Only this teacher's enrolments, already scoped by the query. A student who
    // shares several of the teacher's classes lists each of them.
    classes: (profile.enrollments ?? []).map((enrollment) => ({
      classGroupId: enrollment.classGroup?.id ?? null,
      className: enrollment.classGroup?.name ?? null,
      classCode: enrollment.classGroup?.code ?? null,
      status: enrollment.status,
      enrolledAt: toServerTimeIso(enrollment.enrolledAt ?? null),
    })),
  };
}

/**
 * Paginated envelope for the global student list, matching `toClassRosterDTO`
 * and `toClassListDTO`: `{ items, total, page, limit, totalPages }`.
 *
 * @param {{ items?: object[], total?: number, page?: number, limit?: number }} page
 * @returns {object}
 */
export function toStudentListDTO(page = {}) {
  const total = page.total ?? 0;
  const limit = page.limit ?? 0;
  const currentPage = page.page ?? 1;

  return {
    items: (page.items ?? []).map(toStudentListEntryDTO).filter(Boolean),
    total,
    page: currentPage,
    limit,
    totalPages: limit > 0 ? Math.ceil(total / limit) : 0,
  };
}
