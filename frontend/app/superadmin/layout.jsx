import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import ConsoleShell from "@/components/layout/ConsoleShell";
import { requireRole } from "@/lib/auth/roles";
import { getAvailableWorkspaces } from "@/lib/workspaces/workspaces";

// SUPERADMIN console information architecture (TOPOS Platform Console):
//   Overview · Educational Platform · Identity & Access · Governance ·
//   Platform · My Account
//
// ## Two overviews, two independent pages
//
// Turn 307 split what used to be one combined overview:
//
// - `/superadmin` is Platform Overview: accounts, role assignments, access
//   controls, administrative activity and security posture. It reports nothing
//   academic and does not request the academic endpoint.
// - `/superadmin/academic` is Academic Overview: the platform-wide educational
//   aggregates served by `GET /api/superadmin/academic-overview`, a dedicated
//   read-only endpoint mounted behind the SUPERADMIN guard.
//
// They have distinct destinations, so neither declares `aliasOf` and each gets
// its own `aria-current` state on its own route. The two pages share
// presentational primitives only; no endpoint, aggregate or API contract is
// duplicated.
//
// ## Items that are still deliberately absent
//
// "Classes & Enrollments", "Students & Teachers" and "Learning Activity" are
// not present. A nav item is only added when a real, SUPERADMIN-safe read-only
// page and API already exist, and none of those three has one:
//
// - There is no `/superadmin/classes`, `/superadmin/students`,
//   `/superadmin/teachers` or `/superadmin/learning-content` route.
// - The academic operational APIs that own those resources remain guarded by
//   `authorize('TEACHER')` with no SUPERADMIN bypass (decision A-1-g). The
//   aggregate endpoint returns counts only and grants no academic permission,
//   so it cannot back a per-class or per-learner console page.
//
// Adding those items would mean either a dead link or a route that exposes
// TEACHER-only functionality to the platform console, which would bypass RBAC.
// Prisma models are not user-facing features, so their existence is not a
// reason to add a destination. The capability gap is reported, not papered
// over with placeholder pages.
//
// "Security" sits under My Account rather than Governance: the only Security
// route in this console is `/superadmin/security`, which manages the signed-in
// administrator's own account (MFA, sessions, passkeys). Platform-level
// security evidence lives in Audit Logs and Blacklist.
const NAV = [
  {
    group: "Overview",
    items: [
      {
        label: "Platform Overview",
        href: "/superadmin",
        icon: "LayoutDashboard",
      },
    ],
  },
  {
    group: "Educational Platform",
    items: [
      {
        label: "Academic Overview",
        href: "/superadmin/academic",
        icon: "GraduationCap",
      },
    ],
  },
  {
    group: "Identity & Access",
    items: [
      { label: "Users", href: "/superadmin/users", icon: "Users" },
      {
        label: "Roles & Permissions",
        href: "/superadmin/roles",
        icon: "ShieldCheck",
      },
      { label: "Invitations", href: "/superadmin/invitations", icon: "Mail" },
    ],
  },
  {
    group: "Governance",
    items: [
      { label: "Audit Logs", href: "/superadmin/audit-logs", icon: "History" },
      {
        label: "Blacklist",
        href: "/superadmin/blacklist",
        icon: "ShieldAlert",
      },
    ],
  },
  {
    group: "Platform",
    items: [
      {
        label: "Notifications",
        href: "/superadmin/notifications",
        icon: "Bell",
      },
    ],
  },
  {
    group: "My Account",
    items: [
      { label: "Profile", href: "/superadmin/profile", icon: "User" },
      {
        label: "Preferences",
        href: "/superadmin/preferences",
        icon: "SlidersHorizontal",
      },
      { label: "Security", href: "/superadmin/security", icon: "ShieldCheck" },
    ],
  },
];

export const metadata = {
  title: {
    template: "%s | TOPOS Console",
    default: "TOPOS Console",
  },
  description: "TOPOS platform administration console.",
};

export default async function SuperadminLayout({ children }) {
  const user = await fetchUser();

  const gate = requireRole(user, ["SUPERADMIN"]);
  if (gate) redirect(gate.redirect);

  // UI Phase 1: workspace switching is explicit. The console never embeds
  // teacher navigation; a multi-role account switches with the footer control.
  const workspaces = getAvailableWorkspaces(user);

  return (
    <ConsoleShell
      navItems={NAV}
      user={user}
      title="TOPOS Console"
      notificationHref="/superadmin/notifications"
      workspaces={workspaces}
      currentWorkspace="console"
    >
      {children}
    </ConsoleShell>
  );
}
