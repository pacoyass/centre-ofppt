import "server-only";

import { isDecimalString } from "@/data-access/dto/decimal";

/**
 * Dashboard DTO mappers — `api_contracts.md` § 9.
 *
 * An allow-list. The dashboard carries no student identity beyond a display
 * name, and no identifier a teacher could use to reach another teacher's data:
 * `classes[].id` and `recentSubmissions[].attemptId` / `pendingAppeals[].appealId`
 * are links to **the teacher's own** rows, and nothing else is mapped.
 *
 * ## Two number shapes, and why
 *
 * `averagePercentage` is a display aggregate rounded to 1 dp (BR-10.7) and stays
 * a number. `percentage` inside a submission is the stored 2-dp value, published
 * as the number § 9 shows for it. `score`/`maxScore` are stored decimals and stay
 * fixed-2-dp **strings**. `null` survives everywhere, so "no average yet"
 * (BR-10.6) and "not graded" never become `0`.
 */

const toText = (value) => (typeof value === "string" ? value : "");
const toTextOrNull = (value) =>
  typeof value === "string" && value.length > 0 ? value : null;
const toCount = (value) => (Number.isFinite(value) ? value : 0);
const toCountOrNull = (value) => (Number.isFinite(value) ? value : null);
const toInstantOrNull = (value) => toTextOrNull(value);

/**
 * A number that may be `null`: a 1-dp average, or a stored 2-dp percentage.
 *
 * `0` is kept as `0` — only an absent value becomes `null`, which is what makes
 * BR-10.6 tell "no graded attempts" apart from "everyone scored zero".
 *
 * @param {unknown} value
 * @returns {number|null}
 */
const toNumberOrNull = (value) => (Number.isFinite(value) ? value : null);

/** A stored decimal, kept as the canonical fixed-2-dp string. */
const toDecimalOrNull = (value) => (isDecimalString(value) ? value : null);

/**
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
function toClassDTO(row) {
  if (!row?.id) return null;

  return {
    id: row.id,
    name: toText(row.name),
    students: toCount(row.students),
    gradedAttempts: toCount(row.gradedAttempts),
    // BR-10.6: `null` is the "—" the page renders.
    averagePercentage: toNumberOrNull(row.averagePercentage),
  };
}

/**
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
function toSubmissionDTO(row) {
  if (!row?.attemptId) return null;

  return {
    attemptId: row.attemptId,
    studentName: toText(row.studentName),
    assessmentTitle: toText(row.assessmentTitle),
    submittedAt: toInstantOrNull(row.submittedAt),
    score: toDecimalOrNull(row.score),
    maxScore: toDecimalOrNull(row.maxScore),
    percentage: toNumberOrNull(row.percentage),
    published: row.published === true,
  };
}

/**
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
function toPendingAppealDTO(row) {
  if (!row?.appealId) return null;

  return {
    appealId: row.appealId,
    studentName: toText(row.studentName),
    assessmentTitle: toText(row.assessmentTitle),
    scope: row.scope === "QUESTION" || row.scope === "OVERALL" ? row.scope : "",
    createdAt: toInstantOrNull(row.createdAt),
  };
}

/**
 * The whole dashboard payload.
 *
 * @param {object|null|undefined} data
 * @returns {object|null}
 */
export function mapToTeacherDashboardDTO(data) {
  if (!data?.totals) return null;

  return {
    totals: {
      classes: toCount(data.totals.classes),
      students: toCount(data.totals.students),
      exercises: toCount(data.totals.exercises),
      exams: toCount(data.totals.exams),
      draftAssessments: toCount(data.totals.draftAssessments),
      pendingAppeals: toCount(data.totals.pendingAppeals),
      ungradedAttempts: toCount(data.totals.ungradedAttempts),
    },
    classes: (Array.isArray(data.classes) ? data.classes : [])
      .map(toClassDTO)
      .filter(Boolean),
    recentSubmissions: (Array.isArray(data.recentSubmissions)
      ? data.recentSubmissions
      : []
    )
      .map(toSubmissionDTO)
      .filter(Boolean),
    pendingAppeals: (Array.isArray(data.pendingAppeals)
      ? data.pendingAppeals
      : []
    )
      .map(toPendingAppealDTO)
      .filter(Boolean),
    // Not published by § 9, so not invented here: the recent-submissions list is
    // capped by the backend and its length is not the teacher's total.
  };
}

/** An empty dashboard, so a page never has to destructure `undefined`. */
export function emptyTeacherDashboardDTO() {
  return {
    totals: {
      classes: 0,
      students: 0,
      exercises: 0,
      exams: 0,
      draftAssessments: 0,
      pendingAppeals: 0,
      ungradedAttempts: 0,
    },
    classes: [],
    recentSubmissions: [],
    pendingAppeals: [],
  };
}

export { toCountOrNull };
