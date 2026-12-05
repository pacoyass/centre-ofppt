/**
 * Presentation helpers for the classes feature.
 *
 * Instants arrive from the backend as UTC ISO-8601 strings; BR-0.3 keeps
 * `Africa/Casablanca` strictly as a presentation concern, so the conversion
 * happens here and nowhere else. A missing or unparseable value renders as an
 * em dash rather than "Invalid Date".
 */

const DATE_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "Africa/Casablanca",
});

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Africa/Casablanca",
});

/**
 * @param {string|null|undefined} iso
 * @returns {string}
 */
export function formatDate(iso) {
  if (!iso) return "—";

  const value = new Date(iso);
  return Number.isNaN(value.getTime()) ? "—" : DATE_FORMATTER.format(value);
}

/**
 * @param {string|null|undefined} iso
 * @returns {string}
 */
export function formatDateTime(iso) {
  if (!iso) return "—";

  const value = new Date(iso);
  return Number.isNaN(value.getTime())
    ? "—"
    : DATE_TIME_FORMATTER.format(value);
}
