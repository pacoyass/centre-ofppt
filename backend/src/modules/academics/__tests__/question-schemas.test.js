import { describe, expect, it } from 'vitest';
import {
  createQuestionSchema,
  updateQuestionSchema,
} from '../schemas/question.schemas.js';

function createInput(type, gradingConfig, extraBody = {}) {
  return {
    params: { assessmentId: 'assessment-1' },
    body: {
      type,
      prompt: 'Configure the interface',
      points: 3,
      gradingConfig,
      ...extraBody,
    },
  };
}

describe('question gradingConfig validation', () => {
  it('accepts omitted normalization flags and preserves unknown forward-compatible keys', () => {
    const parsed = createQuestionSchema.safeParse(
      createInput(
        'SHORT_TEXT',
        {
          matchMode: 'EXACT_AFTER_NORMALIZATION',
          customFutureRule: { version: 2 },
        },
        { acceptedAnswers: [{ value: 'Router' }] },
      ),
    );

    expect(parsed.success).toBe(true);
    expect(parsed.data.body.gradingConfig).toEqual({
      matchMode: 'EXACT_AFTER_NORMALIZATION',
      customFutureRule: { version: 2 },
    });
  });

  it('rejects present normalization flags with the wrong type', () => {
    const parsed = createQuestionSchema.safeParse(
      createInput(
        'CISCO_CLI',
        { matchMode: 'EXACT_ONE_OF', caseSensitive: 'no' },
        { acceptedAnswers: [{ value: 'show ip route' }] },
      ),
    );

    expect(parsed.success).toBe(false);
    expect(parsed.error.issues[0].path).toEqual([
      'body',
      'gradingConfig',
      'caseSensitive',
    ]);
  });

  it('rejects unsupported enum values while keeping unrecognized keys', () => {
    const parsed = createQuestionSchema.safeParse(
      createInput(
        'SINGLE_CHOICE',
        { partialCredit: 'SOMETIMES', futureFlag: true },
        {
          options: [
            { key: 'A', label: 'A', isCorrect: true },
            { key: 'B', label: 'B', isCorrect: false },
          ],
        },
      ),
    );

    expect(parsed.success).toBe(false);
    expect(parsed.error.issues[0].path).toEqual([
      'body',
      'gradingConfig',
      'partialCredit',
    ]);
  });

  it('fills only the documented choice defaults when a config object is present', () => {
    const parsed = createQuestionSchema.safeParse(
      createInput(
        'MULTIPLE_CHOICE',
        { futureFlag: 'keep' },
        {
          options: [
            { key: 'A', label: 'A', isCorrect: true },
            { key: 'B', label: 'B', isCorrect: false },
          ],
        },
      ),
    );

    expect(parsed.success).toBe(true);
    expect(parsed.data.body.gradingConfig).toEqual({
      partialCredit: 'ALL_OR_NOTHING',
      distractorPenalty: 'NONE',
      futureFlag: 'keep',
    });
  });

  it('rejects a known field carrying the wrong type', () => {
    // `trimWhitespace` is still a validated flag, so a non-boolean is refused.
    // This used to be asserted with `stripComments`, which is no longer a known
    // field and would now be accepted as an unknown key.
    const rejected = updateQuestionSchema.safeParse({
      params: { assessmentId: 'assessment-1', questionId: 'question-1' },
      body: { gradingConfig: { trimWhitespace: 1 } },
    });

    expect(rejected.success).toBe(false);
  });

  /**
   * `stripComments` was removed from the validated field list on 2026-12-02
   * (option B of the Phase 2 Slice 2 review). The object still ends in
   * `.passthrough()`, so a config that already carries the key is accepted and
   * the key survives — as an unknown field, not as a supported one.
   */
  it('accepts unknown config keys and preserves them verbatim', () => {
    const parsed = updateQuestionSchema.safeParse({
      params: { assessmentId: 'assessment-1', questionId: 'question-1' },
      body: { gradingConfig: { stripComments: true, futureFlag: 12 } },
    });

    expect(parsed.success).toBe(true);
    expect(parsed.data.body.gradingConfig.futureFlag).toBe(12);
    expect(parsed.data.body.gradingConfig.stripComments).toBe(true);
  });

  it('accepts a valid token-group config without authored literal answers', () => {
    const parsed = createQuestionSchema.safeParse(
      createInput('CISCO_CLI', {
        matchMode: 'TOKEN_GROUPS',
        groups: [{ id: 'g1', points: 3, anyOf: ['no shutdown'] }],
        forbidden: [{ id: 'f1', sequences: ['shutdown'], penalty: 1 }],
        allowExtraTokens: true,
      }),
    );

    expect(parsed.success).toBe(true);
  });
});
