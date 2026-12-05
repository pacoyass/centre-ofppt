import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `AcceptedAnswer.normalizedValue` — the write paths.
 *
 * `database_schema.md` § 2.12 puts the canonical form at publish; this file
 * proves the three writes that must honour it:
 *
 * 1. `createQuestion` derives it from the authored text and the question's policy.
 * 2. `updateQuestion` does the same when answers are replaced, **and** rebuilds
 *    the stored forms when only the policy changed.
 * 3. `publishAssessment` recomputes every row from its authored text, so a
 *    published version cannot freeze a form produced by an older policy.
 *
 * `prisma` is mocked at the module boundary, following the academic route suites
 * in this repository: the assertions are on the payloads the service hands to the
 * client, not on a database.
 */

const { prismaMock, calls } = vi.hoisted(() => {
  const record = [];

  function recorder(scope, method) {
    return (args) => {
      record.push({ scope, method, args });
      return Promise.resolve(undefined);
    };
  }

  const tx = {
    assessment: {
      update: recorder('tx', 'assessment.update'),
      findFirst: () =>
        Promise.resolve({
          id: 'a1',
          status: 'DRAFT',
          versions: [
            {
              id: 'v1',
              versionNumber: 1,
              title: 'Reseaux evaluation',
              durationMinutes: 60,
              totalPoints: 1,
              maxAttempts: 1,
              assignedClasses: [{ id: 'c1' }],
              openAt: null,
              closeAt: null,
            },
          ],
        }),
    },
    question: {
      findFirst: (args) => {
        record.push({ scope: 'tx', method: 'question.findFirst', args });
        return Promise.resolve({
          id: 'q1',
          type: 'SHORT_TEXT',
          gradingConfig: {},
        });
      },
      create: (args) => {
        record.push({ scope: 'tx', method: 'question.create', args });
        return Promise.resolve({ id: 'q1' });
      },
      update: recorder('tx', 'question.update'),
      findMany: (args) => {
        record.push({ scope: 'tx', method: 'question.findMany', args });
        return Promise.resolve([]);
      },
    },
    questionOption: {
      createMany: recorder('tx', 'questionOption.createMany'),
      deleteMany: recorder('tx', 'questionOption.deleteMany'),
    },
    acceptedAnswer: {
      createMany: (args) => {
        record.push({ scope: 'tx', method: 'acceptedAnswer.createMany', args });
        return Promise.resolve(undefined);
      },
      deleteMany: recorder('tx', 'acceptedAnswer.deleteMany'),
      findMany: (args) => {
        record.push({ scope: 'tx', method: 'acceptedAnswer.findMany', args });
        return Promise.resolve([
          { id: 'aa1', value: '  R\u00E9seaux  ' },
          { id: 'aa2', value: 'OSPF' },
        ]);
      },
      update: (args) => {
        record.push({ scope: 'tx', method: 'acceptedAnswer.update', args });
        return Promise.resolve(undefined);
      },
    },
    assessmentVersion: { update: recorder('tx', 'assessmentVersion.update') },
  };

  const client = {
    $transaction: (fn) => fn(tx),
    assessment: {
      update: recorder('root', 'assessment.update'),
      findFirst: () =>
        Promise.resolve({
          id: 'a1',
          status: 'DRAFT',
          versions: [
            {
              id: 'v1',
              versionNumber: 1,
              title: 'Reseaux evaluation',
              durationMinutes: 60,
              totalPoints: 1,
              maxAttempts: 1,
              assignedClasses: [{ id: 'c1' }],
              openAt: null,
              closeAt: null,
            },
          ],
        }),
    },
    question: {
      findMany: (args) => {
        record.push({ scope: 'root', method: 'question.findMany', args });
        return Promise.resolve([
          {
            id: 'q1',
            position: 1,
            type: 'SHORT_TEXT',
            points: 1,
            gradingConfig: {
              matchMode: 'EXACT_AFTER_NORMALIZATION',
              trimWhitespace: true,
              caseSensitive: false,
            },
            accepted: [{ id: 'aa1', value: '  OSPF  ' }],
          },
        ]);
      },
      findFirst: () => Promise.resolve({ id: 'q1' }),
    },
    assessmentVersion: { update: recorder('root', 'assessmentVersion.update') },
  };

  return { prismaMock: client, calls: record };
});

vi.mock('../../../core/config/prisma.js', () => ({ default: prismaMock }));

vi.mock('../../../core/utils/audit.service.js', () => ({
  AuditAction: new Proxy({}, { get: (_t, key) => String(key) }),
  AuditService: { log: vi.fn().mockResolvedValue(undefined) },
}));

const { QuestionService } = await import('../services/question.service.js');
const { AssessmentService } = await import('../services/assessment.service.js');

/** @param {string} method @returns {object[]} */
const callsFor = (method) => calls.filter((call) => call.method === method);

beforeEach(() => {
  calls.length = 0;
});

describe('createQuestion — normalizedValue is derived, not copied', () => {
  it('canonicalises each accepted answer under the question policy', async () => {
    await QuestionService.createQuestion({
      teacherId: 't1',
      assessmentId: 'a1',
      data: {
        type: 'SHORT_TEXT',
        prompt: 'Quel protocole ?',
        points: 1,
        gradingConfig: { trimWhitespace: true, caseSensitive: false },
        acceptedAnswers: [{ value: '  OSPF  ' }, { value: 'RIP' }],
      },
    });

    const [create] = callsFor('acceptedAnswer.createMany');
    expect(create.args.data.map((row) => row.value)).toEqual([
      '  OSPF  ',
      'RIP',
    ]);
    // The authored text is preserved; only the internal form changes.
    expect(create.args.data.map((row) => row.normalizedValue)).toEqual([
      'ospf',
      'rip',
    ]);
  });

  it('folds case with no flags at all, because !caseSensitive holds', async () => {
    await QuestionService.createQuestion({
      teacherId: 't1',
      assessmentId: 'a1',
      data: {
        type: 'SHORT_TEXT',
        prompt: 'Quel protocole ?',
        points: 1,
        acceptedAnswers: [{ value: '  OSPF  ' }],
      },
    });

    const [create] = callsFor('acceptedAnswer.createMany');
    // No trim and no collapse, so the spaces survive; the case still folds
    // because § 6.2 step 5 reads an absent caseSensitive as false.
    expect(create.args.data[0].normalizedValue).toBe('  ospf  ');
  });

  it('uses the command policy for a command question', async () => {
    await QuestionService.createQuestion({
      teacherId: 't1',
      assessmentId: 'a1',
      data: {
        type: 'CISCO_CLI',
        prompt: 'Configure Gi0/1',
        points: 1,
        gradingConfig: { caseSensitive: false },
        acceptedAnswers: [{ value: '  NO   SHUTDOWN  ' }],
      },
    });

    const [create] = callsFor('acceptedAnswer.createMany');
    // § 6.6 trims and collapses unconditionally.
    expect(create.args.data[0].normalizedValue).toBe('no shutdown');
  });
});

describe('updateQuestion — replacement and policy change', () => {
  it('recomputes when the answers are replaced', async () => {
    await QuestionService.updateQuestion({
      teacherId: 't1',
      assessmentId: 'a1',
      questionId: 'q1',
      data: {
        acceptedAnswers: [{ value: '  STATIC  ' }],
        gradingConfig: { trimWhitespace: true, caseSensitive: false },
      },
    });

    const [create] = callsFor('acceptedAnswer.createMany');
    expect(create.args.data[0].value).toBe('  STATIC  ');
    expect(create.args.data[0].normalizedValue).toBe('static');
  });

  it('rebuilds stored forms when only the policy changes', async () => {
    // No `acceptedAnswers`: the rows survive, but the policy they were
    // canonicalised under does not. Leaving them alone would grade the next
    // attempt under a config the teacher just changed.
    await QuestionService.updateQuestion({
      teacherId: 't1',
      assessmentId: 'a1',
      questionId: 'q1',
      data: {
        gradingConfig: {
          stripAccents: true,
          trimWhitespace: true,
          caseSensitive: false,
        },
      },
    });

    expect(callsFor('acceptedAnswer.createMany')).toHaveLength(0);

    const updates = callsFor('acceptedAnswer.update');
    expect(updates).toHaveLength(2);
    expect(updates.map((call) => call.args.data.normalizedValue)).toEqual([
      'reseaux',
      'ospf',
    ]);
  });

  it('does not touch answers when neither policy nor answers change', async () => {
    await QuestionService.updateQuestion({
      teacherId: 't1',
      assessmentId: 'a1',
      questionId: 'q1',
      data: { prompt: 'Nouveau titre' },
    });

    expect(callsFor('acceptedAnswer.createMany')).toHaveLength(0);
    expect(callsFor('acceptedAnswer.update')).toHaveLength(0);
  });
});

describe('publishAssessment — recomputes from the authored value', () => {
  it('rewrites every accepted answer under the version policy', async () => {
    await AssessmentService.publishAssessment({
      teacherId: 't1',
      assessmentId: 'a1',
    });

    expect(callsFor('acceptedAnswer.update')).toHaveLength(1);
    expect(callsFor('acceptedAnswer.update')[0].args).toEqual({
      where: { id: 'aa1' },
      // Authored "  OSPF  " under trim + case-insensitive.
      data: { normalizedValue: 'ospf' },
    });
  });

  it('recomputes rather than trusting the stored form', async () => {
    // The fixture row could have carried any stale value; the service must not
    // read it, which is why the update payload is derived from `value` alone.
    const publishCall = callsFor('acceptedAnswer.update')[0];
    expect(publishCall).toBeUndefined();

    await AssessmentService.publishAssessment({
      teacherId: 't1',
      assessmentId: 'a1',
    });

    const [update] = callsFor('acceptedAnswer.update');
    expect(update.args.data.normalizedValue).not.toBe('  OSPF  ');
    expect(update.args.data.normalizedValue).toBe('ospf');
  });
});
