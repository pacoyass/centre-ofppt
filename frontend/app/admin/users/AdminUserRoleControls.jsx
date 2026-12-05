"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import { assignRole, removeRole } from "@/actions/admin-users";
import { Button } from "@/components/ui/button";

/**
 * One Remove button per held role.
 *
 * Its own `useActionState` so removing one role cannot leave the forms above it
 * in a pending state, and its own `<form>` so the hidden ids travel with the
 * submit — the layout requires every mutation to be a real form.
 */
function RemoveRoleForm({ userId, roleId, label }) {
  const router = useRouter();
  const [state, action, isPending] = useActionState(removeRole, null);

  useEffect(() => {
    if (!state) return;

    if (state.success) {
      toast.success(state.message);
      router.refresh();
    } else if (state.message) {
      toast.error(state.message);
    }
  }, [state, router]);

  return (
    <form action={action}>
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="roleId" value={roleId} />
      <button
        type="submit"
        disabled={isPending}
        aria-label={`Remove the ${label} role`}
        className="rounded-topos-1 px-1.5 py-0.5 text-[11px] font-medium text-topos-ink-muted transition-colors hover:text-topos-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus disabled:opacity-50"
      >
        {isPending ? "…" : "×"}
      </button>
    </form>
  );
}

/** Adds one role to the account, from the roles this actor may hand out. */
function AddRoleForm({ userId, availableRoles }) {
  const router = useRouter();
  const [state, action, isPending] = useActionState(assignRole, null);

  useEffect(() => {
    if (!state) return;

    if (state.success) {
      toast.success(state.message);
      router.refresh();
    } else if (state.message) {
      toast.error(state.message);
    }
  }, [state, router]);

  return (
    <form action={action} className="flex items-center gap-1.5">
      <input type="hidden" name="userId" value={userId} />
      <label className="sr-only" htmlFor={`add-role-${userId}`}>
        Add a role
      </label>
      <select
        id={`add-role-${userId}`}
        name="roleId"
        defaultValue=""
        disabled={isPending}
        className="rounded-topos-1 border border-topos-line bg-topos-surface-sunken px-1.5 py-0.5 text-[11px] text-topos-ink transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus disabled:opacity-50"
      >
        <option value="" disabled>
          Add role
        </option>
        {availableRoles.map((role) => (
          <option key={role.id} value={role.id}>
            {role.name}
          </option>
        ))}
      </select>
      <Button type="submit" variant="ghost" size="sm" disabled={isPending}>
        {isPending ? "Adding" : "Add"}
      </Button>
    </form>
  );
}

/**
 * Role controls for one account.
 *
 * Everything about *who may assign what* is decided by the page and arrives as
 * plain props, so this component holds no policy of its own:
 *
 * - `locked` is true when the account holds SUPERADMIN and the signed-in
 *   operator is not one — the backend refuses those writes outright.
 * - `heldRoles[].removable` and `availableRoles` are already narrowed to the
 *   roles this actor is allowed to grant or revoke.
 *
 * A refusal that still reaches the API (a stale page, a direct POST) is shown
 * verbatim rather than reworded, so the operator reads the backend's reason.
 */
export function AdminUserRoleControls({
  userId,
  heldRoles,
  availableRoles,
  locked = false,
}) {
  if (locked) {
    return (
      <p className="text-[11px] text-topos-ink-muted">
        Only a superadmin can change this account.
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {heldRoles.length === 0 ? (
        <span className="text-[11px] text-topos-ink-muted">No role</span>
      ) : (
        heldRoles.map((role) => (
          <span
            key={`${role.id || role.name}`}
            className="inline-flex items-center gap-0.5 rounded-topos-pill border border-topos-line bg-topos-surface-sunken px-2 py-0.5 text-[11px] font-medium text-topos-ink"
          >
            {role.name}
            {role.removable && role.id ? (
              <RemoveRoleForm
                userId={userId}
                roleId={role.id}
                label={role.name}
              />
            ) : null}
          </span>
        ))
      )}

      {availableRoles.length > 0 ? (
        <AddRoleForm userId={userId} availableRoles={availableRoles} />
      ) : null}
    </div>
  );
}
