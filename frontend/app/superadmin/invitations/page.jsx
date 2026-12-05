import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import { fetchInvitations, fetchRoles } from "@/actions/superadmin";
import { requireRole } from "@/lib/auth/roles";
import InvitationsManagerClient from "./InvitationsManagerClient";

export const metadata = { title: "Invitations" };

export default async function SuperadminInvitationsPage() {
  const user = await fetchUser();
  const gate = requireRole(user, ["SUPERADMIN"]);
  if (gate) redirect(gate.redirect);
  const [invitations, roles] = await Promise.all([
    fetchInvitations(),
    fetchRoles(),
  ]);

  return (
    <InvitationsManagerClient initialInvitations={invitations} roles={roles} />
  );
}
