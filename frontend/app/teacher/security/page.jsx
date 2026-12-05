import { redirect } from "next/navigation";
import { fetchSecuritySnapshot, fetchUser } from "@/actions/auth-queries";
import SecurityDashboardClient from "@/components/dashboard/SecurityDashboardClient";
import { getUserRoles, ROLES, requireRole } from "@/lib/auth/roles";

export const metadata = {
  title: "Security | Teacher Area",
  description: "Manage your account security, sessions and passkeys.",
};

/**
 * A-1-i: `/teacher/security`.
 *
 * Gated on the TEACHER capability (not on a single precedence role), so an
 * account holding both SUPERADMIN and TEACHER reaches it directly. Renders the
 * same self-service security surface as the other consoles; the data comes from
 * the existing `/auth/*` and `/users/profile` endpoints, and per-resource
 * failures are surfaced instead of being shown as empty lists.
 */
export default async function TeacherSecurityPage() {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.TEACHER]);
  if (gate) redirect(gate.redirect);

  const snapshot = await fetchSecuritySnapshot();

  return (
    <SecurityDashboardClient
      user={user}
      logs={snapshot.logs}
      sessions={snapshot.sessions}
      passkeys={snapshot.passkeys}
      errors={snapshot.errors}
      roles={getUserRoles(user)}
    />
  );
}
