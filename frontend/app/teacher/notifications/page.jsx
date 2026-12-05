import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import NotificationsPage from "@/components/notifications/NotificationsPage";
import { ROLES, requireRole } from "@/lib/auth/roles";

export const metadata = { title: "Notifications" };

export default async function Page() {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.TEACHER]);
  if (gate) redirect(gate.redirect);

  return <NotificationsPage />;
}
