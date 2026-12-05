import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import { fetchBlacklist } from "@/actions/superadmin";
import { requireRole } from "@/lib/auth/roles";
import BlacklistClient from "./BlacklistClient";

export const metadata = { title: "Security Blacklist" };

export default async function SuperadminBlacklistPage() {
  const user = await fetchUser();
  const gate = requireRole(user, ["SUPERADMIN"]);
  if (gate) redirect(gate.redirect);
  const blacklist = await fetchBlacklist();

  return <BlacklistClient initialEntries={blacklist} />;
}
