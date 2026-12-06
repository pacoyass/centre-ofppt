import "server-only";
import { cookies } from "next/headers";
import { DEFAULT_LOCALE, resolveLocale } from "./config.js";
import { LOCALE_COOKIE } from "./index.js";

/**
 * The visitor's locale, read from their cookie.
 *
 * Server-only: `cookies()` cannot be called in a Client Component, and the
 * `server-only` import makes that a build error rather than a runtime surprise.
 *
 * A missing, empty or unrecognised cookie resolves to `DEFAULT_LOCALE` (French),
 * which is the owner decision of 2026-12-06. This never throws: the layout must
 * render for a first-time visitor who has no preference yet.
 *
 * Reading cookies here costs nothing extra — the root layout already awaits
 * `headers()` for the CSP nonce, so the tree is dynamic either way.
 */
export async function readLocale() {
  const store = await cookies();
  return resolveLocale(store.get(LOCALE_COOKIE)?.value ?? DEFAULT_LOCALE);
}

/**
 * The locale to *act* on when translating, kept separate from `readLocale` so the
 * intent is explicit at each call site.
 */
export async function readTranslatorLocale() {
  return readLocale();
}
