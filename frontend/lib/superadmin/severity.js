import { ATTENTION_INDICATORS, THRESHOLDS } from "./thresholds";

/**
 * Severity of one indicator value: `"danger"`, `"warning"`, `"success"` or
 * `null`.
 *
 * `null` is load-bearing and separate from `"success"`: it means the value could
 * not be measured (the aggregate was unavailable, or the figure arrived as
 * `null`). The console must never render that as "all clear" - a platform nobody
 * measured is not a healthy platform.
 *
 * @param {string} indicator key of `THRESHOLDS`
 * @param {unknown} value the measured figure
 * @returns {"danger"|"warning"|"success"|null}
 */
export function severityFor(indicator, value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;

  const rule = THRESHOLDS[indicator];
  if (!rule) return null;

  // Danger is checked first: a value past both boundaries is at least as bad as
  // the warning, and the band must not understate it.
  if (rule.dangerBelow !== undefined && value < rule.dangerBelow)
    return "danger";
  if (rule.dangerAbove !== undefined && value > rule.dangerAbove)
    return "danger";
  if (rule.warningBelow !== undefined && value < rule.warningBelow) {
    return "warning";
  }
  if (rule.warningAbove !== undefined && value > rule.warningAbove) {
    return "warning";
  }

  return "success";
}

/** Danger outranks warning when the band sorts its items. */
const SEVERITY_RANK = Object.freeze({ danger: 0, warning: 1 });

/**
 * The indicators that need attention, most severe first, capped at three.
 *
 * An unmeasured indicator is skipped entirely - it is neither a problem nor a
 * reassurance, so it does not occupy one of the three slots. `success` entries are
 * skipped too: the band lists what is wrong, and the "all clear" line is produced
 * by `attentionState` when nothing is.
 *
 * @param {Record<string, unknown>} values indicator values by key
 * @returns {Array<{ id: string, severity: "danger"|"warning" }>}
 */
export function selectAttentionIndicators(values = {}) {
  const items = [];

  for (const id of ATTENTION_INDICATORS) {
    const severity = severityFor(id, values?.[id]);
    if (severity === null || severity === "success") continue;
    items.push({ id, severity });
  }

  items.sort(
    (left, right) =>
      SEVERITY_RANK[left.severity] - SEVERITY_RANK[right.severity],
  );

  return items.slice(0, 3);
}

/**
 * What the band should say, as one of four states.
 *
 * - `attention`   at least one measured indicator is danger or warning
 * - `clear`       every indicator was measured and none tripped
 * - `partial`     nothing tripped, but at least one indicator could not be read
 * - `unavailable` nothing could be read at all
 *
 * `partial` exists so the band never states a clean bill of health it did not
 * earn: "no indicator needs attention" would be a claim about indicators that were
 * not checked.
 *
 * @param {Record<string, unknown>} values indicator values by key
 * @returns {{ state: "attention"|"clear"|"partial"|"unavailable",
 *   items: Array<{ id: string, severity: string }>, unmeasured: number }}
 */
export function attentionState(values = {}) {
  const items = selectAttentionIndicators(values);
  const unmeasured = ATTENTION_INDICATORS.filter(
    (id) => severityFor(id, values?.[id]) === null,
  ).length;

  if (items.length > 0) return { state: "attention", items, unmeasured };
  if (unmeasured === 0) return { state: "clear", items, unmeasured };
  if (unmeasured === ATTENTION_INDICATORS.length) {
    return { state: "unavailable", items, unmeasured };
  }

  return { state: "partial", items, unmeasured };
}
