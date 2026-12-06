/**
 * The locale set for TOPOS.
 *
 * Owner decision (2026-12-06): **French, Arabic and English, with French as the
 * default.** Recorded in `docs/architecture/app-completion-and-redesign-roadmap.md`.
 *
 * `SOURCE_LOCALE` is the language the code and the existing strings are written
 * in. It is *not* the default locale: a catalogue entry missing from `fr` falls
 * back to `en` because `en` is what the developer actually wrote, and a fallback
 * to a language nobody authored would invent text.
 */
export const DEFAULT_LOCALE = "fr";

/** English is the language the current UI strings are written in. */
export const SOURCE_LOCALE = "en";

/** Every locale the product ships. Order is the order shown in a switcher. */
export const LOCALES = ["fr", "ar", "en"];

/**
 * Right-to-left locales.
 *
 * Arabic is the only one. It is also the reason RTL is a later phase than the
 * catalogue: mirroring is a layout change, not a string change, and it needs the
 * translated strings to exist before it can be judged.
 */
export const RTL_LOCALES = ["ar"];

/** Narrow an arbitrary value to a supported locale. */
export function isLocale(value) {
  return typeof value === "string" && LOCALES.includes(value);
}

/**
 * The `dir` attribute for a locale. Defaults to `ltr` for anything unrecognised,
 * so a corrupted preference can never flip a page into a mirrored layout.
 */
export function directionOf(locale) {
  return isLocale(locale) && RTL_LOCALES.includes(locale) ? "rtl" : "ltr";
}

/**
 * Resolve a raw preference (a cookie value, a saved account setting) to a locale
 * the product supports, falling back to the default.
 *
 * Accepts the common messy shapes rather than trusting the caller: `fr-FR`
 * narrows to `fr`, and `undefined`, `""`, `null` and junk all become the default.
 */
export function resolveLocale(raw) {
  if (typeof raw !== "string") return DEFAULT_LOCALE;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) return DEFAULT_LOCALE;
  if (isLocale(trimmed)) return trimmed;
  // `fr-FR`, `ar-MA`, `en-GB`: the base language is what we support.
  const base = trimmed.split(/[-_]/)[0];
  return isLocale(base) ? base : DEFAULT_LOCALE;
}
