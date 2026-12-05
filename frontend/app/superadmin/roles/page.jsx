import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import { fetchPermissions, fetchRoles } from "@/actions/superadmin";
import { requireRole } from "@/lib/auth/roles";
import RolesManagerClient from "./RolesManagerClient";

export const metadata = { title: "Roles & Permissions" };

export default async function SuperadminRolesPage() {
  const user = await fetchUser();
  const gate = requireRole(user, ["SUPERADMIN"]);
  if (gate) redirect(gate.redirect);
  const [roles, permissions] = await Promise.all([
    fetchRoles(),
    fetchPermissions(),
  ]);

  return (
    <RolesManagerClient
      initialRoles={roles ?? []}
      allPermissions={permissions}
      rolesUnavailable={roles === null}
    />
  );
}
