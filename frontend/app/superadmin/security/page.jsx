import { redirect } from "next/navigation";
import {
  fetchActiveSessions,
  fetchActivityLogs,
  fetchPasskeys,
  fetchUser,
} from "@/actions/auth-queries";
import SecurityDashboardClient from "@/components/dashboard/SecurityDashboardClient";
import { ROLES, requireRole } from "@/lib/auth/roles";

export const metadata = {
  title: "Account Security",
  description: "Protect your TOPOS administrator account.",
};

/**
 * RESOLVED in UI-redesign slice 4 (2026-12-03). This note previously said the
 * security surface was BLOCKED: `SecurityDashboardClient` rendered landing-page
 * chrome — `min-h-screen`, animated blur orbs, a `text-4xl md:text-5xl` headline,
 * gradient text, `backdrop-blur-2xl`, a client-derived "Security Score" — none of
 * which matched the console, and restyling it here would have changed three other
 * role areas.
 *
 * Slice 4 redesigned it deliberately, in the shared component, because
 * `/teacher/security` **is** that component plus a 39-line wrapper: there is no
 * teacher-only markup to target, so the four consoles had to move together. The
 * chrome listed above is gone, and the score is now labelled for what it is — a
 * self-check over MFA and passkeys this page already knows.
 *
 * This page's own props, gate and metadata are unchanged.
 */
export default async function SuperadminSecurityPage() {
  const [user, logs, sessions, passkeys] = await Promise.all([
    fetchUser(),
    fetchActivityLogs(),
    fetchActiveSessions(),
    fetchPasskeys(),
  ]);

  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.SUPERADMIN]);
  if (gate) redirect(gate.redirect);

  return (
    <SecurityDashboardClient
      user={user}
      logs={logs}
      sessions={sessions}
      passkeys={passkeys}
    />
  );
}
