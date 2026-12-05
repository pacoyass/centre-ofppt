"use client";

import {
  GraduationCap,
  Mail,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatGrid } from "@/components/ui/stat-tile";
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
import { monogramInitial } from "@/lib/monogram";
import { severityFor } from "@/lib/superadmin/severity";
import { AttentionBand } from "../../components/superadmin/attention-band";
import {
  formatDate,
  formatDateTime,
  isUnavailable,
  MetricTile,
  Panel,
  SectionHeading,
  StatLine,
  UnavailableNote,
} from "../../components/superadmin/overview-primitives";
import { SignupTrend } from "../../components/superadmin/signup-trend";

/**
 * Platform Overview - `/superadmin`.
 *
 * ## What this page is for
 *
 * Platform administration and governance: what needs attention, the state of the
 * platform, whether it is growing, its security posture, and the administrative
 * activity this console can observe. It reports nothing academic.
 *
 * ## Reading order
 *
 * The page is laid out as four questions, in the order an operator asks them:
 *
 * 1. **Needs attention** - does anything require action? Answered before any
 *    number, and answered with a condition rather than a repeated figure.
 * 2. **Platform state** - the six figures that describe the platform now.
 * 3. **Platform growth** - is it moving? A 30-day window, drawn without a chart
 *    library, with the 7-day and 30-day sums beneath it.
 * 4. **Platform activity** - who did what administratively, which invitations are
 *    outstanding, and which accounts exist.
 *
 * ## Where the numbers come from
 *
 * Every counter comes from the SUPERADMIN governance aggregate
 * (`GET /api/superadmin/platform-overview`), never from the paginated account
 * list: deriving "Total accounts" from `users.length` reported the page size once
 * the platform outgrew one page. The role distribution is counted per role by the
 * backend for the same reason.
 *
 * ## What it refuses to do
 *
 * Nothing here is fabricated. A figure that could not be read arrives as `null`
 * and renders `Unavailable`; a trend that could not be read renders an
 * `UnavailableNote` rather than a flat line at zero. Each figure appears once:
 * severity is expressed through the tile and line tones, and the attention band
 * states conditions rather than repeating the numbers below it.
 *
 * Nothing here scores, forecasts or simulates.
 */

/**
 * Invitation `status` and a user's `isActive` both collapse to the three
 * sanctioned status tones, so the marker is driven by tone + text rather than
 * by colour alone (§D.8).
 */
function StatusMarker({ status }) {
  const active = status === "ACCEPTED" || status === true;
  const pending = status === "PENDING";

  return (
    <StatusPill
      tone={pending ? "warning" : active ? "success" : "danger"}
      size="sm"
      dot
    >
      {pending ? "Pending" : active ? "Active" : "Suspended"}
    </StatusPill>
  );
}

function Avatar({ name, email }) {
  const letter = monogramInitial(name, email);

  return (
    // Decorative: the name is rendered as text immediately beside it, so the
    // initial must not be announced twice.
    <span
      aria-hidden="true"
      className="flex size-7 shrink-0 items-center justify-center rounded-topos-pill bg-topos-brand-soft text-xs font-bold text-topos-brand-text"
    >
      {letter}
    </span>
  );
}

function PanelLink({ href, children }) {
  return (
    <Button asChild variant="ghost" size="sm">
      <Link href={href}>{children}</Link>
    </Button>
  );
}

/**
 * Supporting line under "Total accounts".
 *
 * The tile counts live accounts, so the historical row count is stated only as
 * the difference it makes: accounts that were deleted. Saying "Live accounts -
 * 2 deleted" is the whole story; leaving it out would let a reader assume the
 * platform never had more.
 */
function accountHint(live, historical) {
  if (typeof historical !== "number" || historical <= live) {
    return "Live accounts";
  }

  const deleted = historical - live;
  return `Live accounts \u00b7 ${deleted} deleted`;
}

/** A severity resolved from the threshold policy, or `neutral` when unknown. */
const toneFor = (indicator, value) =>
  severityFor(indicator, value) ?? "neutral";

export default function SuperadminDashboardClient({
  metrics,
  growth = null,
  recentUsers = [],
  recentInvitations = [],
  recentActivity = [],
  security = {},
}) {
  const available = metrics?.available === true;
  // `null` throughout means "not retrieved"; only a real number is rendered.
  const total = metrics?.totalUsers ?? null;
  const active = metrics?.activeUsers ?? null;
  // Counted by the backend over live accounts. Deriving it as `total - active`
  // would fold every soft-deleted account into "Suspended".
  const suspended = metrics?.suspendedUsers ?? null;
  const mfaEnabled = metrics?.mfaEnabled ?? null;
  const mfaRate = metrics?.mfaAdoptionRate ?? null;
  const locked = metrics?.lockedUsers ?? null;
  const unverified = metrics?.unverifiedUsers ?? null;
  const failedLogins = metrics?.failedLogins24h ?? null;
  const roleDistribution = metrics?.roleDistribution ?? [];
  const blockedIdentities = security?.blacklistCount ?? null;

  // Deriving teaching accounts from the role counts is not an academic
  // aggregate: it counts TEACHER role assignments among platform accounts, which
  // is a fact about identity rather than about classes, learners or work.
  const teachingAccounts =
    roleDistribution.find((entry) => entry.role === "TEACHER")?.count ?? null;

  const activeTone =
    typeof active === "number" && typeof total === "number" && total > 0
      ? active === total
        ? "success"
        : "neutral"
      : "neutral";

  return (
    <div className="flex max-w-topos-wide flex-col gap-10">
      <PageHeader
        eyebrow="Overview"
        title="Platform Overview"
        description="Platform administration and governance: accounts and role assignments, administrative activity, access controls and security posture."
      />

      {!available && (
        <UnavailableNote title="Platform aggregates unavailable">
          The platform-wide governance aggregate could not be retrieved, so no
          account or access figure is shown. An unreachable metric is not a
          zero: this page will not report a count it did not receive. Reload to
          try again.
        </UnavailableNote>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* 1. Needs attention - the question asked before any number           */}
      {/* ------------------------------------------------------------------ */}
      <section aria-labelledby="attention-heading">
        <AttentionBand
          values={{
            mfaAdoption: mfaRate,
            lockedAccounts: locked,
            unverifiedEmails: unverified,
          }}
        />
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 2. Platform state                                                   */}
      {/* ------------------------------------------------------------------ */}
      <section className="flex flex-col gap-5">
        <SectionHeading
          title="Platform state"
          description="Who holds an account on this platform, what role they hold, and whether the account is usable."
          aside={
            available && metrics?.generatedAt
              ? `Generated ${formatDateTime(metrics.generatedAt)}`
              : null
          }
        />

        <StatGrid columns={6}>
          <MetricTile
            href="/superadmin/users"
            icon={Users}
            label="Total accounts"
            value={total}
            hint={
              isUnavailable(total)
                ? "Unavailable"
                : accountHint(total, metrics?.historicalUsers)
            }
          />
          <MetricTile
            icon={UserCheck}
            label="Active accounts"
            value={active}
            tone={activeTone}
            hint={
              isUnavailable(active) || isUnavailable(suspended)
                ? "Unavailable"
                : `${suspended} suspended`
            }
          />
          <MetricTile
            icon={ShieldAlert}
            label="Suspended"
            value={suspended}
            tone={toneFor("suspendedAccounts", suspended)}
            hint={
              isUnavailable(suspended)
                ? "Unavailable"
                : "Account access removed"
            }
          />
          <MetricTile
            icon={GraduationCap}
            label="Teaching accounts"
            value={teachingAccounts}
            hint={
              isUnavailable(teachingAccounts)
                ? "Unavailable"
                : "TEACHER role accounts"
            }
          />
          <MetricTile
            href="/superadmin/invitations"
            icon={Mail}
            label="Pending invites"
            value={metrics?.pendingInvitations ?? null}
            hint="Awaiting acceptance"
          />
          <MetricTile
            icon={ShieldCheck}
            label="MFA adoption"
            value={isUnavailable(mfaRate) ? null : `${mfaRate}%`}
            tone={toneFor("mfaAdoption", mfaRate)}
            hint={
              isUnavailable(mfaEnabled) || isUnavailable(total)
                ? "Unavailable"
                : `${mfaEnabled} of ${total} accounts`
            }
          />
        </StatGrid>

        <div className="grid min-h-0 grid-cols-1 gap-5 lg:grid-cols-3">
          <Panel
            className="lg:col-span-2"
            title="Platform growth"
            action={<PanelLink href="/superadmin/users">All users</PanelLink>}
            footer="The series is a calendar-day window; the platform's rolling 24h/7d/30d counters answer a slightly different question and are not shown here as the same figure."
          >
            <SignupTrend growth={growth} />
          </Panel>

          <div className="flex flex-col gap-5">
            <Panel
              className="flex-1"
              title="Security posture"
              action={
                <PanelLink href="/superadmin/blacklist">Blacklist</PanelLink>
              }
            >
              {/* The panel stretches to the growth card's height, so the note is
                  anchored to the bottom edge: the row's two cards then end on the
                  same line instead of leaving a ragged gap under this one. */}
              <div className="flex h-full flex-col">
                <div className="flex flex-col px-5 py-2">
                  <StatLine
                    label="Blocked identities"
                    value={blockedIdentities}
                  />
                  <StatLine
                    label="Failed logins (24h)"
                    value={failedLogins}
                    tone={toneFor("failedLogins24h", failedLogins)}
                  />
                  <StatLine
                    label="Locked accounts"
                    value={locked}
                    tone={toneFor("lockedAccounts", locked)}
                  />
                  <StatLine
                    label="Unverified emails"
                    value={unverified}
                    tone={toneFor("unverifiedEmails", unverified)}
                  />
                  <StatLine
                    label="Without MFA"
                    value={
                      isUnavailable(mfaEnabled) || isUnavailable(total)
                        ? null
                        : total - mfaEnabled
                    }
                  />
                  <StatLine
                    label="Active sessions"
                    value={metrics?.activeSessions ?? null}
                  />
                </div>
                <p className="mt-auto px-5 pb-4 text-[11px] leading-relaxed text-topos-ink-subtle">
                  Blocked identities come from the security blacklist, sessions
                  are live refresh sessions, and account security events are in
                  Audit Logs.
                </p>
              </div>
            </Panel>

            {/* The role-distribution panel was removed by decision: it was not
                in the approved wireframe. The role counts stay in `metrics`,
                because the "Teaching accounts" tile derives its figure from
                them - it is not an academic aggregate. */}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 3. Platform activity                                                */}
      {/* ------------------------------------------------------------------ */}
      <section className="flex flex-col gap-5">
        <SectionHeading
          title="Platform activity"
          description="Administrative operations, the onboarding channel this console can observe, and the accounts that exist."
        />

        <div className="grid min-h-0 grid-cols-1 gap-5 lg:grid-cols-3">
          <Panel
            className="lg:col-span-2"
            title="Recent administrative operations"
            action={
              <PanelLink href="/superadmin/audit-logs">Audit Logs</PanelLink>
            }
            footer="Service availability, import processing and file-processing status are not exposed to this console; no composite status figure is derived or displayed."
          >
            <div
              className="max-h-[420px] min-h-0 overflow-auto"
              data-lenis-prevent
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Actor</TableHead>
                    <TableHead>Operation</TableHead>
                    <TableHead>When</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recentActivity.length === 0 ? (
                    <TableEmpty colSpan={3}>
                      No administrative operations recorded yet.
                    </TableEmpty>
                  ) : (
                    recentActivity.map((event) => (
                      <TableRow key={event.id}>
                        <TableCell className="max-w-0 truncate">
                          <span className="text-xs font-medium text-topos-ink">
                            {event.userName ?? event.userEmail ?? "System"}
                          </span>
                        </TableCell>
                        <TableCell className="max-w-0 truncate">
                          <span className="font-topos-mono text-[11px] text-topos-ink-muted">
                            {event.action}
                          </span>
                        </TableCell>
                        <TableCell className="text-xs whitespace-nowrap text-topos-ink-muted">
                          {formatDateTime(event.createdAt)}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </Panel>

          <Panel
            title="Invitations"
            action={
              <PanelLink href="/superadmin/invitations">Manage</PanelLink>
            }
            footer="Invitations are the only onboarding channel this console can observe; there is no self-service enrolment metric."
          >
            {recentInvitations.length === 0 ? (
              <EmptyState
                icon={Mail}
                title="No invitations issued yet"
                description="Invitations appear here as soon as an account is invited."
              />
            ) : (
              <ul className="flex flex-col">
                {recentInvitations.map((invitation) => (
                  <li
                    key={invitation.id}
                    className="flex items-center justify-between gap-3 border-b border-topos-line px-5 py-3 last:border-b-0"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate text-xs font-medium text-topos-ink">
                        {invitation.email}
                      </span>
                      <span className="truncate text-[11px] text-topos-ink-subtle">
                        {invitation.roleName ?? "No role"}
                      </span>
                    </div>
                    <StatusMarker status={invitation.status} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        {/* The account table keeps its own full-width row: four columns in a
            third of the page truncate Role/Status/Created. */}
        <Panel
          title="Recently created accounts"
          action={<PanelLink href="/superadmin/users">All users</PanelLink>}
        >
          <div
            className="max-h-[420px] min-h-0 overflow-auto"
            data-lenis-prevent
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Account</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Created</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recentUsers.length === 0 ? (
                  <TableEmpty colSpan={4}>No accounts exist yet.</TableEmpty>
                ) : (
                  recentUsers.map((user) => (
                    <TableRow key={user.id}>
                      <TableCell>
                        <div className="flex items-center gap-2.5">
                          <Avatar name={user.name} email={user.email} />
                          <div className="flex min-w-0 flex-col">
                            <span className="truncate text-xs font-medium text-topos-ink">
                              {user.name?.trim() || "Unnamed"}
                            </span>
                            <span className="truncate text-xs text-topos-ink-muted">
                              {user.email}
                            </span>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <StatusPill tone="neutral" size="sm">
                          {user.roleName ?? "USER"}
                        </StatusPill>
                      </TableCell>
                      <TableCell>
                        <StatusMarker status={user.isActive} />
                      </TableCell>
                      <TableCell className="text-xs text-topos-ink-muted">
                        {formatDate(user.createdAt)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </Panel>
      </section>
    </div>
  );
}
