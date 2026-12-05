import { z } from 'zod';

import { createValidationError } from '../../../core/middlewares/validate.middleware.js';

/**
 * Question validation — `database_schema.md` § 2.10/§ 2.11/§ 2.12 and
 * `api_contracts.md` § 3, including the `gradingConfig` shapes recorded there:
 *
 *   SINGLE_CHOICE / MULTIPLE_CHOICE  { distractorPenalty, partialCredit }
 *   TRUE_FALSE                       {}
 *   SHORT_TEXT                       { caseSensitive, trimWhitespace, … }
 *   POWERSHELL / LINUX_SHELL / CISCO_CLI
 *                                    { matchMode, groups, forbidden, … }
 *
 * The union is written as one object with a per-type refinement rather than a
 * `z.discriminatedUnion`. The reason is the response: a union reports errors for
 * the arm it picked, which would hide the shape the caller actually needed. One
 * schema with explicit checks keeps the `data.errors[]` list complete.
 */

export const QUESTION_TYPES = [
  'SINGLE_CHOICE',
  'MULTIPLE_CHOICE',
  'TRUE_FALSE',
  'SHORT_TEXT',
  'POWERSHELL',
  'LINUX_SHELL',
  'CISCO_CLI',
];

/** The three that carry `QuestionOption` rows. */
export const CHOICE_TYPES = ['SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'TRUE_FALSE'];

/** The three that carry `AcceptedAnswer` rows or a `TOKEN_GROUPS` config. */
export const COMMAND_TYPES = ['POWERSHELL', 'LINUX_SHELL', 'CISCO_CLI'];

export const QUESTION_PROMPT_MAX = 5000;
export const QUESTION_EXPLANATION_MAX = 5000;
export const QUESTION_OPTION_LABEL_MAX = 1000;
export const QUESTION_OPTION_KEY_MAX = 8;
export const QUESTION_ACCEPTED_MAX = 2000;
export const QUESTION_OPTIONS_MAX = 26;
export const QUESTION_ACCEPTED_COUNT_MAX = 50;
export const QUESTION_GROUPS_MAX = 20;
export const QUESTION_ANYOF_MAX = 20;
export const QUESTION_POINTS_MAX = 9999.99;

// `points` is `Decimal(6,2)`: at most two decimals, strictly positive (§ 2.10).
const points = z.coerce
  .number()
  .gt(0, 'Points must be greater than 0')
  .max(QUESTION_POINTS_MAX, `Points must be at most ${QUESTION_POINTS_MAX}`)
  .refine((value) => Math.round(value * 100) === value * 100, {
    message: 'Points must have at most 2 decimals',
  });

const option = z.strictObject({
  key: z.string().trim().min(1).max(QUESTION_OPTION_KEY_MAX),
  label: z.string().trim().min(1).max(QUESTION_OPTION_LABEL_MAX),
  isCorrect: z.boolean().default(false),
});

const acceptedAnswer = z.strictObject({
  value: z.string().trim().min(1).max(QUESTION_ACCEPTED_MAX),
});

const gradingGroup = z.strictObject({
  id: z.string().trim().min(1).max(32),
  points: z.coerce.number().min(0),
  anyOf: z.array(z.string().trim().min(1)).min(1).max(QUESTION_ANYOF_MAX),
});

const forbiddenRule = z.strictObject({
  id: z.string().trim().min(1).max(32),
  // The contract names `patterns` in `database_schema.md` and `sequences` in the
  // worked example; both are accepted so either reading of the same rule works.
  patterns: z
    .array(z.string().trim().min(1))
    .max(QUESTION_ANYOF_MAX)
    .optional(),
  sequences: z
    .array(z.string().trim().min(1))
    .max(QUESTION_ANYOF_MAX)
    .optional(),
  penalty: z.coerce.number().min(0),
});

/**
 * `gradingConfig` is free-form JSON on the model, but never on the wire: it is
 * validated here per type, which is what `business_rules.md` § 4.2 rule 3 means
 * by "a registered grading strategy for its `type`".
 */
const gradingConfig = z
  .object({
    partialCredit: z.enum(['ALL_OR_NOTHING', 'PROPORTIONAL']).optional(),
    distractorPenalty: z.enum(['NONE', 'SUBTRACT_PER_WRONG']).optional(),
    caseSensitive: z.boolean().optional(),
    trimWhitespace: z.boolean().optional(),
    collapseWhitespace: z.boolean().optional(),
    unicodeNormalize: z.enum(['NFKC']).optional(),
    stripAccents: z.boolean().optional(),
    // `stripComments` is deliberately absent. Comment removal was withdrawn on
    // 2026-12-02 (option B of the Phase 2 Slice 2 review): no question type
    // strips comments, and Cisco `!` was already excluded from the idea because
    // it is also a negation operator (`business_rules.md` § 6.6 step 5).
    //
    // Removing it from this list does **not** reject it, because the object ends
    // in `.passthrough()`: a config that already carries the key keeps it as an
    // unknown field, which is the forward-compatibility behaviour we want. What
    // changes is that it is no longer a *known* field, so nothing here implies
    // it does anything. The passthrough itself is unchanged, on purpose — it is
    // what preserves every other unknown key too.
    matchMode: z
      .enum(['EXACT_AFTER_NORMALIZATION', 'EXACT_ONE_OF', 'TOKEN_GROUPS'])
      .optional(),
    groups: z.array(gradingGroup).max(QUESTION_GROUPS_MAX).optional(),
    forbidden: z.array(forbiddenRule).max(QUESTION_GROUPS_MAX).optional(),
    allowExtraTokens: z.boolean().optional(),
  })
  .passthrough();

const questionBody = z.strictObject({
  type: z.enum(QUESTION_TYPES),
  prompt: z.string().trim().min(1).max(QUESTION_PROMPT_MAX),
  points,
  explanation: z.string().trim().max(QUESTION_EXPLANATION_MAX).optional(),
  gradingConfig: gradingConfig.optional(),
  options: z.array(option).max(QUESTION_OPTIONS_MAX).optional(),
  acceptedAnswers: z
    .array(acceptedAnswer)
    .max(QUESTION_ACCEPTED_COUNT_MAX)
    .optional(),
});

/**
 * Per-type shape checks applied to both create and update.
 *
 * These are the parts that must hold *before* publish so the teacher gets an
 * error while writing, not at the end. The publish list in
 * `business_rules.md` § 4.2 re-checks them together with the cross-question
 * rules (a question count, `totalPoints`).
 */
function refineByType(body, ctx) {
  const isChoice = CHOICE_TYPES.includes(body.type);
  const hasAccepted =
    Array.isArray(body.acceptedAnswers) && body.acceptedAnswers.length > 0;

  if (isChoice) {
    if (body.acceptedAnswers !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['acceptedAnswers'],
        message: 'A choice question takes options, not accepted answers',
      });
    }
    return;
  }

  // Text and command questions never carry options.
  if (body.options !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['options'],
      message: 'A written question takes accepted answers, not options',
    });
  }

  // A command question may rely on TOKEN_GROUPS instead of a literal answer, so
  // "no accepted answers" is only an error where no group config exists. The
  // publish list is what makes the choice mandatory; here it is only coherence.
  const config = body.gradingConfig ?? {};
  const hasGroups =
    config.matchMode === 'TOKEN_GROUPS' &&
    Array.isArray(config.groups) &&
    config.groups.length > 0;

  if (!hasAccepted && !hasGroups && body.type === 'SHORT_TEXT') {
    ctx.addIssue({
      code: 'custom',
      path: ['acceptedAnswers'],
      message: 'Add at least one accepted answer',
    });
  }
}

function applyDocumentedGradingDefaults(body) {
  if (!CHOICE_TYPES.includes(body.type) || body.gradingConfig === undefined) {
    return body;
  }

  return {
    ...body,
    gradingConfig: {
      partialCredit: 'ALL_OR_NOTHING',
      distractorPenalty: 'NONE',
      ...body.gradingConfig,
    },
  };
}

const questionShape = questionBody
  .superRefine(refineByType)
  .transform(applyDocumentedGradingDefaults);

export const createQuestionSchema = z.object({
  params: z.object({ assessmentId: z.string().min(1).max(64) }),
  body: questionShape,
});

export const updateQuestionSchema = z.object({
  params: z.object({
    assessmentId: z.string().min(1).max(64),
    questionId: z.string().min(1).max(64),
  }),
  body: questionBody
    .partial()
    .refine((body) => Object.keys(body).length > 0, {
      message: 'At least one field must be supplied',
    })
    .transform(applyDocumentedGradingDefaults),
});

export const questionParamsSchema = z.object({
  params: z.object({
    assessmentId: z.string().min(1).max(64),
    questionId: z.string().min(1).max(64),
  }),
});

export const draftParamsSchema = z.object({
  params: z.object({ assessmentId: z.string().min(1).max(64) }),
});

/**
 * Parses the raw Express body/params where `validate()` cannot write back.
 *
 * Only the query slice is affected by that limitation today; bodies and params
 * are written back by the middleware, so this exists for symmetry with the
 * modules that need it and is not called on the happy path.
 *
 * @param {Array<{path?: unknown[], message?: string}>} [issues]
 * @returns {Error}
 */
export function questionValidationError(issues = []) {
  return createValidationError(issues);
}
