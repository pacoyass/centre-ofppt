import "server-only";

/**
 * Class DTO mappers — the security boundary between the Express payload and the
 * UI (AGENTS.md Data Security Rules, rule 2).
 *
 * Every field is copied explicitly: a backend field added later cannot reach a
 * component unless it is mapped here. `teacherId` and `nameNormalized` are not
 * mapped at all — they are internal identifiers the UI has no use for.
 *
 * The backend already serializes timestamps as UTC ISO-8601 strings and the
 * counters as integers, so this layer normalizes shape, not types. A missing or
 * malformed counter becomes `0` rather than `undefined`, so a component never
 * renders "NaN students".
 */

const ACTIVE = "ACTIVE";
const ARCHIVED = "ARCHIVED";

const toCount = (value) => (Number.isFinite(value) ? value : 0);

const toStatus = (value) => (value === ARCHIVED ? ARCHIVED : ACTIVE);

/**
 * @param {object|null|undefined} row class summary from `/api/classes`
 * @returns {object|null}
 */
export function mapToClassDTO(row) {
  if (!row?.id) return null;

  return {
    id: row.id,
    name: row.name ?? "",
    code: row.code ?? "",
    description: row.description ?? "",
    status: toStatus(row.status),
    academicYearId: row.academicYearId ?? null,
    studentCount: toCount(row.studentCount),
    assessmentCount: toCount(row.assessmentCount),
    archivedAt: row.archivedAt ?? null,
    createdAt: row.createdAt ?? null,
    updatedAt: row.updatedAt ?? null,
  };
}

/**
 * @param {object|null|undefined} entry roster row
 * @returns {object|null}
 */
export function mapToRosterEntryDTO(entry) {
  if (!entry?.enrollmentId) return null;

  return {
    enrollmentId: entry.enrollmentId,
    studentProfileId: entry.studentProfileId ?? null,
    studentNumber: entry.studentNumber ?? "",
    firstName: entry.firstName ?? "",
    lastName: entry.lastName ?? "",
    enrollmentStatus: entry.enrollmentStatus ?? "",
    enrolledAt: entry.enrolledAt ?? null,
    endedAt: entry.endedAt ?? null,
  };
}

/**
 * @param {object|null|undefined} data `{ items, total, page, limit, totalPages }`
 * @returns {{ items: object[], total: number, page: number, limit: number,
 *   totalPages: number }}
 */
export function mapToClassListDTO(data) {
  const items = Array.isArray(data?.items) ? data.items : [];

  return {
    items: items.map(mapToClassDTO).filter(Boolean),
    total: toCount(data?.total),
    page: toCount(data?.page) || 1,
    limit: toCount(data?.limit),
    totalPages: toCount(data?.totalPages),
  };
}

/**
 * Detail payload: the summary plus the read-only roster.
 *
 * @param {object|null|undefined} data `{ class: { ..., roster } }`
 * @returns {object|null}
 */
export function mapToClassDetailDTO(data) {
  const record = mapToClassDTO(data?.class);
  if (!record) return null;

  const roster = Array.isArray(data?.class?.roster) ? data.class.roster : [];

  return {
    ...record,
    roster: roster.map(mapToRosterEntryDTO).filter(Boolean),
  };
}
