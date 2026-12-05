/**
 * Authoring-length limits for `gradingConfig`.
 *
 * `business_rules.md` § 6.6 measured that the dominant cost of `TOKEN_GROUPS` is
 * not the cover search but tokenizing the authored alternatives on every grade
 * call: `groups × alternatives × altTokens`. At the configurable maximum
 * (20 groups × 20 alternatives) a 2000-character alternative costs ~50 ms per
 * submission even when nothing matches. The owner therefore fixed a limit of
 * **500 characters** per authored string (2026-12-02).
 *
 * ## Why this is not a `z.string().max()` in the schema
 *
 * A schema max would reject a config that already holds a longer value, because
 * `PATCH` replaces `gradingConfig` wholesale — a teacher could no longer save an
 * unrelated change to such a question. The requirement is narrower: an existing
 * over-limit value must stay readable and editable **as long as it is unchanged**,
 * and any *new* value above the limit must be refused.
 *
 * Zod cannot express "unchanged compared to the stored document", so the rule
 * lives here as a pure function that the service calls with both the incoming and
 * the stored config. That keeps the check testable without a database, and it
 * keeps the schema permissive so unknown and legacy keys still pass through.
 *
 * `ANSWER_MAX_CHARS` is a limit on one student `textAnswer`, recorded here so the
 * constant has one home. It is enforced in `schemas/answer.schemas.js` — the
 * autosave batch, which is the only path that accepts a student's text today
 * (2026-12-02). A submit schema does not exist; when one is built it reaches the
 * same stored text and must apply the same bound.
 */

/** Owner decision, 2026-12-02. */
export const AUTHORING_LIMITS = Object.freeze({
  /** Maximum characters for one `groups[].anyOf[]` string. */
  ANYOF_MAX_CHARS: 500,
  /** Maximum characters for one forbidden sequence/pattern string. */
  FORBIDDEN_MAX_CHARS: 500,
  /**
   * Maximum characters for one student `textAnswer`, enforced by the autosave
   * batch (`schemas/answer.schemas.js`). Not a grading limit.
   */
  ANSWER_MAX_CHARS: 2000,
});

/**
 * Every authored string of a config with its JSON path.
 *
 * Paths use index positions rather than ids so a rename is treated as a change,
 * which is the honest reading of "unchanged".
 *
 * @param {Record<string, unknown>|null|undefined} config
 * @returns {Array<{ path: string, value: string, limit: number, kind: string }>}
 */
export function authoredStrings(config) {
  const found = [];
  const source = config ?? {};

  const groups = Array.isArray(source.groups) ? source.groups : [];

  for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
    const anyOf = Array.isArray(groups[groupIndex]?.anyOf)
      ? groups[groupIndex].anyOf
      : [];

    for (let altIndex = 0; altIndex < anyOf.length; altIndex += 1) {
      const value = anyOf[altIndex];
      if (typeof value !== 'string') continue;

      found.push({
        path: `groups[${groupIndex}].anyOf[${altIndex}]`,
        value,
        limit: AUTHORING_LIMITS.ANYOF_MAX_CHARS,
        kind: 'anyOf',
      });
    }
  }

  const forbidden = Array.isArray(source.forbidden) ? source.forbidden : [];

  for (let ruleIndex = 0; ruleIndex < forbidden.length; ruleIndex += 1) {
    const rule = forbidden[ruleIndex];

    for (const key of ['sequences', 'patterns']) {
      const list = Array.isArray(rule?.[key]) ? rule[key] : [];

      for (let itemIndex = 0; itemIndex < list.length; itemIndex += 1) {
        const value = list[itemIndex];
        if (typeof value !== 'string') continue;

        found.push({
          path: `forbidden[${ruleIndex}].${key}[${itemIndex}]`,
          value,
          limit: AUTHORING_LIMITS.FORBIDDEN_MAX_CHARS,
          kind: 'forbidden',
        });
      }
    }
  }

  return found;
}

/**
 * Authored strings that are too long **and are not a pre-existing value**.
 *
 * A value is grandfathered when the stored config has a string at the same path
 * with the same text. Anything else — a new string, an edit of a long string, or
 * a long string moved to a different index — is a violation.
 *
 * @param {object} input
 * @param {Record<string, unknown>|null|undefined} input.next the incoming config
 * @param {Record<string, unknown>|null|undefined} [input.previous] the stored config
 * @returns {Array<{ path: string, length: number, limit: number, message: string }>}
 */
export function collectLengthViolations({ next, previous } = {}) {
  const stored = new Map(
    authoredStrings(previous).map((entry) => [entry.path, entry.value]),
  );

  return authoredStrings(next)
    .filter((entry) => entry.value.length > entry.limit)
    .filter((entry) => stored.get(entry.path) !== entry.value)
    .map((entry) => ({
      path: entry.path,
      length: entry.value.length,
      limit: entry.limit,
      message: `An accepted form must be at most ${entry.limit} characters (${entry.kind})`,
    }));
}
