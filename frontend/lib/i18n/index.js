import {
  DEFAULT_LOCALE,
  directionOf,
  isLocale,
  LOCALES,
  resolveLocale,
  SOURCE_LOCALE,
} from "./config.js";
import { ar } from "./messages/ar.js";
import { en } from "./messages/en.js";
import { fr } from "./messages/fr.js";

/** Every catalogue, by locale. */
export const MESSAGES = { ar, en, fr };

/** Where a visitor's locale preference lives. Read server-side only. */
export const LOCALE_COOKIE = "topos-locale";

/**
 * Read a dotted key (`appeal.privateTitle`) out of a catalogue.
 *
 * Returns `undefined` rather than throwing when the path does not exist: a
 * missing translation is a content problem, not a crash, and `translate` decides
 * what to show instead.
 */
function lookup(catalogue, key) {
  if (typeof key !== "string" || key.length === 0) return undefined;
  let node = catalogue;
  for (const part of key.split(".")) {
    if (node === null || typeof node !== "object") return undefined;
    node = node[part];
  }
  return typeof node === "string" ? node : undefined;
}

/**
 * Substitute `{name}` placeholders.
 *
 * Only declared parameters are substituted, and an unknown placeholder is left
 * untouched instead of becoming `undefined` in the rendered sentence — a visible
 * `{total}` is a bug report, a silent "undefined" is not.
 */
function interpolate(template, vars) {
  if (!vars || typeof vars !== "object") return template;
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : match,
  );
}

/**
 * Translate a key for a locale.
 *
 * Resolution order, and each step is deliberate:
 *
 * 1. the requested locale;
 * 2. `SOURCE_LOCALE` (English) — the language the strings were actually written
 *    in, so a gap shows real copy rather than a placeholder;
 * 3. the key itself, so the gap is visible in the UI and greppable in the code.
 *
 * An unsupported locale falls back to `DEFAULT_LOCALE` before any of that, so a
 * corrupted cookie can never produce an empty page.
 */
export function translate(locale, key, vars) {
  const requested = resolveLocale(locale);
  const order = [requested, SOURCE_LOCALE, DEFAULT_LOCALE].filter(
    (value, index, all) => all.indexOf(value) === index,
  );

  for (const candidate of order) {
    const value = lookup(MESSAGES[candidate], key);
    if (value !== undefined) return interpolate(value, vars);
  }

  // Nothing anywhere: surface the key. Never return "".
  return typeof key === "string" ? key : "";
}

/**
 * A translator bound to one locale.
 *
 * `const t = getTranslator("fr"); t("appeal.privateTitle")`. Binding once per
 * render keeps call sites short and makes the locale explicit at the top of a
 * component instead of repeated in every string.
 */
export function getTranslator(locale) {
  const resolved = resolveLocale(locale);
  const t = (key, vars) => translate(resolved, key, vars);
  t.locale = resolved;
  t.dir = directionOf(resolved);
  return t;
}

/**
 * Every key in a catalogue, flattened to dotted paths.
 *
 * Used by the parity test, and by the Phase 2 migration to answer "what is still
 * untranslated?" without reading three files by eye.
 */
export function flattenKeys(catalogue, prefix = "") {
  const out = [];
  for (const [key, value] of Object.entries(catalogue ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object")
      out.push(...flattenKeys(value, path));
    else out.push(path);
  }
  return out.sort();
}

export {
  DEFAULT_LOCALE,
  directionOf,
  isLocale,
  LOCALES,
  resolveLocale,
  SOURCE_LOCALE,
};
