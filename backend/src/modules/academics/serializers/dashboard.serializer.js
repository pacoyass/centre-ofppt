import {
  toDecimalString,
  toServerTimeIso,
} from '../../../core/utils/serialize.js';

/**
 * Teacher dashboard shaping — `api_contracts.md` § 9.
 *
 * The dashboard is the one surface where the contract publishes **numbers** for
 * percentages (`"averagePercentage": 74.2`, `"percentage": 78.75`) rather than
 * the fixed-2-dp decimal strings every other endpoint uses. These are display
 * aggregates, not stored values, so they are emitted as numbers here and the
 * exception is stated rather than silently applied:
 *
 * - `averagePercentage` is already rounded to 1 dp by the service (BR-10.7).
 * - `recentSubmissions[].percentage` is the **stored** 2-dp value, published as a
 *   number because that is the shape § 9 shows for this field.
 * - `score`/`maxScore` stay fixed-2-dp **strings**, the repository-wide rule for
 *   a stored decimal. Mixing shapes inside one row is deliberate: the score is a
 *   grade, the percentage is an aggregate.
 *
 * `null` stays `null` everywhere, so "no average yet" (BR-10.6) and "not graded"
 * survive the mapping instead of becoming `0`.
 */

/**
 * @param {unknown} value
 * @returns {number|null}
 */
function toNumberOrNull(value) {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === 'number' ? value : Number(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * One class row.
 *
 * @param {object} row
 * @returns {object}
 */
function toClassDTO(row) {
  return {
    id: row.id,
    name: row.name,
    students: Number.isFinite(row.students) ? row.students : 0,
    gradedAttempts: Number.isFinite(row.gradedAttempts)
      ? row.gradedAttempts
      : 0,
    // BR-10.6: `null` means "—", never `0`.
    averagePercentage: toNumberOrNull(row.averagePercentage),
  };
}

/**
 * The dashboard envelope.
 *
 * @param {object|null|undefined} data
 * @returns {object|null}
 */
export function toTeacherDashboardDTO(data) {
  if (!data?.totals) return null;

  return {
    totals: {
      classes: toNumberOrNull(data.totals.classes) ?? 0,
      students: toNumberOrNull(data.totals.students) ?? 0,
      exercises: toNumberOrNull(data.totals.exercises) ?? 0,
      exams: toNumberOrNull(data.totals.exams) ?? 0,
      draftAssessments: toNumberOrNull(data.totals.draftAssessments) ?? 0,
      pendingAppeals: toNumberOrNull(data.totals.pendingAppeals) ?? 0,
      ungradedAttempts: toNumberOrNull(data.totals.ungradedAttempts) ?? 0,
    },
    classes: (Array.isArray(data.classes) ? data.classes : []).map(toClassDTO),
    recentSubmissions: (Array.isArray(data.recentSubmissions)
      ? data.recentSubmissions
      : []
    ).map((row) => ({
      attemptId: row.attemptId,
      studentName: row.studentName ?? '',
      assessmentTitle: row.assessmentTitle ?? '',
      submittedAt: toServerTimeIso(row.submittedAt ?? null),
      score: toDecimalString(row.score ?? null) ?? null,
      maxScore: toDecimalString(row.maxScore ?? null) ?? null,
      percentage: toNumberOrNull(row.percentage),
      published: row.published === true,
    })),
    pendingAppeals: (Array.isArray(data.pendingAppeals)
      ? data.pendingAppeals
      : []
    ).map((row) => ({
      appealId: row.appealId,
      studentName: row.studentName ?? '',
      assessmentTitle: row.assessmentTitle ?? '',
      scope: row.scope,
      createdAt: toServerTimeIso(row.createdAt ?? null),
    })),
  };
}
