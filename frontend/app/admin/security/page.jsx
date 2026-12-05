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
  title: "Security Dashboard | Admin Panel",
  description: "Manage your account security, active sessions, and passkeys.",
};

export default async function AdminSecurityPage() {
  const [user, logs, sessions, passkeys] = await Promise.all([
    fetchUser(),
    fetchActivityLogs(),
    fetchActiveSessions(),
    fetchPasskeys(),
  ]);

  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.ADMIN, ROLES.SUPERADMIN]);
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
