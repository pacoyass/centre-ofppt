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
  title: "Security Dashboard | Identity Center",
  description: "Manage your account security, active sessions, and passkeys.",
};

export default async function AccountSecurityPage() {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.USER]);
  if (gate) redirect(gate.redirect);

  const [logs, sessions, passkeys] = await Promise.all([
    fetchActivityLogs(),
    fetchActiveSessions(),
    fetchPasskeys(),
  ]);

  return (
    <SecurityDashboardClient
      user={user}
      logs={logs}
      sessions={sessions}
      passkeys={passkeys}
    />
  );
}
