import {
  Bell,
  ClipboardList,
  DoorOpen,
  FileText,
  LayoutGrid,
  Plus,
  Scale,
  ShieldCheck,
  Upload,
  UserPlus,
  Users,
} from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";

import { fetchUser } from "@/actions/auth-queries";
import { fetchTeacherDashboard } from "@/actions/dashboard-queries";
import {
  fetchRecentNotifications,
  fetchUnreadNotificationCount,
} from "@/actions/notification-queries";
import { formatDateTime } from "@/components/classes/format";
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
import { StatGrid, StatTile } from "@/components/ui/stat-tile";
import { StatusPill } from "@/components/ui/status-pill";
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ROLES, requireRole } from "@/lib/auth/roles";

export const metadata = { title: "Dashboard" };

/** How many recent notifications the page lists. */
const NOTIFICATION_LIMIT = 3;

/**
 * The teacher dashboard — `api_contracts.md` § 9, `business_rules.md` § 10.
 *
 * A **Server Component**: every number comes from `fetchTeacherDashboard` →
 * DAL → DTO, so no raw payload reaches this file and nothing is computed here
 * that the backend already decides. The page renders; it does not calculate.
 *
 * ## Colour, deliberately 60 / 30 / 10
 *
 * - **60% — neutral surface.** The page background, the cards and the table are
 *   `topos-surface` / `topos-surface-sunken`. Most of the screen is quiet, so the
 *   numbers are what a teacher sees first.
 * - **30% — structure.** Borders (`topos-line`), body ink (`topos-ink`), muted
 *   labels (`topos-ink-muted` / `-subtle`). Everything that organises, without
 *   competing with the data.
 * - **10% — brand accent.** Only three things carry it: the eyebrow, the link
 *   colour, and the one primary action. Warning/danger tones appear **only** when
 *   a number actually means "needs attention" (a pending appeal queue, an
 *   unpublished result still to release), never as decoration.
 *
 * ## States
 *
 * Loading is `app/teacher/loading.jsx` (unchanged, shared). This page owns two:
 * **error** (the read failed — one alert, the page still renders its links) and
 * **empty** (the teacher has no classes yet — an invitation, not a wall of
 * zeroes). A section can also be empty on its own, which is a smaller
 * `EmptyState` inside the card rather than a page-level message.
 */

/** A number with a thousand separator, because 148 reads better than 148. */
function formatCount(value) {
  return new Intl.NumberFormat("fr-MA").format(value ?? 0);
}

/** `74.8 %`, or the em dash BR-10.6 requires when there is nothing to average. */
function formatAverage(value) {
  return value === null || value === undefined
    ? "—"
    : `${new Intl.NumberFormat("fr-MA", {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }).format(value)} %`;
}

/**
 * The quick actions, grouped, and only the ones that link somewhere real.
 *
 * Assessments, results and appeals now exist, so this map includes them; it no
 * longer claims (as the previous build did) that grading and appeals have "no
 * module, no route and no UI".
 */
const FEATURE_GROUPS = [
  {
    id: "teaching",
    title: "Teaching",
    actions: [
      {
        href: "/teacher/classes/new",
        icon: Plus,
        title: "Create class",
        description: "Start a new group and give it a name.",
        primary: true,
      },
      {
        href: "/teacher/classes",
        icon: LayoutGrid,
        title: "Classes",
        description: "Browse, filter and open any of your classes.",
      },
      {
        href: "/teacher/students",
        icon: Users,
        title: "Students",
        description: "Every student across all your classes.",
      },
      {
        href: "/teacher/classes",
        icon: UserPlus,
        title: "Add student",
        description: "Select a class before adding a student.",
      },
      {
        href: "/teacher/classes",
        icon: Upload,
        title: "Import students",
        description: "Select a class before importing students.",
      },
    ],
  },
  {
    id: "assessment",
    title: "Assessment",
    actions: [
      {
        href: "/teacher/assessments",
        icon: ClipboardList,
        title: "Assessments",
        description: "Exercises and exams, from draft to published.",
      },
      {
        href: "/teacher/assessments",
        icon: FileText,
        title: "Results",
        description: "Open an assessment to review and publish results.",
      },
      {
        href: "/teacher/appeals",
        icon: Scale,
        title: "Appeals",
        description: "Review and decide the appeals students filed.",
      },
    ],
  },
  {
    id: "account",
    title: "Account",
    actions: [
      {
        href: "/teacher/security",
        icon: ShieldCheck,
        title: "Security",
        description: "Password, MFA, passkeys and signed-in devices.",
      },
      {
        href: "/teacher/notifications",
        icon: Bell,
        title: "Notifications",
        description: "Everything that happened on your account.",
      },
    ],
  },
];

/**
 * One quick action. The accent is used **only** on the primary action, so the
 * 10% stays 10%.
 */
function QuickAction({
  href,
  icon: Icon,
  title,
  description,
  primary = false,
}) {
  return (
    <Link
      href={href}
      className="group rounded-topos-3 focus-visible:ring-2 focus-visible:ring-topos-brand focus-visible:outline-none"
    >
      <Card
        className={
          primary
            ? "h-full border-topos-brand/40 bg-topos-brand-soft transition-colors group-hover:border-topos-brand"
            : "h-full transition-colors group-hover:border-topos-brand/50"
        }
      >
        <CardContent>
          <Icon
            aria-hidden="true"
            className={
              primary
                ? "size-5 text-topos-brand-strong"
                : "size-5 text-topos-ink-subtle"
            }
          />
          <p className="mt-3 text-sm font-semibold text-topos-ink">{title}</p>
          <p className="mt-1 text-xs text-topos-ink-muted">{description}</p>
        </CardContent>
      </Card>
    </Link>
  );
}

export default async function TeacherDashboardPage() {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.TEACHER]);
  if (gate) redirect(gate.redirect);

  // Three independent reads in parallel: the dashboard degrades on its own, and
  // a notification outage never takes the metrics down with it.
  const [dashboard, unread, recentNotifications] = await Promise.all([
    fetchTeacherDashboard(),
    fetchUnreadNotificationCount(),
    fetchRecentNotifications(NOTIFICATION_LIMIT),
  ]);

  if (dashboard.state === "unauthenticated") redirect("/auth/login");

  const firstName = (user.name || user.email || "").split(" ")[0];
  const failed = dashboard.state === "error";
  const { totals, classes, recentSubmissions, pendingAppeals } =
    dashboard.dashboard;

  // "Needs attention" is the only reason to spend a non-neutral tone here.
  const needsAttention = totals.pendingAppeals + totals.ungradedAttempts;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Teacher Area"
        title={`Welcome, ${firstName || "teacher"}.`}
        description="Your classes, your assessments and the work waiting on you — in one place."
      >
        {failed ? null : needsAttention > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            {totals.pendingAppeals > 0 ? (
              <StatusPill tone="warning" dot>
                {formatCount(totals.pendingAppeals)} appeal
                {totals.pendingAppeals === 1 ? "" : "s"} to decide
              </StatusPill>
            ) : null}
            {totals.ungradedAttempts > 0 ? (
              <StatusPill tone="warning" dot>
                {formatCount(totals.ungradedAttempts)} submission
                {totals.ungradedAttempts === 1 ? "" : "s"} ungraded
              </StatusPill>
            ) : null}
          </div>
        ) : (
          <p className="text-xs text-topos-ink-subtle">
            Nothing is waiting on you right now.
          </p>
        )}
      </PageHeader>

      {failed ? (
        <div
          role="alert"
          className="rounded-topos-3 border border-destructive/40 bg-topos-danger-soft p-6"
        >
          <h2 className="text-base font-semibold text-topos-ink">
            Your dashboard could not be loaded
          </h2>
          <p className="mt-2 text-sm text-topos-ink-muted">
            {dashboard.message ||
              "The request to the server failed. Your classes are still reachable below."}
          </p>
          <Button asChild variant="outline" className="mt-4">
            <Link href="/teacher">Try again</Link>
          </Button>
        </div>
      ) : (
        <section aria-labelledby="at-a-glance" className="space-y-3">
          <h2 id="at-a-glance" className="text-lg font-semibold text-topos-ink">
            At a glance
          </h2>

          <StatGrid columns={4}>
            <StatTile
              label="Active classes"
              value={formatCount(totals.classes)}
              icon={LayoutGrid}
              hint={
                totals.classes === 0
                  ? "Create a class to get started."
                  : "Archived classes are not counted."
              }
            />
            <StatTile
              label="Students"
              value={formatCount(totals.students)}
              icon={Users}
              hint="Enrolled in at least one active class."
            />
            <StatTile
              label="Live assessments"
              value={formatCount(totals.exercises + totals.exams)}
              icon={ClipboardList}
              hint={`${formatCount(totals.exercises)} exercise${
                totals.exercises === 1 ? "" : "s"
              } · ${formatCount(totals.exams)} exam${totals.exams === 1 ? "" : "s"}`}
            />
            <StatTile
              label="Waiting on you"
              value={formatCount(needsAttention)}
              tone={needsAttention > 0 ? "warning" : "neutral"}
              icon={Scale}
              hint={`${formatCount(totals.pendingAppeals)} appeal${
                totals.pendingAppeals === 1 ? "" : "s"
              } · ${formatCount(totals.draftAssessments)} draft${
                totals.draftAssessments === 1 ? "" : "s"
              }`}
            />
          </StatGrid>
        </section>
      )}

      {/* The complete map, because it is the reason a teacher opens this page. */}
      <section aria-labelledby="your-tools" className="space-y-5">
        <h2 id="your-tools" className="text-lg font-semibold text-topos-ink">
          Your tools
        </h2>

        {FEATURE_GROUPS.map((group) => (
          <div key={group.id} className="space-y-2">
            <h3 className="text-sm font-semibold text-topos-ink">
              {group.title}
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {group.actions.map((action) => (
                <QuickAction key={`${group.id}-${action.title}`} {...action} />
              ))}
            </div>
          </div>
        ))}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <CardTitle id="classes">Classes</CardTitle>
              <Link
                href="/teacher/classes"
                className="text-sm font-medium text-topos-brand-text hover:underline"
              >
                View all classes
              </Link>
            </div>
            <CardDescription>
              Averages use published results only, so a class whose results are
              still hidden reads “—”.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {failed ? (
              <p className="text-sm text-topos-ink-muted">
                This section could not be loaded.
              </p>
            ) : classes.length === 0 ? (
              <EmptyState
                title="No active classes yet"
                description="Create a class to start organising a group, then add students from its roster."
                action={
                  <Button asChild>
                    <Link href="/teacher/classes/new">Create a class</Link>
                  </Button>
                }
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Class</TableHead>
                    <TableHead numeric>Students</TableHead>
                    <TableHead numeric>Graded</TableHead>
                    <TableHead numeric>Average</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {classes.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>
                        <Link
                          href={`/teacher/classes/${row.id}`}
                          className="font-medium hover:underline"
                        >
                          {row.name}
                        </Link>
                      </TableCell>
                      <TableCell numeric>{formatCount(row.students)}</TableCell>
                      <TableCell numeric>
                        {formatCount(row.gradedAttempts)}
                      </TableCell>
                      <TableCell numeric>
                        {row.averagePercentage === null ? (
                          <span
                            className="text-topos-ink-subtle"
                            title="No published result yet"
                          >
                            {formatAverage(null)}
                          </span>
                        ) : (
                          formatAverage(row.averagePercentage)
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-1">
          <CardHeader>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <CardTitle id="notifications">Notifications</CardTitle>
              <Link
                href="/teacher/notifications"
                className="text-sm font-medium text-topos-brand-text hover:underline"
              >
                View all notifications
              </Link>
            </div>
            <CardDescription>
              {unread.state === "ok"
                ? `${formatCount(unread.count)} unread`
                : "The unread count could not be loaded."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {recentNotifications.state !== "ok" ? (
              <p className="text-xs text-topos-ink-subtle">
                Recent notifications could not be loaded.
              </p>
            ) : recentNotifications.items.length === 0 ? (
              <EmptyState
                title="No notifications yet"
                description="Activity on your classes will appear here."
              />
            ) : (
              <ul className="divide-y divide-topos-line">
                {recentNotifications.items.map((entry) => (
                  <li key={entry.id} className="py-3 first:pt-0 last:pb-0">
                    <p
                      className={
                        entry.read
                          ? "text-sm text-topos-ink-muted"
                          : "text-sm font-medium text-topos-ink"
                      }
                    >
                      {entry.title}
                      {entry.read ? null : (
                        <span className="sr-only"> (unread)</span>
                      )}
                    </p>
                    {entry.body ? (
                      <p className="mt-0.5 truncate text-xs text-topos-ink-subtle">
                        {entry.body}
                      </p>
                    ) : null}
                    <p className="mt-1 text-xs text-topos-ink-subtle">
                      {formatDateTime(entry.createdAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Recent submissions</CardTitle>
            <CardDescription>
              The latest answers handed in. A score appears only once it exists;
              “Not published” means the student cannot see it yet.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {failed ? (
              <p className="text-sm text-topos-ink-muted">
                This section could not be loaded.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Student</TableHead>
                    <TableHead>Assessment</TableHead>
                    <TableHead>Submitted</TableHead>
                    <TableHead numeric>Score</TableHead>
                    <TableHead>Visibility</TableHead>
                  </TableRow>
                </TableHeader>
                {recentSubmissions.length === 0 ? (
                  <TableEmpty colSpan={5}>
                    Nothing has been submitted yet.
                  </TableEmpty>
                ) : (
                  <TableBody>
                    {recentSubmissions.map((row) => (
                      <TableRow key={row.attemptId}>
                        <TableCell>{row.studentName || "—"}</TableCell>
                        <TableCell>{row.assessmentTitle || "—"}</TableCell>
                        <TableCell>{formatDateTime(row.submittedAt)}</TableCell>
                        <TableCell numeric>
                          {row.score === null
                            ? "—"
                            : `${row.score} / ${row.maxScore ?? "—"}`}
                        </TableCell>
                        <TableCell>
                          {row.published ? (
                            <StatusPill tone="success" size="sm">
                              Published
                            </StatusPill>
                          ) : (
                            <StatusPill tone="neutral" size="sm">
                              Not published
                            </StatusPill>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                )}
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <CardTitle>Appeals waiting</CardTitle>
              <Link
                href="/teacher/appeals"
                className="text-sm font-medium text-topos-brand-text hover:underline"
              >
                Open the queue
              </Link>
            </div>
            <CardDescription>
              Oldest first: an appeal a student filed days ago is not allowed to
              fall behind one filed today.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {failed ? (
              <p className="text-sm text-topos-ink-muted">
                This section could not be loaded.
              </p>
            ) : pendingAppeals.length === 0 ? (
              <EmptyState
                icon={DoorOpen}
                title="No appeals waiting"
                description="When a student appeals a published result, it appears here."
              />
            ) : (
              <ul className="divide-y divide-topos-line">
                {pendingAppeals.map((row) => (
                  <li key={row.appealId} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link
                        href={`/teacher/appeals/${row.appealId}`}
                        className="text-sm font-medium hover:underline"
                      >
                        {row.studentName || "Student"}
                      </Link>
                      <StatusPill
                        tone={row.scope === "OVERALL" ? "info" : "neutral"}
                        size="sm"
                      >
                        {row.scope === "OVERALL"
                          ? "Overall grade"
                          : "One question"}
                      </StatusPill>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-topos-ink-muted">
                      {row.assessmentTitle || "Assessment"}
                    </p>
                    <p className="mt-1 text-xs text-topos-ink-subtle">
                      Filed {formatDateTime(row.createdAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
