"use server";

import { cookies } from "next/headers";
import { isLocale, LOCALE_COOKIE, LOCALES } from "@/lib/i18n";

/**
 * Persist the visitor's language choice.
 *
 * ## Why this exists
 *
 * `readLocale()` resolves a preference from the `topos-locale` cookie, but until
 * this action nothing ever wrote that cookie — every visitor silently received
 * `DEFAULT_LOCALE` with no way to change it. A preference nobody can set is not a
 * feature, so this is the half that makes the rest reachable.
 *
 * ## Shape
 *
 * `(prevState, formData)` returning a state object, so a caller can drive it with
 * `useActionState` and a plain `<form>` — the project's rule for every mutation.
 *
 * ## Validation and cookie attributes
 *
 * The value is checked against `LOCALES` before it is written: this is a public,
 * unauthenticated action, and the cookie is user-controlled input that ends up
 * affecting routing and rendering. An unsupported value is refused rather than
 * stored, so a forged request cannot park junk in every subsequent request's
 * cookie header.
 *
 * `httpOnly` is on: only the server resolves the locale, so no script needs to
 * read it. `secure` follows production, `sameSite: "lax"` because this is set by
 * a same-site form post, and the one-year lifetime matches the fact that a
 * language choice does not expire. `path: "/"` because every route reads it.
 *
 * The account-level preference (the owner decision's "per account" half) is not
 * stored here: it needs a column on the user record, which is a schema change and
 * its own decision. Per-session is what this delivers, and it is what the
 * roadmap's precedence order puts last, so nothing has to be undone later.
 */
export async function setLocaleAction(_prevState, formData) {
  const requested = formData.get("locale");

  if (!isLocale(requested)) {
    return { error: "unsupported-locale" };
  }

  const cookieStore = await cookies();
  cookieStore.set(LOCALE_COOKIE, requested, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });

  return { locale: requested };
}

/** The locales a switcher may offer. Exported so a UI never hardcodes the list. */
export async function listLocales() {
  return LOCALES;
}
