import { toServerTimeIso } from '../../../core/utils/serialize.js';
import { ASSESSMENT_KINDS } from '../schemas/assessment.schemas.js';

/**
 * Assessment response shaping — `api_contracts.md` § 3 (Assessments).
 *
 * An explicit allow-list, like every other serializer here: a column added to
 * the model later cannot reach a component unless it is named below.
 *
 * Two things are deliberately absent:
 *
 *   - `teacherId` and `createdByUserId`. They are the acting teacher, already
 *     implied by the authenticated request.
 *   - any question or attempt aggregate. `_count` is not used anywhere in this
 *     module: the installed Prisma client rejects `_count: { select }` inside
 *     `findMany` (verified on 7.10.1), and a hand-rolled count per row would be
 *     an N+1.
 */

/** Prisma returns `Decimal` for `totalPoints`; the wire carries a number. */
const toNumber = (value) => {
  if (value === null || value === undefined) return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * The classes a version is assigned to.
 *
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
function toAssignedClassDTO(row) {
  if (!row?.classGroup) return null;

  return {
    classGroupId: row.classGroup.id,
    name: row.classGroup.name,
    code: row.classGroup.code ?? null,
  };
}

/**
 * One assessment with its current version and its assigned classes.
 *
 * @param {object|null|undefined} assessment
 * @returns {object|null}
 */
export function toAssessmentDTO(assessment) {
  if (!assessment?.id) return null;

  // `versions` is requested newest-first with `take: 1`, so the first entry is
  // the current one. A missing version cannot happen for an assessment created
  // by this module (they are written in one transaction), but the null is kept
  // so a malformed row degrades to "no version" rather than throwing.
  const version = Array.isArray(assessment.versions)
    ? assessment.versions[0]
    : null;

  return {
    id: assessment.id,
    type: assessment.type,
    /**
     * `null` on a row written before the column existed, and `null` for anything this
     * serializer cannot name.
     *
     * The column is a Postgres enum, so the database already guarantees one of the two
     * values — the check is not defence against the database but an explicit contract at
     * the boundary. The frontend's own DTO validates the same way, and the two agreeing
     * means a value neither side can name is reported as "not answered" rather than
     * travelling as a string the wizard would silently treat as no flow at all.
     */
    kind: ASSESSMENT_KINDS.includes(assessment.kind) ? assessment.kind : null,
    status: assessment.status,
    archivedAt: toServerTimeIso(assessment.archivedAt ?? null),
    createdAt: toServerTimeIso(assessment.createdAt ?? null),
    updatedAt: toServerTimeIso(assessment.updatedAt ?? null),
    version: version
      ? {
          id: version.id,
          versionNumber: version.versionNumber,
          title: version.title,
          description: version.description ?? null,
          instructions: version.instructions ?? null,
          durationMinutes: version.durationMinutes ?? null,
          openAt: toServerTimeIso(version.openAt ?? null),
          closeAt: toServerTimeIso(version.closeAt ?? null),
          maxAttempts: version.maxAttempts,
          totalPoints: toNumber(version.totalPoints),
          publishedAt: toServerTimeIso(version.publishedAt ?? null),
        }
      : null,
    classes: (version?.assignedClasses ?? [])
      .map(toAssignedClassDTO)
      .filter(Boolean),
  };
}

/**
 * Paginated envelope, matching `toClassListDTO` and `toClassRosterDTO`:
 * `{ items, total, page, limit, totalPages }`.
 *
 * @param {{ items?: object[], total?: number, page?: number, limit?: number }} page
 * @returns {object}
 */
export function toAssessmentListDTO(page = {}) {
  const total = page.total ?? 0;
  const limit = page.limit ?? 0;
  const currentPage = page.page ?? 1;

  return {
    items: (page.items ?? []).map(toAssessmentDTO).filter(Boolean),
    total,
    page: currentPage,
    limit,
    totalPages: limit > 0 ? Math.ceil(total / limit) : 0,
  };
}
