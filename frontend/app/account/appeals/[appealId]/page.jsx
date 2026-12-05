import Link from "next/link";
import { notFound } from "next/navigation";

import { fetchAppeal } from "@/actions/appeal-queries";
import { AppealMessageForm } from "@/components/appeals/AppealMessageForm";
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
import { WithdrawAppealForm } from "./WithdrawAppealForm";

export const metadata = {
  title: "Appeal",
};

/**
 * The student's view of one appeal — `api_contracts.md` § 8
 * (`GET /api/appeals/:appealId`).
 *
 * Status, the student's own explanation and the teacher's decision, as the
 * contract publishes them. The thread shows only what the backend sent: an
 * `INTERNAL` teacher note is filtered out of a student's payload server-side, so
 * nothing here has to remember to hide it.
 *
 * Withdrawing is offered only when the service said this caller may withdraw
 * (`actions.canWithdraw`, computed from `status === SUBMITTED`), and writing is
 * offered only while the thread is open. Neither control is shown as a disabled
 * promise the build cannot keep.
 *
 * ## Two things this file used to show verbatim (slice 2)
 *
 * `appeal.status` and `message.authorSide` were rendered as the raw enum, so a
 * student reading their own appeal saw `UNDER_REVIEW` in a pill and `TEACHER`
 * above a message. Both are internal vocabulary; both now go through a label
 * map, with a readable fallback for a value this file has not seen yet.
 */

const STATUS_LABELS = {
  SUBMITTED: "Submitted",
  UNDER_REVIEW: "Under review",
  ACCEPTED: "Accepted",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
  CLOSED: "Closed",
};

/** The thread is the student's view, so a student message reads as "You". */
const AUTHOR_LABELS = {
  STUDENT: "You",
  TEACHER: "Your teacher",
  SYSTEM: "System",
};

const STATUS_TONES = {
  SUBMITTED: "info",
  UNDER_REVIEW: "warning",
  ACCEPTED: "success",
  REJECTED: "danger",
  WITHDRAWN: "neutral",
  CLOSED: "neutral",
};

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

export default async function StudentAppealPage({ params }) {
  const { appealId } = await params;

  const result = await fetchAppeal(appealId);

  if (result.state === "not-found") notFound();

  if (result.state === "unauthenticated") {
    return (
      <div className="space-y-6">
        <PageHeader title="Appeal" />
        <EmptyState
          title="Your session has expired"
          description="Sign in again to see your appeal."
          action={
            <Button asChild size="sm">
              <Link href="/auth/login?space=student">Sign in</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (result.state !== "ok" || !result.appeal) {
    return (
      <div className="space-y-6">
        <PageHeader title="Appeal" />
        <EmptyState
          title="This appeal could not be loaded"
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

  const appeal = result.appeal;

  // The thread is open exactly while the appeal is (BR-8.6); the backend enforces
  // it too, so this only decides whether to render the form.
  const threadOpen =
    appeal.status === "SUBMITTED" || appeal.status === "UNDER_REVIEW";

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[
          { label: "Assessments", href: "/account/assessments" },
          { label: "Appeal", href: `/account/appeals/${appealId}` },
        ]}
        title={`Appeal — ${appeal.version.title}`}
        description={
          appeal.scope === "OVERALL"
            ? "On the overall grade"
            : `On question ${appeal.question?.position ?? ""}`
        }
      />

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Status</CardTitle>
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
            <p className="text-xs text-topos-ink-subtle">Your explanation</p>
            <p className="whitespace-pre-wrap">{appeal.studentMessage}</p>
          </div>

          {appeal.decisionMessage ? (
            <div>
              <p className="text-xs text-topos-ink-subtle">
                Your teacher's decision
              </p>
              <p className="whitespace-pre-wrap">{appeal.decisionMessage}</p>
            </div>
          ) : (
            <p className="text-xs text-topos-ink-muted">
              No decision yet. Your teacher will see this appeal in their queue.
            </p>
          )}
        </CardContent>
      </Card>

      {appeal.thread.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Conversation</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              {appeal.thread.map((message) => (
                <li
                  key={message.id}
                  className="rounded-topos-2 border border-topos-line p-2"
                >
                  <p className="text-xs text-topos-ink-subtle">
                    {AUTHOR_LABELS[message.authorSide] ?? "Message"} ·{" "}
                    {formatInstant(message.at)}
                  </p>
                  <p className="whitespace-pre-wrap">{message.body}</p>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      {/*
        Writing and withdrawing are both gated on what the backend said this
        caller may do: `thread open` for a message, `actions.canWithdraw` for the
        button. Neither control offers an action the service would refuse.
      */}
      {threadOpen ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Add a message</CardTitle>
            <CardDescription>
              Your teacher sees this. Only a teacher can write a note you cannot
              read.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AppealMessageForm appealId={appealId} />
          </CardContent>
        </Card>
      ) : (
        <p className="text-xs text-topos-ink-subtle">
          This appeal is closed, so the conversation is read-only.
        </p>
      )}

      {appeal.actions.canWithdraw ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Withdraw</CardTitle>
            <CardDescription>
              Take the appeal back before your teacher opens it.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <WithdrawAppealForm appealId={appealId} />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
