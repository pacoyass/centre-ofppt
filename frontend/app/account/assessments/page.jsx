import { ClipboardList } from "lucide-react";
import Link from "next/link";

import { fetchStudentAssessments } from "@/actions/attempt-queries";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { AssessmentRow } from "./AssessmentRow";

export const metadata = {
  title: "Assessments",
};

/**
 * The student's assessments — `api_contracts.md` § 6 L881-893.
 *
 * A Server Component: the list is read through the query action, the DAL and the
 * DTO, so no raw payload reaches this file and no `fetch` happens in a component.
 *
 * ## What it renders, and what it refuses to render
 *
 * Only the five contract states are shown. An assessment the student can start
 * gets a start button; a live attempt gets a resume link; a submitted one says so
 * **without a score** (BR-7.3 keeps it hidden until publication, and `resultId`
 * is only sent once it is published); a published one points at the result
 * surface; a closed one is reported as closed rather than hidden, which is what
 * the five states exist for.
 *
 * ## The countdown is not here
 *
 * `remainingSeconds` is display-only data that belongs to the runner. Nothing on
 * this page suggests the client can decide whether an attempt may still start —
 * that is the backend's answer, computed from its own clock.
 *
 * ## Why this is a ruled list and not a stack of cards (slice 2)
 *
 * Every row used to be a card whose body held one sentence explaining its own
 * status pill, and each of those sentences repeated for every row in the same
 * state. A student with eight assessments read the same sentence eight times and
 * had to scroll three screens to find the one they could start.
 *
 * A card is a container for something that stands alone; these rows are entries
 * in one list, so they get a rule instead of a box and the status is carried by
 * the pill in the title line. The row itself lives in `AssessmentRow`, which also
 * makes it renderable with fixtures.
 */
export default async function StudentAssessmentsPage() {
  const result = await fetchStudentAssessments();

  if (result.state === "unauthenticated") {
    return (
      <div className="space-y-6">
        <PageHeader title="Assessments" />
        <EmptyState
          icon={ClipboardList}
          title="Your session has expired"
          description="Sign in again to see the assessments you can take."
          action={
            <Button asChild size="sm">
              <Link href="/auth/login?space=student">Sign in</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (result.state === "error") {
    return (
      <div className="space-y-6">
        <PageHeader title="Assessments" />
        <EmptyState
          icon={ClipboardList}
          title="Your assessments could not be loaded"
          description={result.message}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Assessments"
        description="Everything your class has been given, with what you can do about it right now."
      />

      {result.items.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="Nothing assigned yet"
          description="When a teacher publishes an assessment for your class, it appears here."
        />
      ) : (
        <ul className="border-y border-topos-line divide-y divide-topos-line">
          {result.items.map((item) => (
            <AssessmentRow key={item.versionId} item={item} />
          ))}
        </ul>
      )}
    </div>
  );
}
