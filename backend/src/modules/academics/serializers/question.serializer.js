/**
 * Question response shaping — `api_contracts.md` § 3.
 *
 * An explicit allow-list like every other serializer here. `versionId` is not
 * mapped: it is an internal link the UI never needs, and the questions always
 * arrive under their assessment.
 *
 * `points` is a Prisma `Decimal`; the wire carries a number.
 */

const toNumber = (value) => {
  if (value === null || value === undefined) return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * @param {object|null|undefined} question
 * @returns {object|null}
 */
export function toQuestionDTO(question) {
  if (!question?.id) return null;

  return {
    id: question.id,
    position: question.position,
    type: question.type,
    prompt: question.prompt,
    points: toNumber(question.points),
    // Embedded by design (D-7): 1:1 with the question, read whole.
    gradingConfig: question.gradingConfig ?? {},
    explanation: question.explanation ?? null,
    createdAt: question.createdAt ?? null,
    options: (question.options ?? []).map((option) => ({
      key: option.key,
      label: option.label,
      isCorrect: option.isCorrect,
      position: option.position,
    })),
    // The authored value is what a teacher edits; `normalizedValue` is a
    // grading detail and stays inside the service.
    acceptedAnswers: (question.accepted ?? []).map((answer) => ({
      value: answer.value,
      position: answer.position,
      isPrimary: answer.isPrimary,
    })),
  };
}

/**
 * @param {object[]} [questions]
 * @returns {object[]}
 */
export function toQuestionListDTO(questions = []) {
  return questions.map(toQuestionDTO).filter(Boolean);
}
