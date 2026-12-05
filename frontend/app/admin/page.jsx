import { redirect } from "next/navigation";
import { fetchAdminStats } from "@/actions/admin";
import { fetchUser } from "@/actions/auth-queries";
import { requireRole } from "@/lib/auth/roles";
import AdminDashboardClient from "./AdminDashboardClient";

export const metadata = { title: "Admin Dashboard" };

export default async function AdminDashboardPage() {
  const user = await fetchUser();
  const gate = requireRole(user, ["ADMIN", "SUPERADMIN"]);
  if (gate) redirect(gate.redirect);

  const stats = await fetchAdminStats();

  return <AdminDashboardClient user={user} stats={stats} />;
}
