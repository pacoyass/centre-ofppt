import { toServerTimeIso } from '../../../core/utils/serialize.js';

/**
 * Class response shaping — `api_contracts.md` § 2.
 *
 * The serializer is the only place a `ClassGroup` row becomes JSON, which is
 * what keeps two endpoints from inventing two different shapes for the same
 * record. It is deliberately thin and pure:
 *
 * - dates go through `toServerTimeIso` (`core/utils/serialize.js`) so every
 *   instant is the same UTC ISO-8601 string the rest of the API publishes;
 * - `teacherId` is never emitted. Every class this API can return already
 *   belongs to the caller (BR-1.1, DEC-1), so the field carries no information
 *   for the client and is one less identifier to leak;
 * - `nameNormalized` is a private uniqueness key (BR-1.2) and is never emitted.
 *
 * No decimals are involved: the class counters are integers.
 */

/**
 * @param {object|null|undefined} classGroup row with `_count` included
 * @returns {object|null}
 */
export function toClassSummaryDTO(classGroup) {
  if (!classGroup) return null;

  return {
    id: classGroup.id,
    name: classGroup.name,
    code: classGroup.code ?? null,
    description: classGroup.description ?? null,
    status: classGroup.status,
    academicYearId: classGroup.academicYearId ?? null,
    studentCount: classGroup._count?.enrollments ?? 0,
    assessmentCount: classGroup._count?.versionClasses ?? 0,
    archivedAt: toServerTimeIso(classGroup.archivedAt ?? null),
    createdAt: toServerTimeIso(classGroup.createdAt ?? null),
    updatedAt: toServerTimeIso(classGroup.updatedAt ?? null),
  };
}

/**
 * One roster row. Read-only by design: enrollment management is out of scope
 * for this feature, so the shape exposes nothing a client could post back.
 *
 * @param {object|null|undefined} enrollment row with `studentProfile` included
 * @returns {object|null}
 */
export function toRosterEntryDTO(enrollment) {
  if (!enrollment) return null;

  const profile = enrollment.studentProfile ?? {};

  return {
    enrollmentId: enrollment.id,
    studentProfileId: enrollment.studentProfileId,
    studentNumber: profile.studentNumber ?? null,
    firstName: profile.firstName ?? null,
    lastName: profile.lastName ?? null,
    enrollmentStatus: enrollment.status,
    enrolledAt: toServerTimeIso(enrollment.enrolledAt ?? null),
    endedAt: toServerTimeIso(enrollment.endedAt ?? null),
  };
}

/**
 * Detail shape: the summary plus the roster. `enrollments` is optional so a
 * caller that loaded the class without relations still gets a valid object.
 *
 * @param {object|null|undefined} classGroup
 * @returns {object|null}
 */
export function toClassDetailDTO(classGroup) {
  const summary = toClassSummaryDTO(classGroup);
  if (!summary) return null;

  const enrollments = Array.isArray(classGroup.enrollments)
    ? classGroup.enrollments
    : [];

  return { ...summary, roster: enrollments.map(toRosterEntryDTO) };
}

/**
 * Paginated list envelope, matching the `{ items, total, page, limit,
 * totalPages }` shape the notification list already publishes.
 *
 * @param {{ items?: object[], total?: number, page?: number, limit?: number }} page
 * @returns {object}
 */
export function toClassListDTO(page = {}) {
  const total = page.total ?? 0;
  const limit = page.limit ?? 0;
  const currentPage = page.page ?? 1;

  return {
    items: (page.items ?? []).map(toClassSummaryDTO),
    total,
    page: currentPage,
    limit,
    totalPages: limit > 0 ? Math.ceil(total / limit) : 0,
  };
}
