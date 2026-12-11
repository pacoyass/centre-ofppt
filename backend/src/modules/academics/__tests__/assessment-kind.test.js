import { describe, expect, it } from 'vitest';

import {
  ASSESSMENT_KINDS,
  createAssessmentSchema,
  updateAssessmentSchema,
} from '../schemas/assessment.schemas.js';
import { toAssessmentDTO } from '../serializers/assessment.serializer.js';

/**
 * The assessment kind — theoretical or practical.
 *
 * Three properties matter and each is a different layer:
 *
 * - **it is required at creation**, because it decides which wizard flow the assessment
 *   gets and the two flows hold records the other forbids;
 * - **it is answered once**, because every row written before the column existed has none,
 *   and a second answer would be a conversion that has to decide what becomes of those
 *   records;
 * - **it is passed through as `null`**, never defaulted, so the editor asks rather than
 *   presenting the wrong flow for an assessment that may hold the other one's work.
 *
 * The schema is pure Zod and the serializer is pure shaping, so both run without a
 * database. The service's write path is covered by `assessment-kind-service.test.js`,
 * which needs a Prisma double.
 */

const MINIMAL_BODY = {
  type: 'EXERCISE',
  title: 'TP MQTT',
};

describe('the kind is required when an assessment is created', () => {
  it('accepts either kind', () => {
    for (const kind of ASSESSMENT_KINDS) {
      const result = createAssessmentSchema.safeParse({
        body: { ...MINIMAL_BODY, kind },
      });
      expect(result.success, kind).toBe(true);
      expect(result.data.body.kind, kind).toBe(kind);
    }
  });

  it('refuses a body without one', () => {
    const result = createAssessmentSchema.safeParse({ body: MINIMAL_BODY });

    expect(result.success).toBe(false);
  });

  it('refuses a kind the backend does not know', () => {
    for (const kind of ['THEORY', 'PRACTICAL ', 'practical', 'MIXED', '']) {
      const result = createAssessmentSchema.safeParse({
        body: { ...MINIMAL_BODY, kind },
      });
      expect(result.success, JSON.stringify(kind)).toBe(false);
    }
  });

  it('offers no mixed kind', () => {
    // A mixed assessment would need both editors, and the two flows exist precisely
    // because those records are not interchangeable.
    expect([...ASSESSMENT_KINDS]).toEqual(['THEORETICAL', 'PRACTICAL']);
  });
});

describe('the kind is settable once, on an assessment that has none', () => {
  it('accepts it on its own', () => {
    const result = updateAssessmentSchema.safeParse({
      params: { assessmentId: 'a1' },
      body: { kind: 'THEORETICAL' },
    });

    expect(result.success).toBe(true);
  });

  it('accepts it beside the fields it shares a save with', () => {
    const result = updateAssessmentSchema.safeParse({
      params: { assessmentId: 'a1' },
      body: { kind: 'PRACTICAL', title: 'TP', durationMinutes: 45 },
    });

    expect(result.success).toBe(true);
  });

  it('refuses a kind the backend does not know', () => {
    const result = updateAssessmentSchema.safeParse({
      params: { assessmentId: 'a1' },
      body: { kind: 'SOMETHING' },
    });

    expect(result.success).toBe(false);
  });

  it('still refuses a body that carries nothing', () => {
    const result = updateAssessmentSchema.safeParse({
      params: { assessmentId: 'a1' },
      body: {},
    });

    expect(result.success).toBe(false);
  });
});

describe('the DTO passes the kind through without inventing one', () => {
  const row = (kind) => ({
    id: 'a1',
    type: 'EXERCISE',
    status: 'DRAFT',
    kind,
    versions: [{ id: 'v1', title: 'TP', maxAttempts: 1, totalPoints: 0 }],
  });

  it('keeps each known kind', () => {
    for (const kind of ASSESSMENT_KINDS) {
      expect(toAssessmentDTO(row(kind)).kind, kind).toBe(kind);
    }
  });

  it('answers null for a row written before the column existed', () => {
    // Not "THEORETICAL". The editor reads this as "not answered" and asks; defaulting here
    // would present one flow for an assessment that may hold the other one's records, with
    // nothing left to tell the two apart.
    expect(toAssessmentDTO(row(null)).kind).toBeNull();
    expect(toAssessmentDTO(row(undefined)).kind).toBeNull();
  });

  it('answers null for a value it does not recognise', () => {
    for (const value of ['THEORY', 'practical', 42, {}, []]) {
      expect(
        toAssessmentDTO(row(value)).kind,
        JSON.stringify(value),
      ).toBeNull();
    }
  });

  it('leaves the other axis alone', () => {
    // `type` is how much the assessment counts for; the two must not be confused.
    const dto = toAssessmentDTO(row('PRACTICAL'));
    expect(dto.type).toBe('EXERCISE');
    expect(dto.kind).toBe('PRACTICAL');
  });
});
