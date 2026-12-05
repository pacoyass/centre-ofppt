"use client";

import {
  ClipboardList,
  GraduationCap,
  LayoutGrid,
  ShieldCheck,
  Users,
} from "lucide-react";

import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatGrid } from "@/components/ui/stat-tile";
import {
  formatDateTime,
  isUnavailable,
  MetricTile,
  Panel,
  ScopeNote,
  SectionHeading,
  StatLine,
  UnavailableNote,
} from "../../../components/superadmin/overview-primitives";

/**
 * Academic Overview - `/superadmin/academic`.
 *
 * ## One source, one meaning per figure
 *
 * Every number here comes from `GET /api/superadmin/academic-overview` and from
 * nowhere else. That endpoint returns platform-wide *counts* only. It is
 * read-only, it is mounted behind the SUPERADMIN guard, and it grants no
 * academic permission: the academic operational APIs still authorize the
 * TEACHER role alone, with no SUPERADMIN bypass (decision A-1-g). No learner
 * record, class roster, submission or exam answer is exposed here, and none is
 * displayed.
 *
 * The meanings are the backend's, unchanged: students are `StudentProfile`
 * rows; teachers are TEACHER role assignments; classes and enrollments are
 * `ClassGroup`/`Enrollment` counts; exercises and exams are `Assessment` types;
 * attempts are non-void `Attempt` rows split by status.
 *
 * ## Unavailable is not zero
 *
 * The DAL hands back `{ available, data }` rather than a bare value. When the
 * aggregate could not be retrieved this page states that plainly instead of
 * rendering zeros, because "0 classes" is a factual claim about the platform
 * and an unretrieved metric cannot support it. Individual metrics are `null`
 * when the backend omitted them; the design-system `StatTile` renders a `null`
 * as an em dash plus a screen-reader-only "Not available", so a partial
 * response degrades one figure at a time rather than failing the page.
 *
 * ## Zero is a real figure
 *
 * Turn 308. A successful response where every count is `0` used to replace the
 * whole metric band with an empty state. That hid real, retrieved zeros behind a
 * panel that only said "nothing here", which conflated two different things: the
 * reader could no longer tell whether learners and classes were absent or simply
 * not being reported. The metrics now always render when the aggregate was
 * retrieved, and an all-zero response adds a short explanatory empty state
 * *below* them. The empty state is additive; it never substitutes for data.
 *
 * Nothing here scores, forecasts or simulates.
 */

/** Every numeric leaf of the academic snapshot, for the all-zero test. */
function academicMetrics(academic) {
  if (!academic) return [];
  return Object.values(academic)
    .filter((section) => section && typeof section === "object")
    .flatMap((section) => Object.values(section))
    .filter((value) => typeof value === "number");
}

export default function AcademicOverviewClient({ academicOverview }) {
  const academic = academicOverview?.data ?? null;
  const available = academicOverview?.available === true && !!academic;
  const generatedAt = academic?.generatedAt ?? null;
  const values = academicMetrics(academic);

  // A successful query that counted nothing. Only reachable when the aggregate
  // was actually retrieved, so this can never stand in for a failure. It gates
  // an *additional* notice below the metrics - never a replacement for them.
  const isEmpty =
    available && values.length > 0 && values.every((v) => v === 0);

  const students = academic?.people?.students ?? null;
  const teachers = academic?.people?.teachers ?? null;
  const classes = academic?.classes ?? {};
  const enrollments = academic?.enrollments ?? {};
  const learning = academic?.learning ?? {};
  const attempts = academic?.attempts ?? {};

  const activeHint = (section) =>
    isUnavailable(section?.active) ? "Unavailable" : `${section.active} active`;

  return (
    <div className="flex max-w-topos-wide flex-col gap-10">
      <PageHeader
        eyebrow="Educational Platform"
        title="Academic Overview"
        description="Platform-wide academic counts for TOPOS: learners and teaching staff, classes and enrollments, then learning content and attempts. Aggregate only."
      />

      <section className="flex flex-col gap-5">
        <SectionHeading
          title="Academic aggregates"
          description="Counts reported by the platform-wide academic endpoint. No learner record, class roster, submission or exam answer is included."
          aside={
            available && generatedAt
              ? `Generated ${formatDateTime(generatedAt)}`
              : null
          }
        />

        {!available ? (
          <UnavailableNote title="Academic aggregates unavailable">
            The platform-wide academic overview could not be retrieved, so no
            educational figures are shown. An unreachable metric is not a zero:
            this page will not report a count it did not receive. Reload to try
            again.
          </UnavailableNote>
        ) : (
          <>
            <StatGrid columns={4}>
              <MetricTile
                icon={GraduationCap}
                label="Students"
                value={students}
                hint={
                  isUnavailable(students) ? "Unavailable" : "Student profiles"
                }
              />
              <MetricTile
                icon={Users}
                label="Teachers"
                value={teachers}
                hint={
                  isUnavailable(teachers)
                    ? "Unavailable"
                    : "TEACHER role accounts"
                }
              />
              <MetricTile
                icon={LayoutGrid}
                label="Classes"
                value={classes.total ?? null}
                hint={activeHint(classes)}
              />
              <MetricTile
                icon={ClipboardList}
                label="Enrollments"
                value={enrollments.total ?? null}
                hint={activeHint(enrollments)}
              />
            </StatGrid>

            <div className="grid min-h-0 grid-cols-1 gap-5 lg:grid-cols-2">
              <Panel title="Classes and enrollments">
                <div className="flex flex-col px-5 py-3">
                  <StatLine label="Classes" value={classes.total ?? null} />
                  <StatLine
                    label="Active classes"
                    value={classes.active ?? null}
                  />
                  <StatLine
                    label="Archived classes"
                    value={classes.archived ?? null}
                  />
                  <StatLine
                    label="Classes without students"
                    value={enrollments.classesWithoutStudents ?? null}
                  />
                  <StatLine
                    label="Enrollments"
                    value={enrollments.total ?? null}
                  />
                  <StatLine
                    label="Active enrollments"
                    value={enrollments.active ?? null}
                  />
                </div>
              </Panel>

              <Panel
                title="Learning content and activity"
                footer="Attempts in progress, submitted, graded and expired are the non-void attempt total split by status; voided attempts are excluded from every figure."
              >
                <div className="flex flex-col px-5 py-3">
                  <StatLine
                    label="Exercises"
                    value={learning.exercises ?? null}
                  />
                  <StatLine label="Exams" value={learning.exams ?? null} />
                  <StatLine
                    label="Published assessments"
                    value={learning.published ?? null}
                  />
                  <StatLine
                    label="Attempts in progress"
                    value={attempts.inProgress ?? null}
                  />
                  <StatLine
                    label="Submitted attempts"
                    value={attempts.submitted ?? null}
                  />
                  <StatLine
                    label="Graded attempts"
                    value={attempts.graded ?? null}
                  />
                  <StatLine
                    label="Expired attempts"
                    value={attempts.expired ?? null}
                  />
                  <StatLine
                    label="Submitted (last 7 days)"
                    value={attempts.submittedLast7Days ?? null}
                  />
                  <StatLine
                    label="Total attempts"
                    value={attempts.total ?? null}
                  />
                </div>
              </Panel>
            </div>

            {isEmpty ? (
              <EmptyState
                icon={GraduationCap}
                title="No academic activity yet"
                description="Metrics will update as teachers create classes and learners begin using TOPOS."
              />
            ) : null}

            <ScopeNote icon={ShieldCheck} title="Aggregate and read-only">
              These counts come from a dedicated platform-wide endpoint that
              returns aggregates only. It exposes no learner record, roster,
              submission or exam answer, and it grants no academic permission:
              the teacher workspace APIs continue to authorize the{" "}
              <span className="font-topos-mono text-[11px] text-topos-ink">
                TEACHER
              </span>{" "}
              role alone.
            </ScopeNote>
          </>
        )}
      </section>
    </div>
  );
}
