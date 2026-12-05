import "server-only";

/**
 * Question DTO mappers — the security boundary between the Express payload and
 * the UI (AGENTS.md Data Security Rules, rule 2).
 *
 * `versionId` is not mapped: it is an internal link the UI never needs, because
 * questions always arrive under their assessment.
 */

const TYPES = new Set([
  "SINGLE_CHOICE",
  "MULTIPLE_CHOICE",
  "TRUE_FALSE",
  "SHORT_TEXT",
  "POWERSHELL",
  "LINUX_SHELL",
  "CISCO_CLI",
]);

const toText = (value) => (typeof value === "string" ? value : "");
const toNumber = (value) => (Number.isFinite(value) ? value : 0);
const toNullableText = (value) =>
  typeof value === "string" && value.length > 0 ? value : null;

/**
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
export function mapToQuestionDTO(row) {
  if (!row?.id) return null;

  return {
    id: row.id,
    position: Number.isFinite(row.position) ? row.position : 0,
    type: TYPES.has(row.type) ? row.type : "",
    prompt: toText(row.prompt),
    points: toNumber(row.points),
    gradingConfig:
      row.gradingConfig && typeof row.gradingConfig === "object"
        ? row.gradingConfig
        : {},
    explanation: toNullableText(row.explanation),
    options: (Array.isArray(row.options) ? row.options : []).map((option) => ({
      key: toText(option.key),
      label: toText(option.label),
      isCorrect: option.isCorrect === true,
      position: Number.isFinite(option.position) ? option.position : 0,
    })),
    acceptedAnswers: (Array.isArray(row.acceptedAnswers)
      ? row.acceptedAnswers
      : []
    ).map((answer) => ({
      value: toText(answer.value),
      position: Number.isFinite(answer.position) ? answer.position : 0,
      isPrimary: answer.isPrimary === true,
    })),
  };
}

/**
 * @param {object|null|undefined} data `{ items }`
 * @returns {object[]}
 */
export function mapToQuestionListDTO(data) {
  const items = Array.isArray(data?.items) ? data.items : [];
  return items.map(mapToQuestionDTO).filter(Boolean);
}
