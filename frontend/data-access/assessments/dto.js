import "server-only";

/**
 * Assessment DTO mappers — the security boundary between the Express payload
 * and the UI (AGENTS.md Data Security Rules, rule 2).
 *
 * Every field is copied explicitly. `teacherId`, `createdByUserId` and
 * `publishedByUserId` are not mapped at all: they are the acting teacher, and a
 * component has no use for them.
 *
 * The backend always nests the current version under `version` — for the list
 * and for a single read alike — so this layer flattens it once and a component
 * reads `title` without knowing which endpoint produced the row.
 */

const TYPES = new Set(["EXERCISE", "EXAM"]);
const STATUSES = new Set(["DRAFT", "PUBLISHED", "ARCHIVED"]);

const toText = (value) => (typeof value === "string" ? value : "");
const toCount = (value) => (Number.isFinite(value) ? value : 0);
const toNullableText = (value) =>
  typeof value === "string" && value.length > 0 ? value : null;

/**
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
function toClassRefDTO(row) {
  if (!row?.classGroupId) return null;

  return {
    classGroupId: row.classGroupId,
    name: toText(row.name),
    code: toText(row.code),
  };
}

/**
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
export function mapToAssessmentDTO(row) {
  if (!row?.id) return null;

  const version = row.version ?? {};

  return {
    id: row.id,
    type: TYPES.has(row.type) ? row.type : "",
    status: STATUSES.has(row.status) ? row.status : "",
    // The version's id, because the practical-exam routes are mounted under
    // `/assessments/:assessmentId/versions/:versionId/...` — a test result
    // belongs to the version that was tested, never to "the current one".
    versionId: toNullableText(version.id),
    title: toText(version.title),
    description: toNullableText(version.description),
    instructions: toNullableText(version.instructions),
    durationMinutes: Number.isFinite(version.durationMinutes)
      ? version.durationMinutes
      : null,
    openAt: version.openAt ?? null,
    closeAt: version.closeAt ?? null,
    maxAttempts: toCount(version.maxAttempts),
    totalPoints: toCount(version.totalPoints),
    versionNumber: Number.isFinite(version.versionNumber)
      ? version.versionNumber
      : null,
    publishedAt: version.publishedAt ?? null,
    archivedAt: row.archivedAt ?? null,
    createdAt: row.createdAt ?? null,
    updatedAt: row.updatedAt ?? null,
    classes: (Array.isArray(row.classes) ? row.classes : [])
      .map(toClassRefDTO)
      .filter(Boolean),
  };
}

/**
 * Paginated envelope, matching `mapToClassListDTO`.
 *
 * @param {object|null|undefined} data
 * @returns {object}
 */
export function mapToAssessmentListDTO(data) {
  const items = Array.isArray(data?.items) ? data.items : [];

  return {
    items: items.map(mapToAssessmentDTO).filter(Boolean),
    total: toCount(data?.total),
    page: toCount(data?.page) || 1,
    limit: toCount(data?.limit),
    totalPages: toCount(data?.totalPages),
  };
}
