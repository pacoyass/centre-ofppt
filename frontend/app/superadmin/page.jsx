import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import {
  fetchAuditLogs,
  fetchBlacklist,
  fetchInvitations,
  fetchPlatformOverview,
  fetchRoles,
  fetchUsers,
} from "@/actions/superadmin";
import { requireRole } from "@/lib/auth/roles";
import ReactivationBanner from "./ReactivationBanner";
import SuperadminDashboardClient from "./SuperadminDashboardClient";

export const metadata = { title: "Platform Overview" };

/** Rows the "Recently created accounts" preview asks for, and no more. */
const RECENT_ACCOUNTS_LIMIT = 8;

/**
 * Platform administration and governance only. The academic aggregate this page
 * used to carry moved to `/superadmin/academic` in Turn 307 with its own fetch,
 * so this page does not request `GET /api/superadmin/academic-overview` at all
 * and there is exactly one place per figure.
 *
 * The counts come from the SUPERADMIN-owned governance aggregate, not from the
 * account list. `/superadmin/platform-users` is paginated (20 rows by default),
 * so counting the list reported the page size - "Total accounts 20" - as soon as
 * an installation held more accounts than one page. The list is now read only for
 * the preview table, and it is asked for exactly the rows that table renders.
 */
export default async function SuperadminDashboardPage() {
  const user = await fetchUser();
  const gate = requireRole(user, ["SUPERADMIN"]);
  if (gate) redirect(gate.redirect);

  // One stage, six reads. The activity preview and the blacklist count used to be
  // a second `Promise.all` after this one, which cost a whole backend round-trip
  // before the page could render: nothing made them depend on the four reads
  // above, or on each other, so they belong in the same stage.
  //
  // The last two are supplementary: if either endpoint fails, the overview still
  // renders its verified aggregates and the affected panel shows its empty state
  // instead of taking down the page. Their `.catch()` keeps that contract inside
  // the shared `Promise.all`, which would otherwise reject the whole page.
  //
  // The operations panel reads the administrative scope, so it shows what an
  // administrator did to identities and access - role and permission changes,
  // suspensions, invitations - rather than the sign-in stream. Audit Logs still
  // shows every event.
  const [
    overview,
    usersPage,
    rolesResult,
    invitations,
    auditResult,
    blacklist,
  ] = await Promise.all([
    fetchPlatformOverview(),
    fetchUsers({ limit: RECENT_ACCOUNTS_LIMIT }),
    fetchRoles(),
    fetchInvitations(),
    fetchAuditLogs(1, 8, "administrative").catch(() => ({ logs: [] })),
    fetchBlacklist().catch(() => []),
  ]);

  const accounts = overview?.data?.accounts ?? {};
  const access = overview?.data?.access ?? {};
  const security = overview?.data?.security ?? {};

  // Role counts are read from the roles endpoint, which counts assignments per
  // role server-side over every account. A role the backend did not count is
  // reported as `null` and dropped rather than read as a zero.
  //
  // The only figure this page still draws from the distribution is the TEACHER
  // count behind the "Teaching accounts" tile: the role-distribution panel was
  // removed by decision (step 5) because it was never in the approved wireframe.
  //
  // `null` means the roles read did not happen - the DAL now distinguishes that
  // from "the platform has no roles". The distribution is then empty, which the
  // tile already renders as "Unavailable" and never as a count of zero.
  const roleDistribution = (rolesResult ?? [])
    .map((role) => ({ role: role.name, count: role.assignmentCount }))
    .filter((entry) => typeof entry.count === "number")
    .sort((a, b) => b.count - a.count || a.role.localeCompare(b.role));

  // Every value is `null` when the aggregate could not be retrieved, which the
  // console renders as "Unavailable" - never as a zero.
  const metrics = {
    available: overview?.available === true,
    totalUsers: accounts.live ?? null,
    historicalUsers: accounts.historical ?? null,
    activeUsers: accounts.active ?? null,
    suspendedUsers: accounts.suspended ?? null,
    lockedUsers: accounts.locked ?? null,
    unverifiedUsers: accounts.unverified ?? null,
    mfaEnabled: access.mfaEnabled ?? null,
    mfaAdoptionRate: access.mfaAdoptionRate ?? null,
    activeSessions: access.activeSessions ?? null,
    failedLogins24h: security.failedLogins24h ?? null,
    pendingInvitations: invitations.filter((i) => i.status === "PENDING")
      .length,
    roleDistribution,
    generatedAt: overview?.data?.generatedAt ?? null,
  };

  // The 30-day window travels as its own prop: it is a series, not a counter, and
  // `null` means the aggregate did not carry one - which the panel renders as
  // unavailable rather than as a flat line at zero.
  const growth = overview?.data?.growth ?? null;

  // `getUsersDAL` answers with `{ users, pagination }`: the preview asks for a
  // bounded page and must take its rows, not the envelope.
  const recentUsers = [...usersPage.users].sort(
    (a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0),
  );

  const recentInvitations = [...invitations]
    .sort((a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0))
    .slice(0, 6);

  const recentActivity = [...(auditResult.logs ?? [])]
    .sort((a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0))
    .slice(0, 8);

  return (
    <>
      <ReactivationBanner />
      <SuperadminDashboardClient
        metrics={metrics}
        growth={growth}
        recentUsers={recentUsers}
        recentInvitations={recentInvitations}
        recentActivity={recentActivity}
        security={{ blacklistCount: blacklist.length }}
      />
    </>
  );
}
