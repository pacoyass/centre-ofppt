import Link from "next/link";
import { notFound } from "next/navigation";

import {
  fetchAssessmentContent,
  fetchAttempt,
} from "@/actions/attempt-queries";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { AttemptRunner } from "./AttemptRunner";

/**
 * The runner page for one assessment version — `api_contracts.md` § 6.
 *
 * Two reads, both through the query actions: the version's content (questions,
 * labels, deadline, and the attempt id if one exists) and, when it does, the
 * attempt itself (saved answers and revision). Nothing is fetched in a component
 * and no payload is forwarded whole — both are DTOs.
 *
 * `params` is a Promise in Next.js 16 and is awaited here.
 *
 * A missing or foreign version answers `notFound()`: the API returns the same
 * `404` for "does not exist" and "not yours", so the page keeps that
 * indistinguishability instead of rendering a difference the backend refuses to
 * make.
 */
export const metadata = {
  title: "Attempt",
};

export default async function AttemptPage({ params }) {
  const { versionId } = await params;

  const result = await fetchAssessmentContent(versionId);

  if (result.state === "not-found") {
    notFound();
  }

  if (result.state === "unauthenticated") {
    return (
      <div className="space-y-6">
        <PageHeader title="Attempt" />
        <EmptyState
          title="Your session has expired"
          description="Sign in again to open this attempt."
          action={
            <Button asChild size="sm">
              <Link href="/auth/login?space=student">Sign in</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (result.state !== "ok" || !result.content) {
    return (
      <div className="space-y-6">
        <PageHeader title="Attempt" />
        <EmptyState
          title="This assessment could not be opened"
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

  const content = result.content;

  const attemptResult = content.attemptId
    ? await fetchAttempt(content.attemptId)
    : { state: "ok", attempt: null };

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[
          { label: "Assessments", href: "/account/assessments" },
          { label: content.title, href: `/account/assessments/${versionId}` },
        ]}
        title={content.title}
        description={
          content.description ??
          "Answer the questions below. Your answers are saved as you go."
        }
      />

      {attemptResult.state === "error" ||
      attemptResult.state === "not-found" ? (
        <EmptyState
          title="Your attempt could not be loaded"
          description={attemptResult.message}
          action={
            <Button asChild size="sm" variant="outline">
              <Link href="/account/assessments">Back to assessments</Link>
            </Button>
          }
        />
      ) : (
        <AttemptRunner content={content} attempt={attemptResult.attempt} />
      )}
    </div>
  );
}
