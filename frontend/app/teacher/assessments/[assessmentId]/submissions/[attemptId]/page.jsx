import Link from "next/link";
import { notFound } from "next/navigation";

import { fetchSubmission } from "@/actions/results-queries";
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

export const metadata = {
  title: "Submission review",
};

/**
 * One submission, reviewed — `api_contracts.md` § 7
 * (`GET /api/assessments/:assessmentId/attempts/:attemptId`).
 *
 * The teacher sees what review needs: the pinned version, every answer, the
 * award, the answer key and the engine's breakdown. Nothing here decides or
 * changes a grade — grade overrides and appeals are separate slices, and this
 * page offers no button that would pretend otherwise.
 *
 * `notFound()` for a missing, foreign or wrong-assessment attempt: the API
 * answers the same `404` to all three, so the page keeps that indistinguishability.
 */

const STATUS_TONES = {
  GRADED: "success",
  SUBMITTED: "info",
  IN_PROGRESS: "warning",
  EXPIRED: "neutral",
  VOID: "danger",
};

/** `2.67` on screen; the stored string when the API sent one. */
function points(value) {
  return value ?? "—";
}

export default async function SubmissionReviewPage({ params }) {
  const { assessmentId, attemptId } = await params;

  const result = await fetchSubmission(assessmentId, attemptId);

  if (result.state === "not-found") notFound();

  if (result.state === "unauthenticated") {
    return (
      <div className="space-y-6">
        <PageHeader title="Submission review" />
        <EmptyState
          title="Your session has expired"
          description="Sign in again to review this submission."
          action={
            <Button asChild size="sm">
              <Link href="/auth/login">Sign in</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (result.state !== "ok" || !result.submission) {
    return (
      <div className="space-y-6">
        <PageHeader title="Submission review" />
        <EmptyState
          title="This submission could not be loaded"
          description={result.message}
          action={
            <Button asChild size="sm" variant="outline">
              <Link href={`/teacher/assessments/${assessmentId}/submissions`}>
                Back to results
              </Link>
            </Button>
          }
        />
      </div>
    );
  }

  const submission = result.submission;
  const studentName = submission.student
    ? `${submission.student.firstName} ${submission.student.lastName}`
    : "Student";

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[
          { label: "Assessments", href: "/teacher/assessments" },
          {
            label: "Results",
            href: `/teacher/assessments/${assessmentId}/submissions`,
          },
          {
            label: studentName,
            href: `/teacher/assessments/${assessmentId}/submissions/${attemptId}`,
          },
        ]}
        title={`${studentName} — ${submission.version.title}`}
        description={`Version ${submission.version.versionNumber ?? "—"} · ${submission.version.totalPoints ?? "—"} points`}
      />

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Result</CardTitle>
            <StatusPill tone={STATUS_TONES[submission.status] ?? "neutral"}>
              {submission.status}
            </StatusPill>
            {submission.result?.publishedAt ? (
              <StatusPill tone="success">Published</StatusPill>
            ) : (
              <StatusPill tone="neutral">Not published</StatusPill>
            )}
          </div>
          <CardDescription>
            {submission.result
              ? `${submission.result.score ?? "—"} / ${submission.result.maxScore ?? "—"} (${submission.result.percentage ?? "—"}%)`
              : "This attempt has no result yet."}
            {submission.result?.revision
              ? ` · revision ${submission.result.revision}`
              : ""}
          </CardDescription>
        </CardHeader>
      </Card>

      <ol className="space-y-4">
        {submission.questions.map((question) => (
          <li key={question.questionId}>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  {question.position}. {question.prompt}
                </CardTitle>
                <CardDescription>
                  {points(question.awarded)} / {points(question.maxPoints)}{" "}
                  points
                  {question.gradingStrategy
                    ? ` · ${question.gradingStrategy}`
                    : ""}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {question.options.length > 0 ? (
                  <ul className="space-y-1">
                    {question.options.map((option) => {
                      const selected = question.selectedOptionIds.includes(
                        option.id,
                      );

                      return (
                        <li
                          key={option.id}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <span className="font-medium">{option.key}.</span>
                          <span>{option.label}</span>
                          {selected ? (
                            <StatusPill tone="info" size="sm">
                              answered
                            </StatusPill>
                          ) : null}
                          {option.isCorrect ? (
                            <StatusPill tone="success" size="sm">
                              correct
                            </StatusPill>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="space-y-1">
                    <p className="text-xs text-topos-ink-subtle">
                      Answer (verbatim, untrimmed)
                    </p>
                    <pre className="whitespace-pre-wrap rounded-topos-2 border border-topos-line bg-topos-surface-sunken p-2 font-mono text-xs">
                      {question.textAnswer ?? "—"}
                    </pre>
                  </div>
                )}

                {Array.isArray(question.breakdown) &&
                question.breakdown.length > 0 ? (
                  <details>
                    <summary className="cursor-pointer text-xs text-topos-ink-muted">
                      Grading breakdown ({question.breakdown.length} rule
                      {question.breakdown.length === 1 ? "" : "s"})
                    </summary>
                    <pre className="mt-2 overflow-x-auto rounded-topos-2 border border-topos-line bg-topos-surface-sunken p-2 text-xs">
                      {JSON.stringify(question.breakdown, null, 2)}
                    </pre>
                  </details>
                ) : null}
              </CardContent>
            </Card>
          </li>
        ))}
      </ol>

      {submission.history.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Grade history</CardTitle>
            <CardDescription>
              Every recorded change to this attempt's score.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm">
              {submission.history.map((row) => (
                <li key={`${row.source}-${row.at ?? ""}-${row.newScore ?? ""}`}>
                  {row.source}: {row.previousScore ?? "—"} →{" "}
                  {row.newScore ?? "—"}
                  {row.reason ? ` — ${row.reason}` : ""}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : (
        <p className="text-xs text-topos-ink-subtle">
          No grade changes recorded. Initial auto-grading does not write a
          history row in this build, so an empty list is expected.
        </p>
      )}
    </div>
  );
}
