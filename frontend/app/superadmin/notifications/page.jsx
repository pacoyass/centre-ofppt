import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import NotificationsPage from "@/components/notifications/NotificationsPage";
import { requireRole } from "@/lib/auth/roles";

export const metadata = {
  title: "Notifications",
  description: "Review platform alerts and administrative updates.",
};

export default async function Page() {
  const user = await fetchUser();
  const gate = requireRole(user, ["SUPERADMIN"]);
  if (gate) redirect(gate.redirect);
  return (
    <NotificationsPage description="Review platform alerts and administrative updates." />
  );
}
