import Link from "next/link";

import { fetchAppeals } from "@/actions/appeal-queries";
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

export const metadata = {
  title: "Appeals",
};

/**
 * The teacher's appeal queue — `api_contracts.md` § 8 (`GET /api/appeals`).
 *
 * The list is scoped by the backend to assessments the caller owns, so there is
 * no owner filter here and none could be forged: `GET /api/appeals` derives the
 * teacher from the session.
 *
 * A student's name appears only in this view — the student's own list carries
 * `student: null`, because there the reader is the student.
 */

const STATUS_TONES = {
  SUBMITTED: "info",
  UNDER_REVIEW: "warning",
  ACCEPTED: "success",
  REJECTED: "danger",
  WITHDRAWN: "neutral",
  CLOSED: "neutral",
};

/**
 * The words a teacher reads. The queue previously rendered `{item.status}`
 * straight into the pill, so it said `UNDER_REVIEW` — the same defect fixed on
 * the results table in slice 3. An unrecognised status keeps an em dash rather
 * than leaking a new enum into the UI.
 */
const STATUS_LABELS = {
  SUBMITTED: "Submitted",
  UNDER_REVIEW: "Under review",
  ACCEPTED: "Accepted",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
  CLOSED: "Closed",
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

export default async function TeacherAppealsPage() {
  const result = await fetchAppeals({ limit: 100 });

  if (result.state === "unauthenticated") {
    return (
      <div className="space-y-6">
        <PageHeader title="Appeals" />
        <EmptyState
          title="Your session has expired"
          description="Sign in again to see the appeals on your assessments."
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
        <PageHeader title="Appeals" />
        {/* A failed read is not an empty queue. `EmptyState` here told a teacher
            "there are no appeals" when the truth was "we could not find out" —
            and an appeal is a deadline-bearing item, so that is the wrong lie. */}
        <AlertPanel title="The appeals could not be loaded">
          {result.message || "The request to the server failed."}
        </AlertPanel>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Appeals"
        description="Every appeal filed on an assessment you own. Deciding one is final."
      />

      {result.items.length === 0 ? (
        <EmptyState
          title="No appeals"
          description="When a student appeals a published result, it appears here."
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Queue</CardTitle>
            <CardDescription>{result.total} in total</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Assessment</TableHead>
                  <TableHead>Scope</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Filed</TableHead>
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.items.map((item) => (
                  <TableRow key={item.appealId}>
                    <TableCell>
                      {item.student
                        ? `${item.student.firstName} ${item.student.lastName}`
                        : "—"}
                    </TableCell>
                    <TableCell>{item.assessmentTitle}</TableCell>
                    <TableCell>
                      {item.scope === "OVERALL"
                        ? "Overall grade"
                        : `Question ${item.question?.position ?? ""}`}
                    </TableCell>
                    <TableCell>
                      <StatusPill tone={STATUS_TONES[item.status] ?? "neutral"}>
                        {STATUS_LABELS[item.status] ?? "—"}
                      </StatusPill>
                    </TableCell>
                    <TableCell className="text-topos-ink-muted tabular-nums">
                      {formatInstant(item.createdAt)}
                    </TableCell>
                    <TableCell>
                      <Button asChild size="sm" variant="ghost">
                        <Link href={`/teacher/appeals/${item.appealId}`}>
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
      )}
    </div>
  );
}
