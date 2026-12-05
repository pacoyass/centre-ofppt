import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import NotificationsPage from "@/components/notifications/NotificationsPage";
import { requireRole } from "@/lib/auth/roles";

export default async function Page() {
  const user = await fetchUser();
  const gate = requireRole(user, ["ADMIN"]);
  if (gate) redirect(gate.redirect);
  return <NotificationsPage />;
}
