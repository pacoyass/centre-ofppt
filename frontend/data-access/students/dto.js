import "server-only";

/**
 * Student DTO mappers — the security boundary between the Express payload and
 * the UI (AGENTS.md Data Security Rules, rule 2).
 *
 * Every field is copied explicitly, so a backend field added later cannot reach
 * a component unless it is mapped here. `userId`, `classGroupId` ownership
 * internals and the account record are not mapped at all.
 *
 * `email` is `null` when the backend reports a placeholder address
 * (`*.student.invalid`): the serializer already collapses it, and mapping it to
 * `null` rather than `""` lets the UI choose its own wording instead of
 * rendering an address that was never real.
 */

const ENROLLMENT_STATUSES = new Set(["ACTIVE", "WITHDRAWN", "COMPLETED"]);

const toCount = (value) => (Number.isFinite(value) ? value : 0);

const toText = (value) => (typeof value === "string" ? value : "");

/**
 * @param {object|null|undefined} row student summary from `/api/students`
 * @returns {object|null}
 */
export function mapToStudentDTO(row) {
  if (!row?.id) return null;

  return {
    id: row.id,
    studentNumber: toText(row.studentNumber),
    firstName: toText(row.firstName),
    lastName: toText(row.lastName),
    notes: toText(row.notes),
    email: typeof row.email === "string" && row.email ? row.email : null,
    createdAt: row.createdAt ?? null,
    updatedAt: row.updatedAt ?? null,
  };
}

/**
 * The one-time temporary credential handed over at creation.
 *
 * `temporaryPassword` is named here and **nowhere else** in this module — the
 * same rule `imports/dto.js` records for its own credential mapper. It is not a
 * field of the student row, so no other mapper in this file can carry it by
 * accident, and this function is the only path by which the value can reach a
 * component.
 *
 * Returns `null` when the backend sent no plaintext. That is the
 * email-delivered case, and `null` is what makes the UI skip the handoff dialog
 * entirely instead of rendering an empty one.
 *
 * @param {object|null|undefined} data the `data` envelope of `POST /api/students`
 * @returns {{studentNumber: string, temporaryPassword: string}|null}
 */
export function mapToStudentCredentialDTO(data) {
  const temporaryPassword =
    typeof data?.temporaryPassword === "string" && data.temporaryPassword
      ? data.temporaryPassword
      : null;

  if (!temporaryPassword) return null;

  return {
    studentNumber: toText(data?.student?.studentNumber),
    temporaryPassword,
  };
}

/**
 * An enrollment as embedded in a student detail payload.
 *
 * Only the three states BR-2.3 defines are kept; anything else becomes `""` so
 * a component renders its own neutral fallback instead of a raw enum name the
 * transition graph does not know about.
 *
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
export function mapToEnrollmentRefDTO(row) {
  if (!row?.id) return null;

  const status = ENROLLMENT_STATUSES.has(row.status) ? row.status : "";

  return {
    id: row.id,
    studentProfileId: row.studentProfileId ?? null,
    classGroupId: row.classGroupId ?? null,
    status,
    enrolledAt: row.enrolledAt ?? null,
    endedAt: row.endedAt ?? null,
  };
}

/**
 * Detail payload: `{ student, enrollments, summary }`.
 *
 * @param {object|null|undefined} data
 * @returns {object|null}
 */
export function mapToStudentDetailDTO(data) {
  const student = mapToStudentDTO(data?.student);
  if (!student) return null;

  const enrollments = Array.isArray(data?.enrollments) ? data.enrollments : [];

  return {
    ...student,
    enrollments: enrollments.map(mapToEnrollmentRefDTO).filter(Boolean),
    summary: {
      attempts: toCount(data?.summary?.attempts),
      openAppeals: toCount(data?.summary?.openAppeals),
    },
  };
}

/**
 * One class an owned student sits in, as embedded in the global student list.
 *
 * Only the three states BR-2.3 defines are kept; anything else becomes `""` so a
 * component renders its own neutral fallback instead of a raw enum name the
 * transition graph does not know about — the same rule as
 * `mapToEnrollmentRefDTO`.
 *
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
function mapToStudentClassRefDTO(row) {
  if (!row?.classGroupId) return null;

  return {
    classGroupId: row.classGroupId,
    name: toText(row.className),
    code: toText(row.classCode),
    status: ENROLLMENT_STATUSES.has(row.status) ? row.status : "",
    enrolledAt: row.enrolledAt ?? null,
  };
}

/**
 * One row of `GET /api/students`.
 *
 * `studentProfileId` is published as `id`, matching every other student record
 * this layer emits, so a component never has to know which spelling the endpoint
 * used. `classes` is the only nested shape, and it is flat by construction.
 *
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
export function mapToStudentListEntryDTO(row) {
  if (!row?.studentProfileId) return null;

  return {
    id: row.studentProfileId,
    studentNumber: toText(row.studentNumber),
    firstName: toText(row.firstName),
    lastName: toText(row.lastName),
    // Absent rather than empty: the backend reports a synthetic `.invalid`
    // address as `null`, and this layer must not turn that into a string.
    email: typeof row.email === "string" && row.email ? row.email : null,
    createdAt: row.createdAt ?? null,
    classes: (Array.isArray(row.classes) ? row.classes : [])
      .map(mapToStudentClassRefDTO)
      .filter(Boolean),
  };
}

/**
 * Paginated envelope for the global student list, matching `mapToClassListDTO`:
 * `{ items, total, page, limit, totalPages }`.
 *
 * @param {object|null|undefined} data
 * @returns {object}
 */
export function mapToStudentListDTO(data) {
  const items = Array.isArray(data?.items) ? data.items : [];

  return {
    items: items.map(mapToStudentListEntryDTO).filter(Boolean),
    total: toCount(data?.total),
    page: toCount(data?.page) || 1,
    limit: toCount(data?.limit),
    totalPages: toCount(data?.totalPages),
  };
}
