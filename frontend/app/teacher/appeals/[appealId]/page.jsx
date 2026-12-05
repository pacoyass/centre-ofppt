import Link from "next/link";
import { notFound } from "next/navigation";

import { fetchAppeal } from "@/actions/appeal-queries";
import { fetchSubmission } from "@/actions/results-queries";
import { AppealMessageForm } from "@/components/appeals/AppealMessageForm";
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
import { DecideAppealForm } from "./DecideAppealForm";

export const metadata = {
  title: "Appeal review",
};

/**
 * One appeal, for the owning teacher — `api_contracts.md` § 8
 * (`GET /api/appeals/:appealId` + `PATCH /api/appeals/:appealId`).
 *
 * The reviewer needs the appeal **and** the submission it disputes: the grade,
 * the answer and the engine's breakdown. The review read is scoped by assessment
 * ownership on the backend (the same `404` for a foreign one), and the answer ids
 * it returns are what the adjustment form posts — the teacher never types an id.
 *
 * The decision form is only rendered when the backend says `canDecide`: a decided
 * appeal offers no form rather than a button that would fail.
 */

const STATUS_TONES = {
  SUBMITTED: "info",
  UNDER_REVIEW: "warning",
  ACCEPTED: "success",
  REJECTED: "danger",
  WITHDRAWN: "neutral",
  CLOSED: "neutral",
};

/** The words a teacher reads. An unknown status keeps its raw value rather than
 * silently becoming "Unknown", so a new backend state is visible, not hidden. */
const STATUS_LABELS = {
  SUBMITTED: "Submitted",
  UNDER_REVIEW: "Under review",
  ACCEPTED: "Accepted",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
  CLOSED: "Closed",
};

/**
 * `COVER_SEARCH` → `Cover search`.
 *
 * `gradingStrategy` is a backend enum naming the strategy that produced the
 * award. It is diagnostically useful to a reviewing teacher, but it is an
 * identifier, not a label — so it is humanised generically instead of being
 * printed with its underscores. A generic transform is used deliberately: an
 * explicit map would silently print the raw enum for any strategy added later.
 */
function humaniseEnum(value) {
  if (!value) return null;
  const words = String(value).toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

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

export default async function TeacherAppealPage({ params }) {
  const { appealId } = await params;

  const result = await fetchAppeal(appealId);

  if (result.state === "not-found") notFound();

  if (result.state === "unauthenticated") {
    return (
      <div className="space-y-6">
        <PageHeader title="Appeal review" />
        <EmptyState
          title="Your session has expired"
          description="Sign in again to review this appeal."
          action={
            <Button asChild size="sm">
              <Link href="/auth/login">Sign in</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (result.state !== "ok" || !result.appeal) {
    return (
      <div className="space-y-6">
        <PageHeader title="Appeal review" />
        {/* A failed read is not an empty queue: `EmptyState` would tell the
            teacher this appeal does not exist when the truth is that we could
            not find out. */}
        <AlertPanel
          title="This appeal could not be loaded"
          action={
            <Button asChild size="sm" variant="outline">
              <Link href="/teacher/appeals">Back to appeals</Link>
            </Button>
          }
        >
          {result.message || "The request to the server failed."}
        </AlertPanel>
      </div>
    );
  }

  const appeal = result.appeal;

  // Open exactly while the appeal is (BR-8.6); the service refuses anything else.
  const isThreadOpen =
    appeal.status === "SUBMITTED" || appeal.status === "UNDER_REVIEW";

  // The disputed submission, for the grade and the breakdown. A failure here does
  // not block the decision: the appeal itself is enough to accept or reject.
  const submission = await fetchSubmission(
    appeal.version.assessmentId ?? "",
    appeal.attemptId,
  ).catch(() => ({ state: "error", submission: null }));

  const answers =
    appeal.actions.canDecide &&
    submission.state === "ok" &&
    submission.submission
      ? submission.submission.questions
          .filter((question) => question.awarded != null)
          .map((question) => ({
            answerId: question.answerId,
            position: question.position,
            prompt: question.prompt,
            awarded: question.awarded,
            maxPoints: question.maxPoints,
          }))
      : [];

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[
          { label: "Appeals", href: "/teacher/appeals" },
          {
            label: `Appeal ${appeal.appealId.slice(0, 8)}`,
            href: `/teacher/appeals/${appealId}`,
          },
        ]}
        title={`${appeal.student ? `${appeal.student.firstName} ${appeal.student.lastName} — ` : ""}${appeal.version.title}`}
        description={
          appeal.scope === "OVERALL"
            ? "Appeal on the overall grade"
            : `Appeal on question ${appeal.question?.position ?? ""}`
        }
      />

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Appeal</CardTitle>
            <StatusPill tone={STATUS_TONES[appeal.status] ?? "neutral"}>
              {STATUS_LABELS[appeal.status] ?? appeal.status}
            </StatusPill>
          </div>
          <CardDescription>
            Filed {formatInstant(appeal.createdAt)}
            {appeal.decidedAt
              ? ` · decided ${formatInstant(appeal.decidedAt)}`
              : ""}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {appeal.question ? (
            <p className="text-topos-ink-muted">
              {appeal.question.position}. {appeal.question.prompt}
            </p>
          ) : null}
          <div>
            <p className="text-xs text-topos-ink-subtle">
              Student's explanation
            </p>
            <p className="whitespace-pre-wrap">{appeal.studentMessage}</p>
          </div>
          {appeal.decisionMessage ? (
            <div>
              <p className="text-xs text-topos-ink-subtle">Your decision</p>
              <p className="whitespace-pre-wrap">{appeal.decisionMessage}</p>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {submission.state === "ok" && submission.submission ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Disputed submission</CardTitle>
            <CardDescription>
              {submission.submission.result
                ? `${submission.submission.result.score ?? "—"} / ${submission.submission.result.maxScore ?? "—"}`
                : "No result yet"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              {submission.submission.questions.map((question) => (
                <li
                  key={question.questionId}
                  className="rounded-topos-2 border border-topos-line p-2"
                >
                  <p className="font-medium">
                    {question.position}. {question.prompt}
                  </p>
                  <p className="text-xs text-topos-ink-muted tabular-nums">
                    {question.awarded ?? "—"} / {question.maxPoints ?? "—"}{" "}
                    points
                    {question.gradingStrategy
                      ? ` · ${humaniseEnum(question.gradingStrategy)}`
                      : ""}
                  </p>
                  {question.textAnswer ? (
                    <pre className="mt-1 whitespace-pre-wrap text-xs">
                      {question.textAnswer}
                    </pre>
                  ) : null}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      {appeal.actions.canDecide ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Decide</CardTitle>
            <CardDescription>
              Accepting with a score change writes a ledger row and bumps the
              result's revision. Rejecting changes nothing.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <DecideAppealForm appealId={appealId} answers={answers} />
          </CardContent>
        </Card>
      ) : (
        <p className="text-sm text-topos-ink-muted">
          This appeal is closed; no further decision is possible.
        </p>
      )}

      {/*
        The teacher's message form carries the one control the student's does
        not: the internal note. `INTERNAL` is filtered out of a student's
        payload in the query, so a note written here is never loaded for them.
      */}
      {isThreadOpen ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Message the student</CardTitle>
            <CardDescription>
              A visible message is part of the thread the student reads. An
              internal note never reaches them.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AppealMessageForm appealId={appealId} canWriteInternal />
          </CardContent>
        </Card>
      ) : (
        <p className="text-xs text-topos-ink-subtle">
          This appeal is closed, so the conversation is read-only.
        </p>
      )}
    </div>
  );
}
