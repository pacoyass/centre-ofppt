import Link from "next/link";

import { fetchStudentResult } from "@/actions/results-queries";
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
import { AppealPanel } from "./AppealPanel";
import { ScoreSummary } from "./ScoreSummary";

export const metadata = {
  title: "Result",
};

/**
 * The student's result — `api_contracts.md` § 7 (`GET /api/results/:attemptId`).
 *
 * **Before publication this page shows no score at all.** The API answers
 * `403 RESULT_NOT_PUBLISHED` and the DAL turns that into the `not-published`
 * state, which renders "the result has not been published yet" — not an error,
 * and not a partial figure (BR-7.3). The DTO is never built on that path, so
 * there is no value to accidentally render.
 *
 * After publication BR-7.4 allows the award, the answer key and the engine's
 * breakdown; all three are shown, and `breakdownSummary` is deliberately empty
 * because nothing in this codebase produces that prose.
 */

function points(value) {
  return value ?? "—";
}

/** `12/02 11:00` in the business timezone, or an em dash. */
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

export default async function StudentResultPage({ params }) {
  const { attemptId } = await params;

  const result = await fetchStudentResult(attemptId);

  if (result.state === "unauthenticated") {
    return (
      <div className="space-y-6">
        <PageHeader title="Result" />
        <EmptyState
          title="Your session has expired"
          description="Sign in again to see your result."
          action={
            <Button asChild size="sm">
              <Link href="/auth/login?space=student">Sign in</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (result.state === "not-published") {
    return (
      <div className="space-y-6">
        <PageHeader
          breadcrumbs={[
            { label: "Assessments", href: "/account/assessments" },
            { label: "Result", href: `/account/results/${attemptId}` },
          ]}
          title="Result"
        />
        <EmptyState
          title="The result has not been published yet"
          description="Your answers were received. Your teacher publishes the result when they are ready; it will appear here."
          action={
            <Button asChild size="sm" variant="outline">
              <Link href="/account/assessments">Back to assessments</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (result.state !== "ok" || !result.result) {
    return (
      <div className="space-y-6">
        <PageHeader title="Result" />
        <EmptyState
          title="This result could not be loaded"
          description={result.message}
          action={
            <Button asChild size="sm" variant="outline">
              <Link href="/account/assessments">Back to assessments</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const record = result.result;
  const summary = record.result;

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[
          { label: "Assessments", href: "/account/assessments" },
          {
            label: record.version.title,
            href: `/account/results/${attemptId}`,
          },
        ]}
        title={record.version.title}
        description={`Published ${formatInstant(summary?.publishedAt)}`}
      />

      {/*
        The score is the reason this page exists, so it is the largest thing on
        it. It used to be a string inside a card description — "12 / 20 (60%)" —
        which made the one number a student came for look like metadata about
        the card's title.
      */}
      <ScoreSummary summary={summary} />

      <ol className="space-y-4">
        {record.questions.map((question) => (
          <li key={question.questionId}>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  {question.position}. {question.prompt}
                </CardTitle>
                <CardDescription>
                  {points(question.awarded)} / {points(question.maxPoints)}{" "}
                  points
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
                              your answer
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
                    <p className="text-xs text-topos-ink-subtle">Your answer</p>
                    <pre className="whitespace-pre-wrap rounded-topos-2 border border-topos-line bg-topos-surface-sunken p-2 font-mono text-xs">
                      {question.textAnswer ?? "—"}
                    </pre>
                  </div>
                )}

                {Array.isArray(question.breakdown) &&
                question.breakdown.length > 0 ? (
                  <details>
                    <summary className="cursor-pointer text-xs text-topos-ink-muted">
                      How this was graded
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

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Appeal this result</CardTitle>
          <CardDescription>
            If you think a grade is wrong, appeal it here. You can appeal the
            whole grade or one question, once per scope, inside the appeal
            window.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AppealPanel
            attemptId={record.attemptId}
            questions={record.questions}
          />
        </CardContent>
      </Card>
    </div>
  );
}
