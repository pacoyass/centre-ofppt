import "server-only";

/**
 * Enrollment DTO mapper — the security boundary for the enrollment resource
 * (AGENTS.md Data Security Rules, rule 2).
 *
 * The backend returns exactly `{ id, studentProfileId, classGroupId, status,
 * enrolledAt, endedAt }` for both create and status change
 * (`toEnrollmentSummaryDTO`), so one mapper serves both verbs — one shape for
 * the resource, whichever verb produced it.
 */

const ENROLLMENT_STATUSES = new Set(["ACTIVE", "WITHDRAWN", "COMPLETED"]);

/**
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
export function mapToEnrollmentDTO(row) {
  if (!row?.id) return null;

  return {
    id: row.id,
    studentProfileId: row.studentProfileId ?? null,
    classGroupId: row.classGroupId ?? null,
    status: ENROLLMENT_STATUSES.has(row.status) ? row.status : "",
    enrolledAt: row.enrolledAt ?? null,
    endedAt: row.endedAt ?? null,
  };
}
