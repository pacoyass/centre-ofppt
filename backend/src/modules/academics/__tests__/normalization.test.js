import { describe, expect, it } from 'vitest';

import {
  ANSWER_KIND,
  normalizeAcceptedAnswer,
  normalizeCommand,
  normalizeShortText,
} from '../domain/normalization.js';

/**
 * `business_rules.md` § 6.2 (short text) and § 6.6 (commands).
 *
 * The property under test is narrow and deliberate: a conditional step runs only
 * when its own flag says so. Most cases below therefore assert that an absent
 * flag leaves the text alone — an implementation that "helpfully" trimmed or
 * collapsed by default would pass a naive happy-path test and fail these.
 *
 * **Case folding is the documented exception and must not be read as one of
 * those.** § 6.2 step 5 and § 6.6 step 3 are written as `!caseSensitive`, which
 * evaluates to lowercase when the key is absent, exactly as it does for an
 * explicit `false`. Only `caseSensitive: true` preserves the original casing.
 * So "absent means no change" is the rule for `unicodeNormalize`,
 * `stripAccents`, `trimWhitespace` and `collapseWhitespace`, and **not** for
 * case folding. The authoring UI applies the same three-state rule, so what the
 * teacher sees and what storage/comparison do agree.
 *
 * Every non-ASCII character is written as a `\u` escape on purpose: this file
 * lives in a repository whose documents have already been corrupted once by a
 * mis-decoded encoding, and an escape cannot be mangled by a save.
 */

const E_ACUTE_UPPER = '\u00C9'; // E with acute
const E_GRAVE = '\u00E8'; // e with grave
const E_ACUTE = '\u00E9'; // e with acute
const NBSP = '\u00A0';
const THIRD = '\u2153'; // vulgar fraction one third
const FRACTION_SLASH = '\u2044';

describe('normalizeShortText — § 6.2 step order', () => {
  it('applies every step in the documented order when every flag is on', () => {
    // NFKC leaves these letters alone, stripAccents drops the accents, trim
    // removes the ends, collapse squeezes the NBSP run, lowercase folds the caps.
    expect(
      normalizeShortText(
        `  ${E_ACUTE_UPPER}l${E_GRAVE}ve${NBSP}${NBSP}${NBSP}R${E_ACUTE}seaux  `,
        {
          unicodeNormalize: 'NFKC',
          stripAccents: true,
          trimWhitespace: true,
          collapseWhitespace: true,
          caseSensitive: false,
        },
      ),
    ).toBe('eleve reseaux');
  });

  it('normalizes to NFKC only when the flag names NFKC', () => {
    // The compatibility character U+2153 becomes "1" + U+2044 + "3" under NFKC.
    expect(normalizeShortText(THIRD, { unicodeNormalize: 'NFKC' })).toBe(
      `1${FRACTION_SLASH}3`,
    );
    expect(normalizeShortText(THIRD, {})).toBe(THIRD);
    // Only NFKC is a documented value; anything else changes nothing.
    expect(normalizeShortText(THIRD, { unicodeNormalize: 'NFD' })).toBe(THIRD);
    expect(normalizeShortText(THIRD, { unicodeNormalize: true })).toBe(THIRD);
  });

  it('strips accents by decomposing first, so composed input also folds', () => {
    // caseSensitive is pinned true so this isolates the accent step: with the
    // documented !caseSensitive folding, an absent key would lowercase too.
    const keepCase = { stripAccents: true, caseSensitive: true };

    const composed = 'R\u00E9seaux';
    const decomposed = 'Re\u0301seaux';

    expect(normalizeShortText(composed, keepCase)).toBe('Reseaux');
    // Already-decomposed input must behave identically.
    expect(normalizeShortText(decomposed, keepCase)).toBe('Reseaux');
    // With no flags at all the accents survive, but the text is folded.
    expect(normalizeShortText(composed, {})).toBe('r\u00E9seaux');
  });

  it('trims only when asked, and leaves inner spacing to the collapse step', () => {
    expect(normalizeShortText('  a  b  ', { trimWhitespace: true })).toBe(
      'a  b',
    );
    expect(normalizeShortText('  a  b  ', {})).toBe('  a  b  ');
  });

  it('collapses whitespace runs and converts NBSP only when asked', () => {
    expect(
      normalizeShortText(`a${NBSP}${NBSP}b\t\tc`, {
        collapseWhitespace: true,
      }),
    ).toBe('a b c');
    expect(normalizeShortText(`a${NBSP}${NBSP}b`, {})).toBe(`a${NBSP}${NBSP}b`);
  });

  it('follows !caseSensitive: absent and false lowercase, true preserves', () => {
    // § 6.2 step 5 is written as !caseSensitive, so an absent key folds
    // exactly like an explicit false. Only true preserves the original casing.
    expect(normalizeShortText('ABC', {})).toBe('abc');
    expect(normalizeShortText('ABC', { caseSensitive: false })).toBe('abc');
    expect(normalizeShortText('ABC', { caseSensitive: true })).toBe('ABC');

    // A config with other flags but no caseSensitive still folds.
    expect(normalizeShortText('  ABC  ', { trimWhitespace: true })).toBe('abc');
  });

  it('returns an empty string for a non-string value instead of throwing', () => {
    expect(normalizeShortText(null, { trimWhitespace: true })).toBe('');
    expect(normalizeShortText(undefined)).toBe('');
    expect(normalizeShortText(42)).toBe('');
  });
});

describe('normalizeCommand — § 6.6', () => {
  it('trims and collapses whitespace unconditionally', () => {
    // No flag: § 6.6 step 1 is written without a conditional clause, unlike
    // every step in § 6.2.
    expect(normalizeCommand('  interface   gi0/1  ')).toBe('interface gi0/1');
  });

  it('treats NBSP and tabs as spaces', () => {
    expect(normalizeCommand(`ip${NBSP}address\t192.168.1.1`)).toBe(
      'ip address 192.168.1.1',
    );
  });

  it('replaces typographic quotes with ASCII unconditionally', () => {
    // Pinned case-sensitive so the assertion is about the quote glyphs alone.
    const keepCase = { caseSensitive: true };

    expect(normalizeCommand('banner motd \u201CHello\u201D', keepCase)).toBe(
      'banner motd "Hello"',
    );
    expect(normalizeCommand('description \u2018core\u2019', keepCase)).toBe(
      "description 'core'",
    );
    // ASCII quotes are already correct and must survive untouched.
    expect(normalizeCommand('banner "ok"', keepCase)).toBe('banner "ok"');
  });

  it('follows !caseSensitive: absent and false lowercase, true preserves', () => {
    // § 6.6 step 3 uses the same expression as § 6.2 step 5.
    expect(normalizeCommand('INTERFACE Gi0/1', {})).toBe('interface gi0/1');
    expect(normalizeCommand('INTERFACE Gi0/1', { caseSensitive: false })).toBe(
      'interface gi0/1',
    );
    expect(normalizeCommand('INTERFACE Gi0/1', { caseSensitive: true })).toBe(
      'INTERFACE Gi0/1',
    );
  });

  it('never reorders or removes tokens', () => {
    const input = 'ip address 192.168.1.1 255.255.255.0';
    expect(normalizeCommand(input, { caseSensitive: false })).toBe(input);
    // A trailing semicolon has no documented flag, so it is preserved.
    expect(normalizeCommand('no shutdown;', { caseSensitive: false })).toBe(
      'no shutdown;',
    );
  });
  /**
   * `stripComments` was withdrawn on 2026-12-02 and is no longer a known field.
   * A stored config may still carry it, so the normalizer must ignore it
   * completely: no comment marker is ever removed, whatever the key says.
   *
   * Cisco `!` is the case the rule text calls out — it is also a negation
   * operator, so stripping it would corrupt the command rather than tidy it.
   */
  it('ignores a stripComments key and never removes a comment', () => {
    const withFlag = { stripComments: true };
    const withoutFlag = {};

    const cisco = 'interface gi0/1 ! uplink to core';
    // Identical output with and without the key: the flag does nothing.
    expect(normalizeCommand(cisco, withFlag)).toBe(
      normalizeCommand(cisco, withoutFlag),
    );
    expect(normalizeCommand(cisco, withFlag)).toContain('!');

    const shell = 'ip addr   # management interface';
    expect(normalizeCommand(shell, withFlag)).toBe(
      normalizeCommand(shell, withoutFlag),
    );
    expect(normalizeCommand(shell, withFlag)).toContain('#');

    const powershell = 'Get-Process   // list running processes';
    expect(normalizeCommand(powershell, withFlag)).toBe(
      normalizeCommand(powershell, withoutFlag),
    );
    expect(normalizeCommand(powershell, withFlag)).toContain('//');
  });
});

describe('normalizeAcceptedAnswer — dispatch', () => {
  const config = { trimWhitespace: true, caseSensitive: false };

  it('routes text through § 6.2', () => {
    expect(
      normalizeAcceptedAnswer({
        kind: ANSWER_KIND.TEXT,
        value: '  OSPF  ',
        gradingConfig: config,
      }),
    ).toBe('ospf');
  });

  it('routes commands through § 6.6, which always trims', () => {
    expect(
      normalizeAcceptedAnswer({
        kind: ANSWER_KIND.COMMAND,
        value: '  NO SHUTDOWN  ',
        gradingConfig: { caseSensitive: false },
      }),
    ).toBe('no shutdown');
  });

  it('leaves a choice answer alone: there is no text to compare', () => {
    expect(
      normalizeAcceptedAnswer({
        kind: ANSWER_KIND.CHOICE,
        value: '  Keep  Me  ',
        gradingConfig: config,
      }),
    ).toBe('  Keep  Me  ');
  });
});
