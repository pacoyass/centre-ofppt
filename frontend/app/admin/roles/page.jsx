import Link from "next/link";
import { redirect } from "next/navigation";

import { fetchAdminRoles } from "@/actions/admin-user-queries";
import { fetchUser } from "@/actions/auth-queries";
import { AlertPanel } from "@/components/ui/alert-panel";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { StatusPill } from "@/components/ui/status-pill";
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getUserRoles, ROLES, requireRole } from "@/lib/auth/roles";

export const metadata = { title: "Roles" };

const SUPERADMIN_ONLY_ROLES = new Set(["SUPERADMIN", "TEACHER"]);

/**
 * `/admin/roles` — the role catalogue, read-only.
 *
 * This is read-only because the backend is: `/api/admin/roles` answers `GET`,
 * and creating, renaming or deleting a role lives under `/api/superadmin/roles`
 * behind `authorize('SUPERADMIN')`. There is no admin-scoped write endpoint to
 * wire, so no button is offered that would only ever return 403. Assigning an
 * existing role to an account happens on `/admin/users`.
 */
export default async function AdminRolesPage() {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.ADMIN, ROLES.SUPERADMIN]);
  if (gate) redirect(gate.redirect);

  const result = await fetchAdminRoles();
  if (result.state === "unauthenticated") redirect("/auth/login");

  const isSuperadmin = getUserRoles(user).includes(ROLES.SUPERADMIN);
  const roles = result.state === "ok" ? result.roles : [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administration"
        title="Roles"
        description="The roles an account can hold. Assign them to people from the users page."
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/admin/users">Back to users</Link>
            </Button>
            {/* Offered only to an account that can actually reach the
                superadmin console, so the control can never dead-end. */}
            {isSuperadmin ? (
              <Button asChild size="sm">
                <Link href="/superadmin/roles">Manage role definitions</Link>
              </Button>
            ) : null}
          </>
        }
      />

      {result.state === "forbidden" ? (
        <AlertPanel
          tone="warning"
          title="This area is not open to your account"
        >
          The role catalogue is available to administrators and
          superadministrators only.
        </AlertPanel>
      ) : result.state === "error" ? (
        <AlertPanel title="Roles could not be loaded">
          {result.message || "The request to the server failed."}
        </AlertPanel>
      ) : (
        <section className="overflow-hidden rounded-topos-3 border border-topos-line bg-topos-surface">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Role</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Kind</TableHead>
                <TableHead>Assignment</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {roles.length === 0 ? (
                <TableEmpty colSpan={4}>No roles are defined.</TableEmpty>
              ) : (
                roles.map((role) => {
                  const restricted = SUPERADMIN_ONLY_ROLES.has(role.name);

                  return (
                    <TableRow key={role.id} className="align-top">
                      <TableCell className="whitespace-normal">
                        <span className="font-medium text-topos-ink">
                          {role.name}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-normal text-topos-ink-muted">
                        {role.description ?? "—"}
                      </TableCell>
                      <TableCell>
                        <StatusPill
                          tone={role.isSystem ? "neutral" : "info"}
                          size="sm"
                        >
                          {role.isSystem ? "Built-in" : "Custom"}
                        </StatusPill>
                      </TableCell>
                      <TableCell className="whitespace-normal text-xs text-topos-ink-muted">
                        {restricted
                          ? "Only a superadmin can grant or revoke this role."
                          : "Assignable by any administrator."}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </section>
      )}

      <p className="text-xs text-topos-ink-subtle">
        Role definitions — their names and the permissions behind them — are
        managed at platform level. This page lists them; it does not edit them.
      </p>
    </div>
  );
}
