import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { fetchUser } from "@/actions/auth-queries";
import { fetchStudent } from "@/actions/student-queries";
import { formatDate } from "@/components/classes/format";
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

export const metadata = { title: "Student profile" };

const STATUS_LABELS = {
  ACTIVE: "Active",
  WITHDRAWN: "Withdrawn",
  COMPLETED: "Completed",
};

/** Tone carries meaning: only an active enrollment is healthy. */
const STATUS_TONES = {
  ACTIVE: "success",
  WITHDRAWN: "neutral",
  COMPLETED: "neutral",
};

/**
 * `/teacher/students/[studentProfileId]` — one owned student profile.
 *
 * A profile owned by another teacher is answered `404` by the backend, so this
 * page renders `notFound()` for both "does not exist" and "not yours" and never
 * reveals which of the two it was — the same non-disclosing rule the class page
 * follows.
 *
 * The profile carries no owner column (`DEC-1`): ownership is the chain
 * `StudentProfile → Enrollment → ClassGroup.teacherId`, proven by the backend
 * guard on every request, so nothing here decides authorisation itself.
 */
export default async function TeacherStudentDetailPage({ params }) {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.TEACHER]);
  if (gate) redirect(gate.redirect);

  const { studentProfileId } = await params;
  const result = await fetchStudent(studentProfileId);

  if (result.state === "unauthenticated") redirect("/auth/login");
  if (result.state === "not-found") notFound();

  if (result.state === "error") {
    return (
      <div className="space-y-6">
        <Link
          href="/teacher/students"
          className="text-sm font-medium text-topos-ink-muted transition-colors hover:text-topos-ink"
        >
          ← Back to students
        </Link>
        <AlertPanel
          tone="danger"
          headingLevel={1}
          title="This student could not be loaded"
        >
          {result.message || "The request to the server failed."}
        </AlertPanel>
      </div>
    );
  }

  const record = result.student;
  // The cancel link needs a class to return to; the first enrollment is the one
  // the teacher most likely arrived from. No enrollment means no class context.
  const primaryClassId = record.enrollments[0]?.classGroupId ?? null;
  const activeEnrollments = record.enrollments.filter(
    (enrollment) => enrollment.status === "ACTIVE",
  ).length;

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[
          { label: "Students", href: "/teacher/students" },
          {
            label: [record.lastName, record.firstName]
              .filter(Boolean)
              .join(" "),
          },
        ]}
        title={
          [record.lastName, record.firstName].filter(Boolean).join(" ") ||
          "Unnamed student"
        }
        description={record.studentNumber || "No student number"}
        actions={
          primaryClassId ? (
            <Button asChild variant="outline" size="sm">
              <Link href={`/teacher/classes/${primaryClassId}`}>
                View roster
              </Link>
            </Button>
          ) : null
        }
      />

      <StatGrid columns={3}>
        <StatTile
          label="Enrollments"
          value={record.enrollments.length}
          hint={`${activeEnrollments} active`}
        />
        <StatTile
          label="Graded attempts"
          value={record.summary.attempts}
          hint="Across every assessment in your classes"
        />
        <StatTile
          label="On the platform since"
          value={formatDate(record.createdAt)}
        />
      </StatGrid>

      <Card>
        <CardHeader>
          <h2 className="font-topos-display text-sm font-semibold text-topos-ink">
            Profile
          </h2>
        </CardHeader>
        <CardContent>
          <StudentForm
            mode="edit"
            classId={primaryClassId ?? ""}
            studentRecord={record}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <h2 className="font-topos-display text-sm font-semibold text-topos-ink">
            Classes
          </h2>
        </CardHeader>
        <CardContent className="space-y-4">
          {record.enrollments.length === 0 ? (
            <p className="text-sm text-topos-ink-muted">
              This student is not enrolled in any of your classes.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Class</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Enrolled on</TableHead>
                  <TableHead>Ended on</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {record.enrollments.map((enrollment) => (
                  <TableRow key={enrollment.id}>
                    <TableCell className="font-mono text-[11px]">
                      {/* Only the id is available here: `mapToEnrollmentRefDTO`
                          carries `classGroupId` but no class name, unlike the
                          list's `mapToStudentClassRefDTO` which carries both.
                          Recorded as a data-layer gap rather than papered over
                          with a name this page does not have. */}
                      {enrollment.classGroupId ? (
                        <Link
                          href={`/teacher/classes/${enrollment.classGroupId}`}
                          aria-label={`Open class ${enrollment.classGroupId}`}
                          className="hover:underline"
                        >
                          {enrollment.classGroupId}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell>
                      <StatusPill
                        tone={STATUS_TONES[enrollment.status] ?? "neutral"}
                        size="sm"
                      >
                        {STATUS_LABELS[enrollment.status] ?? "—"}
                      </StatusPill>
                    </TableCell>
                    <TableCell className="text-topos-ink-muted tabular-nums">
                      {formatDate(enrollment.enrolledAt)}
                    </TableCell>
                    <TableCell className="text-topos-ink-muted tabular-nums">
                      {formatDate(enrollment.endedAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <p className="text-xs text-topos-ink-subtle">
            Enrollment changes are made from the class roster, so a transition
            is always recorded against the class it affects.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
