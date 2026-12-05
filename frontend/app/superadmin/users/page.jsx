import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import { fetchRoles, fetchUsers } from "@/actions/superadmin";
import { requireRole } from "@/lib/auth/roles";
import UsersTableClient from "./UsersTableClient";

export const metadata = { title: "Users" };

/** Rows per page: enough to scan, small enough to stay a page. */
const PAGE_SIZE = 50;

/**
 * `true`/`false` are the only values that mean anything; everything else is "no
 * filter". A malformed value must widen the list rather than return a subset
 * behind a page that looks filtered.
 */
const asBoolean = (value) => {
  if (value === "true") return true;
  if (value === "false") return false;
  return null;
};

export default async function SuperadminUsersPage({ searchParams }) {
  const user = await fetchUser();
  const gate = requireRole(user, ["SUPERADMIN"]);
  if (gate) redirect(gate.redirect);

  const params = await searchParams;
  const page = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const asText = (value) => (typeof value === "string" ? value : "");

  // The URL is the single source of truth for the filters, so a filtered view is
  // shareable and survives a reload. They are applied by the backend, which is
  // what makes `pagination.total` the number of **matches** rather than the size
  // of the page that happens to be on screen.
  const filters = {
    search: asText(params.search),
    roleName: asText(params.roleName) || null,
    isActive: asBoolean(params.isActive),
    mfaEnabled: asBoolean(params.mfaEnabled),
    emailVerified: asBoolean(params.emailVerified),
  };

  const [result, roles] = await Promise.all([
    fetchUsers({ page, limit: PAGE_SIZE, ...filters }),
    fetchRoles(),
  ]);

  return (
    <UsersTableClient
      initialUsers={result.users}
      pagination={result.pagination}
      roles={roles}
    />
  );
}
