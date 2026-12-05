import Link from "next/link";

import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { StartAssessmentForm } from "./StartAssessmentForm";

/**
 * One assessment as a ruled list entry.
 *
 * Split out of `page.jsx` for two reasons: the row is presentation with no data
 * fetching, so it can be rendered on its own with fixtures; and the list page
 * was carrying four helpers that only this row uses.
 *
 * The only state that gets an explanatory sentence is one where the interface
 * would otherwise leave a hole — a submitted attempt has no score visible, and
 * silence there reads as a bug rather than as BR-7.3.
 */

const STATE_LABELS = {
  AVAILABLE: "Available",
  IN_PROGRESS: "In progress",
  SUBMITTED: "Submitted",
  RESULT_PUBLISHED: "Result available",
  CLOSED: "Closed",
};

const STATE_TONES = {
  AVAILABLE: "brand",
  IN_PROGRESS: "info",
  SUBMITTED: "warning",
  RESULT_PUBLISHED: "success",
  CLOSED: "neutral",
};

const STATE_NOTES = {
  IN_PROGRESS: "Saved as you answer.",
  SUBMITTED:
    "Your answers are in. The score appears here once your teacher publishes it.",
};

/** A short, human window: `10 Nov 14:00 → 10 Nov 16:00`, or the open end. */
function formatWindow(openAt, closeAt) {
  const format = (value) => {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return new Intl.DateTimeFormat("fr-MA", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: "Africa/Casablanca",
    }).format(date);
  };

  const open = format(openAt);
  const close = format(closeAt);

  if (open && close) return `${open} → ${close}`;
  if (open) return `From ${open}`;
  if (close) return `Until ${close}`;
  return "No time limit";
}

/** Everything about one assessment that is not its title or its state. */
function metaFor(item) {
  return [
    item.type === "EXAM" ? "Exam" : "Exercise",
    item.durationMinutes ? `${item.durationMinutes} min` : "untimed",
    item.totalPoints ? `${item.totalPoints} points` : null,
    formatWindow(item.openAt, item.closeAt),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Where one row's action may point, if anywhere. */
function RowAction({ item }) {
  if (item.state === "AVAILABLE") {
    return <StartAssessmentForm versionId={item.versionId} />;
  }

  if (item.state === "IN_PROGRESS") {
    return (
      <Button asChild size="sm" variant="outline">
        <Link href={`/account/assessments/${item.versionId}`}>Resume</Link>
      </Button>
    );
  }

  if (item.state === "RESULT_PUBLISHED") {
    return (
      <Button asChild size="sm" variant="outline">
        <Link href={`/account/results/${item.attemptId}`}>View result</Link>
      </Button>
    );
  }

  if (item.state === "SUBMITTED") {
    return (
      <Button asChild size="sm" variant="ghost">
        <Link href={`/account/assessments/${item.versionId}`}>Open</Link>
      </Button>
    );
  }

  return <span className="text-xs text-topos-ink-subtle">Not open</span>;
}

export function AssessmentRow({ item }) {
  const note = STATE_NOTES[item.state];

  return (
    <li className="grid gap-4 py-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center md:gap-8">
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h2 className="font-topos-display text-base font-medium text-topos-ink">
            {item.title}
          </h2>
          <StatusPill tone={STATE_TONES[item.state] ?? "neutral"}>
            {STATE_LABELS[item.state] ?? item.state}
          </StatusPill>
        </div>

        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-topos-ink-subtle tabular-nums">
          {metaFor(item)}
        </p>

        {note ? (
          <p className="max-w-[60ch] text-xs leading-relaxed text-topos-ink-muted">
            {note}
          </p>
        ) : null}
      </div>

      <div className="md:justify-self-end">
        <RowAction item={item} />
      </div>
    </li>
  );
}
