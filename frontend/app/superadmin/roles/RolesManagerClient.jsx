"use client";

import { KeySquare, Loader2, Lock, Plus, Save, Trash2 } from "lucide-react";
import { useActionState, useMemo, useState } from "react";
import {
  createRoleAction,
  deleteRoleAction,
  updateRoleAction,
} from "@/actions/superadmin";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/page-header";
import { StatusPill } from "@/components/ui/status-pill";
import {
  diffPermissions,
  groupPermissionsByName,
} from "@/lib/auth/permission-domains";
import { cn } from "@/lib/utils";

/**
 * Roles & Permissions.
 *
 * The authorization model itself lives on the backend: this screen only reads
 * the catalogue and submits the exact permission-id set through the existing
 * actions. It deliberately does NOT decide which permissions are "academic" —
 * the backend's `domain: 'academic'` metadata is not part of the API contract,
 * and the ADMIN/SUPERADMIN academic bypass is enforced there.
 */

const DESCRIPTION_CLASSES =
  "min-h-16 w-full resize-none rounded-topos-2 border border-input bg-transparent px-2.5 py-1.5 text-xs transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50";

function RoleItem({ role, isSelected, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={isSelected ? "true" : undefined}
      className={cn(
        "w-full rounded-topos-2 border px-3 py-2.5 text-left transition-colors",
        isSelected
          ? "border-topos-brand/30 bg-topos-brand-soft text-topos-ink"
          : "border-topos-line bg-transparent text-topos-ink-muted hover:border-topos-line-strong hover:bg-topos-surface-raised hover:text-topos-ink",
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="truncate text-[13px] font-medium">{role.name}</span>
        {role.isSystem && (
          <Lock
            aria-hidden="true"
            className="size-3 shrink-0 text-topos-ink-subtle"
          />
        )}
      </span>
      {role.description && (
        <span className="mt-0.5 block truncate text-xs text-topos-ink-subtle">
          {role.description}
        </span>
      )}
      <span className="mt-1.5 block text-[11px] text-topos-ink-subtle">
        {role.permissions?.length ?? 0} permission
        {role.permissions?.length !== 1 ? "s" : ""}
      </span>
    </button>
  );
}

function PermissionGroups({
  allPermissions,
  selectedPerms,
  isSystem,
  onToggle,
}) {
  const groups = useMemo(
    () => groupPermissionsByName(allPermissions),
    [allPermissions],
  );

  if (groups.length === 0) {
    return (
      <p className="py-4 text-center text-xs text-topos-ink-subtle">
        No permissions defined.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {groups.map((group) => (
        <fieldset key={group.resource} className="flex flex-col gap-2">
          <legend className="mb-2 text-[11px] font-medium tracking-[0.12em] text-topos-ink-subtle uppercase">
            {group.label}
          </legend>
          {group.permissions.map((perm) => {
            const checked = selectedPerms.includes(perm.id);
            // Explicit for/id pairing: the accessible name comes from the text
            // node below, and the association also survives a control that
            // renders as a button rather than an <input>.
            const controlId = `permission-${perm.id}`;
            return (
              <label
                key={perm.id}
                htmlFor={controlId}
                className={cn(
                  "flex items-start gap-3 rounded-topos-2 border p-2.5 transition-colors select-none",
                  checked
                    ? "border-topos-brand/30 bg-topos-brand-soft"
                    : "border-topos-line bg-topos-surface hover:border-topos-line-strong",
                  isSystem && "pointer-events-none opacity-50",
                )}
              >
                <Checkbox
                  id={controlId}
                  className="mt-0.5"
                  checked={checked}
                  onCheckedChange={() => onToggle(perm.id)}
                  disabled={isSystem}
                />
                <span className="min-w-0">
                  <span className="block truncate font-topos-mono text-[13px] font-medium text-topos-ink">
                    {perm.name}
                  </span>
                  {perm.description && (
                    <span className="mt-0.5 block text-[11px] leading-tight text-topos-ink-subtle">
                      {perm.description}
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </fieldset>
      ))}
    </div>
  );
}

function RoleForm({ actionFn, role = null, allPermissions, onCancel }) {
  const [state, action, isPending] = useActionState(actionFn, null);
  const [selectedPerms, setSelectedPerms] = useState(() =>
    (role?.permissions ?? []).map((p) => p.id),
  );

  const togglePerm = (id) =>
    setSelectedPerms((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
    );

  const isSystem = !!role?.isSystem;

  // The editor submits the whole permission set, so state the exact delta
  // before it is sent: a reviewer must be able to see what is being granted or
  // revoked without diffing two lists by hand.
  const byId = useMemo(
    () => new Map(allPermissions.map((p) => [p.id, p.name])),
    [allPermissions],
  );
  const delta = useMemo(
    () =>
      diffPermissions(
        (role?.permissions ?? []).map((p) => p.id),
        selectedPerms,
      ),
    [role, selectedPerms],
  );

  const nameOf = (id) => byId.get(id) ?? id;
  const hasChanges = delta.granted.length > 0 || delta.revoked.length > 0;

  return (
    <form action={action} className="flex min-h-0 flex-col gap-5">
      <input type="hidden" name="roleId" value={role?.id ?? ""} />
      <input
        type="hidden"
        name="permissionIds"
        value={JSON.stringify(selectedPerms)}
      />

      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-topos-ink">
            {role ? (isSystem ? role.name : "Edit role") : "Create role"}
          </h2>
          {isSystem && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-topos-ink-muted">
              <Lock aria-hidden="true" className="size-3" />
              System role — read only
            </p>
          )}
        </div>
        {role && !isSystem && (
          <DeleteRoleButton roleId={role.id} roleName={role.name} />
        )}
      </div>

      <div className="grid gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="roleName">Role name</Label>
          <Input
            type="text"
            id="roleName"
            name="name"
            defaultValue={role?.name ?? ""}
            required
            disabled={isSystem}
            placeholder="e.g. Editor"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="roleDescription">Description</Label>
          <textarea
            id="roleDescription"
            name="description"
            defaultValue={role?.description ?? ""}
            disabled={isSystem}
            rows={2}
            placeholder="What this role can do"
            className={DESCRIPTION_CLASSES}
          />
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <p className="text-xs font-medium text-topos-ink-subtle">
          Permission catalogue
        </p>
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <PermissionGroups
            allPermissions={allPermissions}
            selectedPerms={selectedPerms}
            isSystem={isSystem}
            onToggle={togglePerm}
          />
        </div>
      </div>

      {!isSystem && hasChanges && (
        <div className="flex flex-col gap-1.5 rounded-topos-2 border border-topos-line bg-topos-surface-sunken p-3">
          <p className="text-xs font-medium text-topos-ink-muted">
            Unsaved authorization change
          </p>
          {delta.granted.length > 0 && (
            <p className="font-topos-mono text-[11px] text-topos-success">
              + {delta.granted.map(nameOf).join(", ")}
            </p>
          )}
          {delta.revoked.length > 0 && (
            <p className="font-topos-mono text-[11px] text-topos-danger">
              &minus; {delta.revoked.map(nameOf).join(", ")}
            </p>
          )}
        </div>
      )}

      {state?.message && (
        <p
          className={cn(
            "text-xs font-medium",
            state.success ? "text-topos-success" : "text-topos-danger",
          )}
        >
          {state.message}
        </p>
      )}

      {!isSystem && (
        <div className="flex items-center gap-2 border-t border-topos-line pt-4">
          <Button type="submit" disabled={isPending}>
            {isPending ? (
              <Loader2 aria-hidden="true" className="animate-spin" />
            ) : (
              <Save data-icon="inline-start" />
            )}
            {role ? "Save changes" : "Create role"}
          </Button>
          {onCancel && (
            <Button type="button" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </div>
      )}
    </form>
  );
}

function DeleteRoleButton({ roleId, roleName }) {
  const [, action, isPending] = useActionState(deleteRoleAction, null);
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Delete role ${roleName}`}
        >
          <Trash2 />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this role</DialogTitle>
          <DialogDescription>
            This permanently deletes the role and revokes it from every account
            that holds it. This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => setOpen(false)}
          >
            Cancel
          </Button>
          <form action={action}>
            <input type="hidden" name="roleId" value={roleId} />
            <Button type="submit" variant="destructive" disabled={isPending}>
              {isPending && (
                <Loader2 aria-hidden="true" className="animate-spin" />
              )}
              Delete role
            </Button>
          </form>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function RolesManagerClient({
  initialRoles,
  allPermissions,
  rolesUnavailable = false,
}) {
  const [selectedRole, setSelectedRole] = useState(null);
  const [isCreating, setIsCreating] = useState(false);

  const handleSelect = (role) => {
    setSelectedRole(role);
    setIsCreating(false);
  };

  const handleCreate = () => {
    setSelectedRole(null);
    setIsCreating(true);
  };

  const total = initialRoles.length;

  return (
    <div className="flex max-w-topos-wide flex-col gap-5">
      <PageHeader
        eyebrow="Identity & Access"
        title="Roles & Permissions"
        description="Control access to platform and educational capabilities."
        actions={
          <Button type="button" onClick={handleCreate}>
            <Plus data-icon="inline-start" />
            New role
          </Button>
        }
      />

      <div className="grid min-h-0 grid-cols-1 items-stretch gap-4 lg:grid-cols-[260px_1fr]">
        <div className="flex flex-col gap-2 rounded-topos-3 border border-topos-line bg-topos-surface p-4">
          <p className="text-[11px] font-medium tracking-[0.12em] text-topos-ink-subtle uppercase">
            {rolesUnavailable
              ? "Roles unavailable"
              : `${total} role${total !== 1 ? "s" : ""}`}
          </p>
          {rolesUnavailable ? (
            // A failed read is not an empty platform: "No roles yet" would be a
            // statement about the platform made from a request that never
            // answered.
            <p className="px-1 py-6 text-center text-xs text-topos-ink-subtle">
              The role list could not be retrieved.
            </p>
          ) : total === 0 ? (
            <p className="px-1 py-6 text-center text-xs text-topos-ink-subtle">
              No roles yet.
            </p>
          ) : (
            initialRoles.map((role) => (
              <RoleItem
                key={role.id}
                role={role}
                isSelected={selectedRole?.id === role.id}
                onClick={() => handleSelect(role)}
              />
            ))
          )}
        </div>

        <div className="flex min-h-0 flex-col rounded-topos-3 border border-topos-line bg-topos-surface p-4">
          {isCreating ? (
            <RoleForm
              key="create"
              actionFn={createRoleAction}
              allPermissions={allPermissions}
              onCancel={() => setIsCreating(false)}
            />
          ) : selectedRole ? (
            <RoleForm
              key={selectedRole.id}
              actionFn={updateRoleAction}
              role={selectedRole}
              allPermissions={allPermissions}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center">
              <EmptyState
                icon={KeySquare}
                title="No role selected"
                description="Select a role from the list to review its permissions, or create a new one."
              />
            </div>
          )}
        </div>
      </div>

      {selectedRole?.isSystem && (
        <StatusPill tone="neutral" size="sm" dot>
          System roles are defined by the platform and cannot be edited
        </StatusPill>
      )}
    </div>
  );
}
