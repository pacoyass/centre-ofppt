import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { fetchUser } from "@/actions/auth-queries";
import { fetchClass } from "@/actions/class-queries";
import { ClassLifecycleForm } from "@/components/classes/ClassLifecycleForm";
import { formatDate, formatDateTime } from "@/components/classes/format";
import { StudentForm } from "@/components/students/StudentForm";
import { AlertPanel } from "@/components/ui/alert-panel";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { StatGrid, StatTile } from "@/components/ui/stat-tile";
import { StatusPill } from "@/components/ui/status-pill";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ROLES, requireRole } from "@/lib/auth/roles";
import { EnrollmentStatusForm } from "./EnrollmentStatusForm";
import { EnrollStudentForm } from "./EnrollStudentForm";

export const metadata = { title: "Class details" };

const STATUS_LABELS = {
  ACTIVE: "Active",
  WITHDRAWN: "Withdrawn",
  COMPLETED: "Completed",
};

// Tone carries meaning, never decoration: an active enrollment is the healthy
// state; a withdrawn or completed one is simply no longer active, which is not a
// fault. An unrecognised status stays neutral and keeps its em dash label.
const ENROLLMENT_TONES = {
  ACTIVE: "success",
  WITHDRAWN: "neutral",
  COMPLETED: "neutral",
};

function EnrollmentStatusBadge({ status }) {
  return (
    <StatusPill tone={ENROLLMENT_TONES[status] ?? "neutral"} size="sm">
      {STATUS_LABELS[status] ?? "—"}
    </StatusPill>
  );
}

function RosterTable({ roster, classId }) {
  if (roster.length === 0) {
    return (
      <p className="text-sm text-topos-ink-muted">
        No students are enrolled in this class yet.
      </p>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Student number</TableHead>
          <TableHead>Name</TableHead>
          <TableHead>Enrolment</TableHead>
          <TableHead>Enrolled on</TableHead>
          <TableHead>
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {roster.map((entry) => (
          <TableRow key={entry.enrollmentId}>
            <TableCell className="font-mono text-[11px] tabular-nums">
              {entry.studentNumber || "—"}
            </TableCell>
            <TableCell>
              {entry.studentProfileId ? (
                <Link
                  href={`/teacher/students/${entry.studentProfileId}`}
                  className="font-medium text-topos-ink hover:underline"
                >
                  {[entry.lastName, entry.firstName]
                    .filter(Boolean)
                    .join(" ") || "Unnamed student"}
                </Link>
              ) : (
                [entry.lastName, entry.firstName].filter(Boolean).join(" ") ||
                "—"
              )}
            </TableCell>
            <TableCell>
              <EnrollmentStatusBadge status={entry.enrollmentStatus} />
            </TableCell>
            <TableCell className="text-topos-ink-muted">
              {formatDate(entry.enrolledAt)}
            </TableCell>
            <TableCell>
              <EnrollmentStatusForm
                enrollmentId={entry.enrollmentId}
                classId={classId}
                status={entry.enrollmentStatus}
              />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/**
 * `/teacher/classes/[classId]` — one owned class.
 *
 * A class owned by another teacher is answered `404` by the backend, so this
 * page renders `notFound()` for both "does not exist" and "not yours" and never
 * reveals which of the two it was.
 */
export default async function TeacherClassDetailPage({ params }) {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.TEACHER]);
  if (gate) redirect(gate.redirect);

  const { classId } = await params;
  const result = await fetchClass(classId);

  if (result.state === "unauthenticated") redirect("/auth/login");
  if (result.state === "not-found") notFound();

  if (result.state === "error") {
    return (
      <div className="space-y-6">
        <Link
          href="/teacher/classes"
          className="text-sm font-medium text-topos-ink-muted transition-colors hover:text-topos-ink"
        >
          ← Back to classes
        </Link>
        <AlertPanel
          tone="danger"
          headingLevel={1}
          title="This class could not be loaded"
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={`/teacher/classes/${classId}`}>Try again</Link>
            </Button>
          }
        >
          {result.message || "The request to the server failed."}
        </AlertPanel>
      </div>
    );
  }

  const record = result.class;
  const archived = record.status === "ARCHIVED";

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[
          { label: "Classes", href: "/teacher/classes" },
          // The trail's last entry is the current page; it renders as text.
          { label: record.name },
        ]}
        title={record.name}
        actions={
          <>
            {/* Import creates accounts and enrollments in this class, so an
                archived class — which accepts neither — must not offer it. */}
            {archived ? null : (
              <Button asChild variant="outline" size="sm">
                <Link href={`/teacher/classes/${record.id}/import`}>
                  Import students
                </Link>
              </Button>
            )}
            {archived ? null : (
              <Button asChild variant="outline" size="sm">
                <Link href={`/teacher/classes/${record.id}/edit`}>Edit</Link>
              </Button>
            )}
            <ClassLifecycleForm classId={record.id} status={record.status} />
          </>
        }
      >
        {/* The status and the code are facts about the title, so they sit under
            it rather than in it: putting them inside `title` would fold them
            into the page's h1 and into its accessible name. */}
        <div className="flex flex-wrap items-center gap-3">
          <StatusPill tone={archived ? "neutral" : "success"} size="sm">
            {archived ? "Archived" : "Active"}
          </StatusPill>

          {record.code ? (
            <p className="font-mono text-sm text-topos-ink-subtle">
              {record.code}
            </p>
          ) : null}
        </div>
      </PageHeader>

      {archived ? (
        <p className="rounded-topos-2 border border-topos-line bg-topos-surface-sunken px-4 py-3 text-sm text-topos-ink-muted">
          This class is archived. Its roster and history stay readable, but it
          cannot be edited and accepts no new enrolments or assessments until it
          is restored.
        </p>
      ) : null}

      <StatGrid columns={4}>
        <StatTile
          label="Students"
          value={record.studentCount}
          hint="Enrolled in this class"
        />
        <StatTile
          label="Assessments"
          value={record.assessmentCount}
          hint="Assessment versions assigned"
        />
        <StatTile label="Created" value={formatDate(record.createdAt)} />
        <StatTile
          label={archived ? "Archived on" : "Last updated"}
          value={
            archived
              ? formatDate(record.archivedAt)
              : formatDate(record.updatedAt)
          }
          hint={archived ? null : `Updated ${formatDateTime(record.updatedAt)}`}
        />
      </StatGrid>

      <Card>
        <CardHeader>
          {/* `CardTitle` renders a `<div>`, and this section is a real document
              section with a heading. Keeping `<h2>` preserves the outline the
              page already had (h1 class name → h2 sections) at the cost of
              repeating the title's type classes here. */}
          <h2 className="font-topos-display text-sm font-semibold text-topos-ink">
            Description
          </h2>
        </CardHeader>
        <CardContent>
          <p className="whitespace-pre-line text-sm text-topos-ink-muted">
            {record.description || "No description has been added."}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-topos-display text-sm font-semibold text-topos-ink">
              Roster
            </h2>
            {/* The count is chrome, not a status, so it uses the sanctioned pill
                at neutral tone instead of the hand-rolled uppercase badge it
                replaced — which was the loudest element in the section. */}
            <StatusPill tone="neutral" size="sm" className="tabular-nums">
              {record.roster.length} shown
            </StatusPill>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <RosterTable roster={record.roster} classId={record.id} />
          {record.roster.length < record.studentCount ? (
            <p className="text-xs text-topos-ink-subtle tabular-nums">
              Showing {record.roster.length} of {record.studentCount} enrolled
              students; this is the first page only.
            </p>
          ) : null}

          <div className="grid gap-6 border-t border-topos-line pt-4 lg:grid-cols-2">
            <div>
              <h3 className="text-sm font-semibold text-topos-ink">
                Add a new student
              </h3>
              <p className="mt-1 mb-3 text-xs/relaxed text-topos-ink-muted">
                Creates the account, the profile and this enrollment in one
                step. The student number is generated by the platform, never
                entered here.
              </p>
              {archived ? (
                <p className="rounded-topos-2 border border-topos-line bg-topos-surface-sunken px-4 py-3 text-xs text-topos-ink-muted">
                  This class is archived. Restore it to add students.
                </p>
              ) : (
                <StudentForm classId={record.id} />
              )}
            </div>

            <div>
              <h3 className="text-sm font-semibold text-topos-ink">
                Enroll an existing student
              </h3>
              <p className="mt-1 mb-3 text-xs/relaxed text-topos-ink-muted">
                Adds a student who already exists in another of your classes.
                The profile is reused; no second account is created.
              </p>
              <EnrollStudentForm classId={record.id} disabled={archived} />
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
