import Link from "next/link";
import { notFound } from "next/navigation";

import { fetchSubmissions } from "@/actions/results-queries";
import { AlertPanel } from "@/components/ui/alert-panel";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusPill } from "@/components/ui/status-pill";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PublishResultsForm } from "./PublishResultsForm";

export const metadata = {
  title: "Results",
};

/**
 * Teacher review — `api_contracts.md` § 7 (`GET …/submissions` and
 * `POST …/versions/:versionId/publish-results`).
 *
 * A Server Component reading through the query action → DAL → DTO. The teacher
 * may see scores before publication — reviewing them is the point — and each row
 * says whether its result is visible yet.
 *
 * Publication is offered **per version**, because that is the unit BR-7.2
 * publishes, and the panel groups the submissions by the version they came from
 * so a button is never ambiguous. The button is the only mutation on this page.
 *
 * What is deliberately absent: no grade override, no appeal actions. Both are
 * separate slices, and this page does not pretend they exist.
 */

const STATUS_TONES = {
  GRADED: "success",
  SUBMITTED: "info",
  IN_PROGRESS: "warning",
  EXPIRED: "neutral",
  VOID: "danger",
};

/**
 * The words a teacher reads.
 *
 * `status` arrives from the DTO as the backend enum (`GRADED`, `IN_PROGRESS`,
 * …) and used to be rendered straight into the pill, so the table said
 * "IN_PROGRESS". An unrecognised status keeps the em dash rather than leaking a
 * new enum into the UI.
 */
const STATUS_LABELS = {
  GRADED: "Graded",
  SUBMITTED: "Submitted",
  IN_PROGRESS: "In progress",
  EXPIRED: "Expired",
  VOID: "Void",
};

/**
 * `0 / 20`, `11 / 20`, or an em dash.
 *
 * `score` is `null` when the attempt was never graded. It is **not** falsy on a
 * genuine zero, which is why this tests `!= null`: the previous `item.score ?`
 * check reported a student who scored zero as having no score at all. In a
 * grading product those are different facts, and the teacher acts on them
 * differently.
 */
function formatScore({ score, maxScore }) {
  if (score == null) return "—";
  return maxScore == null ? `${score}` : `${score} / ${maxScore}`;
}

/** `12/02 10:30` in the business timezone, or an em dash. */
function formatInstant(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  return new Intl.DateTimeFormat("fr-MA", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "Africa/Casablanca",
  }).format(date);
}

/** Distinct versions present in the list, newest number first. */
function versionsOf(items) {
  const byId = new Map();

  for (const item of items) {
    if (!item.versionId) continue;
    if (!byId.has(item.versionId)) {
      byId.set(item.versionId, {
        versionId: item.versionId,
        versionNumber: item.versionNumber,
        total: 0,
        unpublished: 0,
        graded: 0,
      });
    }

    const entry = byId.get(item.versionId);
    entry.total += 1;
    // `!= null`, not truthiness: a score of 0 is a real unpublished result.
    if (!item.published && item.score != null) entry.unpublished += 1;
    if (item.status === "GRADED") entry.graded += 1;
  }

  return [...byId.values()].sort(
    (a, b) => (b.versionNumber ?? 0) - (a.versionNumber ?? 0),
  );
}

export default async function SubmissionsPage({ params }) {
  const { assessmentId } = await params;

  const result = await fetchSubmissions(assessmentId, { limit: 100 });

  if (result.state === "not-found") notFound();

  if (result.state === "unauthenticated") {
    return (
      <div className="space-y-6">
        <PageHeader title="Results" />
        <EmptyState
          title="Your session has expired"
          description="Sign in again to review this assessment's results."
          action={
            <Button asChild size="sm">
              <Link href="/auth/login">Sign in</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (result.state !== "ok") {
    return (
      <div className="space-y-6">
        <PageHeader title="Results" />
        {/* A failed read is an error, not an empty result: `EmptyState` would
            tell a teacher "nothing is submitted" when the truth is "we could not
            find out". */}
        <AlertPanel title="The submissions could not be loaded">
          {result.message || "The request to the server failed."}
        </AlertPanel>
      </div>
    );
  }

  const { items, total } = result.page;
  const versions = versionsOf(items);

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[
          { label: "Assessments", href: "/teacher/assessments" },
          {
            label: "Results",
            href: `/teacher/assessments/${assessmentId}/submissions`,
          },
        ]}
        title="Results"
        description="Every submission for this assessment. Publishing makes a graded attempt's result visible to its student; it never changes a score."
      />

      {versions.length === 0 ? (
        <EmptyState
          title="Nothing submitted yet"
          description="A submission appears here once a student starts this assessment."
        />
      ) : (
        <div className="grid gap-4">
          {versions.map((version) => (
            <Card key={version.versionId}>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <CardTitle>
                      Version {version.versionNumber ?? "—"}
                    </CardTitle>
                    <CardDescription className="tabular-nums">
                      {version.total} submission
                      {version.total === 1 ? "" : "s"} · {version.graded} graded
                      · {version.unpublished} not yet published
                    </CardDescription>
                  </div>
                  <PublishResultsForm
                    assessmentId={assessmentId}
                    versionId={version.versionId}
                    versionNumber={version.versionNumber}
                  />
                </div>
              </CardHeader>
            </Card>
          ))}

          <Card>
            <CardHeader>
              <CardTitle>Submissions</CardTitle>
              <CardDescription>{total} in total</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Student</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Submitted</TableHead>
                    <TableHead numeric>Score</TableHead>
                    <TableHead>Visibility</TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => (
                    <TableRow key={item.attemptId}>
                      <TableCell>
                        {item.student
                          ? `${item.student.firstName} ${item.student.lastName}`
                          : "—"}
                      </TableCell>
                      <TableCell>
                        <StatusPill
                          tone={STATUS_TONES[item.status] ?? "neutral"}
                        >
                          {STATUS_LABELS[item.status] ?? "—"}
                        </StatusPill>
                      </TableCell>
                      <TableCell className="text-topos-ink-muted">
                        {formatInstant(item.submittedAt)}
                      </TableCell>
                      <TableCell numeric>{formatScore(item)}</TableCell>
                      <TableCell>
                        {item.published ? (
                          <StatusPill tone="success">Published</StatusPill>
                        ) : (
                          <StatusPill tone="neutral">Not published</StatusPill>
                        )}
                      </TableCell>
                      <TableCell>
                        <Button asChild size="sm" variant="ghost">
                          <Link
                            href={`/teacher/assessments/${assessmentId}/submissions/${item.attemptId}`}
                          >
                            Review
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
