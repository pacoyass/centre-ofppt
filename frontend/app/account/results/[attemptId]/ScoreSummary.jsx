import { StatusPill } from "@/components/ui/status-pill";

/**
 * The published score, as the largest thing on the result page.
 *
 * Split out of `page.jsx` so it can be rendered with fixtures. It only runs on
 * the published path — BR-7.3 means an unpublished result never reaches this
 * component at all, and the page renders "not published yet" instead, so there
 * is no branch here that could leak a score early.
 */
export function ScoreSummary({ summary }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-6 border-y border-topos-line py-6">
      <div>
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-topos-ink-subtle">
          Your score
        </p>
        {summary ? (
          <p className="mt-2 flex items-baseline gap-2 font-topos-display text-4xl font-semibold text-topos-ink tabular-nums">
            {summary.score ?? "—"}
            <span className="text-lg font-normal text-topos-ink-muted">
              / {summary.maxScore ?? "—"}
            </span>
          </p>
        ) : (
          <p className="mt-2 text-sm text-topos-ink-muted">
            No summary available.
          </p>
        )}
      </div>

      <div className="flex flex-col items-start gap-2 sm:items-end">
        <StatusPill tone="success">Published</StatusPill>
        {summary ? (
          <p className="text-sm text-topos-ink-muted tabular-nums">
            {summary.percentage ?? "—"}%
          </p>
        ) : null}
      </div>
    </div>
  );
}
