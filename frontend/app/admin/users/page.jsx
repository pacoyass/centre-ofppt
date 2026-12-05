import Link from "next/link";
import { redirect } from "next/navigation";

import { fetchAdminRoles, fetchAdminUsers } from "@/actions/admin-user-queries";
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
import { AdminUserAccountControls } from "./AdminUserAccountControls";
import { AdminUserRoleControls } from "./AdminUserRoleControls";
import { AdminUsersToolbar } from "./AdminUsersToolbar";

export const metadata = { title: "Users" };

const PAGE_LIMIT = 20;

/**
 * Mirrors `PRIVILEGED_ROLES` in `backend/src/core/security/roles.js`.
 *
 * The backend is the authority — `AdminService.assignUserRole` refuses these to
 * anyone but a SUPERADMIN — and this copy exists only so the pickers do not
 * offer an option that is certain to fail. A refusal that still reaches the API
 * is displayed verbatim.
 */
const PRIVILEGED_ROLES = new Set(["SUPERADMIN", "TEACHER"]);

/** Roles whose presence makes "Revoke admin access" meaningful. */
const ADMIN_ROLE_NAMES = new Set(["ADMIN", "SUPERADMIN"]);

function pageHref({ search, page }) {
  const params = new URLSearchParams();
  if (search) params.set("q", search);
  if (page > 1) params.set("page", String(page));

  const queryString = params.toString();
  return queryString ? `/admin/users?${queryString}` : "/admin/users";
}

/** `jour mois année`, in the business timezone rather than a machine-local one. */
function formatDate(value) {
  if (!value) return "—";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  return new Intl.DateTimeFormat("fr-MA", {
    dateStyle: "medium",
    timeZone: "Africa/Casablanca",
  }).format(date);
}

/**
 * Sign-in state as a pill.
 *
 * Tone says what the state *is*, not how loud it can be: blocked is the only
 * fault here, an active account is healthy, and a suspended one is inert. "Active"
 * previously used the brand colour, which spent the page's 10% accent on a status
 * that is true for most rows.
 */
function StatusBadge({ isActive, isPlatformBanned }) {
  if (isPlatformBanned) {
    return (
      <StatusPill tone="danger" size="sm" dot>
        Blocked
      </StatusPill>
    );
  }

  return (
    <StatusPill tone={isActive ? "success" : "neutral"} size="sm" dot>
      {isActive ? "Active" : "Suspended"}
    </StatusPill>
  );
}

/**
 * `/admin/users` — account and role management for institution administrators.
 *
 * Backed by `GET /api/admin/users`, `GET /api/admin/roles` and the four write
 * endpoints under the same prefix, which the router admits for ADMIN and
 * SUPERADMIN (`authorize('ADMIN', 'SUPERADMIN')`). This page therefore grants
 * no access the signed-in account did not already have; it puts the surface the
 * backend already exposes inside the workspace an administrator actually owns,
 * instead of pointing them at `/superadmin`, which their account cannot enter.
 *
 * Three failure modes stay distinct: an expired session redirects, a 403 says
 * the account may not use this endpoint, and a genuine empty result says so. A
 * failed request is never rendered as "there are no accounts".
 */
export default async function AdminUsersPage({ searchParams }) {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.ADMIN, ROLES.SUPERADMIN]);
  if (gate) redirect(gate.redirect);

  const params = (await searchParams) ?? {};
  const search = typeof params.q === "string" ? params.q.trim() : "";
  const requestedPage = Number.parseInt(String(params.page ?? "1"), 10);
  const page =
    Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : 1;

  const [usersResult, rolesResult] = await Promise.all([
    fetchAdminUsers({ page, limit: PAGE_LIMIT, search }),
    fetchAdminRoles(),
  ]);

  if (usersResult.state === "unauthenticated") redirect("/auth/login");

  const actorRoles = getUserRoles(user);
  const isSuperadmin = actorRoles.includes(ROLES.SUPERADMIN);
  const actorId = user.id ?? null;

  const allRoles = rolesResult.state === "ok" ? rolesResult.roles : [];
  const assignableRoles = allRoles.filter(
    (role) => isSuperadmin || !PRIVILEGED_ROLES.has(role.name),
  );

  const { users, total, totalPages } = usersResult;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administration"
        title="Users"
        description="Every account on the platform, with its roles and sign-in status. Roles are additive: an account can hold several at once."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/roles">View roles</Link>
          </Button>
        }
      />

      <AdminUsersToolbar search={search} />

      {usersResult.state === "forbidden" ? (
        <AlertPanel
          tone="warning"
          title="This area is not open to your account"
        >
          Account administration is available to administrators and
          superadministrators only.
        </AlertPanel>
      ) : usersResult.state === "error" ? (
        <AlertPanel title="Accounts could not be loaded">
          {usersResult.message || "The request to the server failed."}
        </AlertPanel>
      ) : (
        <>
          <section className="overflow-hidden rounded-topos-3 border border-topos-line bg-topos-surface">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Person</TableHead>
                  <TableHead>Roles</TableHead>
                  <TableHead>Sign-in</TableHead>
                  <TableHead>2FA</TableHead>
                  <TableHead>Joined</TableHead>
                  <TableHead className="text-right">Controls</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.length === 0 ? (
                  <TableEmpty colSpan={6}>
                    {search
                      ? `No account matched “${search}”.`
                      : "There are no accounts to show yet."}
                  </TableEmpty>
                ) : (
                  users.map((account) => {
                    const heldRoles = account.roles.map((role) => ({
                      ...role,
                      removable:
                        isSuperadmin || !PRIVILEGED_ROLES.has(role.name),
                    }));

                    const heldNames = new Set(
                      account.roles.map((role) => role.name),
                    );

                    const availableRoles = assignableRoles.filter(
                      (role) => !heldNames.has(role.name),
                    );

                    // A non-superadmin cannot write to an account that holds
                    // SUPERADMIN: the backend throws before the write.
                    const locked =
                      !isSuperadmin && heldNames.has(ROLES.SUPERADMIN);

                    const holdsAdminRole = account.roles.some((role) =>
                      ADMIN_ROLE_NAMES.has(role.name),
                    );

                    return (
                      <TableRow key={account.id} className="align-top">
                        <TableCell className="whitespace-normal">
                          <p className="font-medium text-topos-ink">
                            {account.name?.trim() || "Unnamed account"}
                          </p>
                          <p className="text-xs text-topos-ink-muted">
                            {account.email}
                          </p>
                          {account.id === actorId ? (
                            <p className="mt-1 text-[11px] text-topos-ink-subtle">
                              This is you
                            </p>
                          ) : null}
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          <AdminUserRoleControls
                            userId={account.id}
                            heldRoles={heldRoles}
                            availableRoles={locked ? [] : availableRoles}
                            locked={locked}
                          />
                        </TableCell>
                        <TableCell>
                          <StatusBadge
                            isActive={account.isActive}
                            isPlatformBanned={account.isPlatformBanned}
                          />
                        </TableCell>
                        <TableCell className="text-xs text-topos-ink-muted">
                          {account.mfaEnabled ? "Enabled" : "Off"}
                        </TableCell>
                        <TableCell className="text-xs text-topos-ink-muted tabular-nums">
                          {formatDate(account.createdAt)}
                        </TableCell>
                        <TableCell>
                          <AdminUserAccountControls
                            userId={account.id}
                            name={account.name}
                            isActive={account.isActive}
                            isSelf={account.id === actorId}
                            canManage={!locked}
                            holdsAdminRole={holdsAdminRole}
                          />
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {total === 0
                ? "No accounts"
                : `Showing ${users.length} of ${total} account${total === 1 ? "" : "s"}`}
              {totalPages > 1 ? ` · page ${page} of ${totalPages}` : ""}
            </p>

            {totalPages > 1 ? (
              <div className="flex items-center gap-2">
                {page > 1 ? (
                  <Button asChild variant="outline" size="sm">
                    <Link href={pageHref({ search, page: page - 1 })}>
                      Previous
                    </Link>
                  </Button>
                ) : null}
                {page < totalPages ? (
                  <Button asChild variant="outline" size="sm">
                    <Link href={pageHref({ search, page: page + 1 })}>
                      Next
                    </Link>
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </>
      )}

      <p className="text-xs text-muted-foreground">
        Revoking admin access resets an account to the USER role. Accounts are
        never deleted from this screen, and an account&apos;s email address is
        not editable here.
      </p>
    </div>
  );
}
