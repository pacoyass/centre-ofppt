/**
 * First glyph for an avatar monogram, falling back to the email when the
 * display name carries no usable text.
 *
 * `??` was not enough here: an account created from an invitation comes back
 * with `name: ""` (not `null`), so `(name ?? email).charAt(0)` produced `""`
 * and the avatar rendered as an empty circle — see /superadmin → "Recently
 * created accounts", where every seeded account showed its letter and the
 * invited one showed nothing. Whitespace-only names are treated like empty
 * ones for the same reason.
 *
 * @param {unknown} name    Display name, possibly "", "   ", null or missing.
 * @param {unknown} email   Fallback source; its first letter is used instead.
 * @param {string}  [fallback] Glyph when neither source has a character.
 * @returns {string} A single uppercase character.
 */
export function monogramInitial(name, email, fallback = "?") {
  for (const candidate of [name, email]) {
    const text = typeof candidate === "string" ? candidate.trim() : "";
    if (text) {
      return text.charAt(0).toUpperCase();
    }
  }

  return fallback;
}
