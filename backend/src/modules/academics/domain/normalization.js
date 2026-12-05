/**
 * Answer normalization — the single place `business_rules.md` § 6.2 (short text)
 * and § 6.6 (commands) is implemented.
 *
 * ## Why this exists
 *
 * `AcceptedAnswer` carries two columns: `value` (what the teacher authored, shown
 * and edited) and `normalizedValue` (the canonical form grading compares). Until
 * now the service wrote the authored value into both, so the column named
 * "normalized" held nothing normalized — contradicting `database_schema.md`
 * § 2.12 and the field's own doc comment ("Computed at publish with the
 * question's normalization policy").
 *
 * ## What is deliberately NOT here
 *
 * § 6.2's closing line forbids stemming, synonym expansion, punctuation removal
 * beyond the explicit options, and fuzzy/Levenshtein matching. § 6.6 forbids
 * reordering or removing tokens. None of those appear below, by design.
 *
 * ### Comments are never stripped
 *
 * § 6.6 step 5 used to permit comment removal behind a `stripComments` flag.
 * That option was **withdrawn on 2026-12-02** (option B of the Phase 2 Slice 2
 * review): no question type strips comments, so `#`, `//` and Cisco `!` all stay
 * in the text and matching sees them.
 *
 * `stripComments` was also removed from the schema's list of *known* fields. The
 * object still ends in `.passthrough()`, so an existing config that carries the
 * key is accepted and the key is preserved — as an unknown field, with no
 * meaning. This module never reads it: a stored `stripComments: true` changes
 * nothing here, and a config without the key behaves identically.
 *
 * ### Trailing punctuation remains a gap
 *
 * § 6.6 step 4 says a single trailing `;`, `\` or comma may be stripped by
 * "config flags", but `gradingConfig` defines no such flag. Inventing a name
 * would invent policy, so it is not implemented and stays an open decision.
 *
 * ## Conditional steps
 *
 * Every § 6.2 step is gated on its own flag being `true`. An absent flag means
 * the step does not run: no default is invented anywhere in this file, with one
 * exception that the rules themselves spell out — case folding.
 *
 * § 6.2 step 5 and § 6.6 step 3 are both written as `!caseSensitive`, so an
 * absent key reads the same as `false`: the text is lowercased. Only an explicit
 * `caseSensitive: true` preserves the original casing. That is not an invented
 * default; it is what the documented expression evaluates to, and it is the
 * behaviour the authoring UI proposes so storage and comparison agree.
 */

/** What kind of comparison a question type needs. */
export const ANSWER_KIND = Object.freeze({
  /** § 6.2 — free text. */
  TEXT: 'TEXT',
  /** § 6.6 — PowerShell, Linux shell, Cisco CLI. */
  COMMAND: 'COMMAND',
  /** § 6.3/§ 6.4 — options, so there is no text to normalize. */
  CHOICE: 'CHOICE',
});

/** Unicode combining marks (the accents NFD splits off). */
const COMBINING_MARKS = /\p{M}/gu;

/** Non-breaking space, per § 6.2 step 4 and § 6.6 step 1. */
const NBSP = /\u00A0/g;

/** Any run of whitespace, including tabs and newlines. */
const WHITESPACE_RUN = /\s+/g;

/**
 * Typographic → ASCII quotes, § 6.6 step 2.
 *
 * The rule text names the glyphs but the document's byte encoding is corrupted
 * (mojibake), so this covers the standard typographic set rather than guessing
 * which five the original list held. A plain ASCII quote is left untouched.
 */
const TYPOGRAPHIC_QUOTES = [
  [/\u201C/g, '"'], // “
  [/\u201D/g, '"'], // ”
  [/\u201E/g, '"'], // „
  [/\u201F/g, '"'], // ‟
  [/\u2033/g, '"'], // ″
  [/\u2018/g, "'"], // ‘
  [/\u2019/g, "'"], // ’
  [/\u201A/g, "'"], // ‚
  [/\u201B/g, "'"], // ‛
  [/\u2032/g, "'"], // ′
];

/**
 * @param {unknown} value
 * @returns {string}
 */
function asText(value) {
  return typeof value === 'string' ? value : '';
}

/**
 * Replaces NBSP with a normal space and collapses every whitespace run to one
 * space. Shared by both policies; they differ only in when it is applied.
 *
 * @param {string} text
 * @returns {string}
 */
function collapseWhitespace(text) {
  return text.replace(NBSP, ' ').replace(WHITESPACE_RUN, ' ');
}

/**
 * `business_rules.md` § 6.2 — short text, steps applied in the documented order.
 *
 * 1. `unicodeNormalize: 'NFKC'` → NFKC
 * 2. `stripAccents: true`       → NFD, then drop combining marks
 * 3. `trimWhitespace: true`     → trim both ends
 * 4. `collapseWhitespace: true` → NBSP to space, runs to one space
 * 5. `caseSensitive !== true` → lowercase
 *
 * @param {unknown} value
 * @param {Record<string, unknown>} [config] the question's `gradingConfig`
 * @returns {string}
 */
export function normalizeShortText(value, config = {}) {
  let text = asText(value);
  const options = config ?? {};

  if (options.unicodeNormalize === 'NFKC') {
    text = text.normalize('NFKC');
  }

  if (options.stripAccents === true) {
    text = text.normalize('NFD').replace(COMBINING_MARKS, '');
  }

  if (options.trimWhitespace === true) {
    text = text.trim();
  }

  if (options.collapseWhitespace === true) {
    text = collapseWhitespace(text);
  }

  if (options.caseSensitive !== true) {
    text = text.toLowerCase();
  }

  return text;
}

/**
 * `business_rules.md` § 6.6 — command questions.
 *
 * Steps 1 and 2 are **unconditional** here: the rule text writes them with no
 * conditional clause, unlike every step in § 6.2. Only case folding is gated.
 *
 * 1. trim, with NBSP and tabs treated as spaces and runs collapsed to one space
 * 2. typographic quotes → ASCII quotes
 * 3. `caseSensitive !== true` → lowercase
 *
 * Tokens are never reordered or removed, and no comment stripping happens.
 *
 * @param {unknown} value
 * @param {Record<string, unknown>} [config] the question's `gradingConfig`
 * @returns {string}
 */
export function normalizeCommand(value, config = {}) {
  let text = asText(value);
  const options = config ?? {};

  text = collapseWhitespace(text).trim();

  for (const [pattern, replacement] of TYPOGRAPHIC_QUOTES) {
    text = text.replace(pattern, replacement);
  }

  if (options.caseSensitive !== true) {
    text = text.toLowerCase();
  }

  return text;
}

/**
 * The canonical form of one accepted answer under one question's policy.
 *
 * Choice questions have no text to match, so the authored value is returned
 * unchanged rather than lowercased or trimmed into something a grader might
 * later mistake for a comparable answer.
 *
 * @param {object} input
 * @param {string} input.kind one of `ANSWER_KIND`
 * @param {unknown} input.value the authored answer
 * @param {Record<string, unknown>} [input.gradingConfig]
 * @returns {string}
 */
export function normalizeAcceptedAnswer({ kind, value, gradingConfig } = {}) {
  if (kind === ANSWER_KIND.TEXT)
    return normalizeShortText(value, gradingConfig);
  if (kind === ANSWER_KIND.COMMAND)
    return normalizeCommand(value, gradingConfig);
  return asText(value);
}
