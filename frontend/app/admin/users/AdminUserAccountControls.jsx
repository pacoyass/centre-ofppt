"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";

import { revokeAccess, updateMember } from "@/actions/admin-users";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

function useFeedback(state) {
  const router = useRouter();

  useEffect(() => {
    if (!state) return;

    if (state.success) {
      toast.success(state.message);
      router.refresh();
    } else if (state.message) {
      toast.error(state.message);
    }
  }, [state, router]);
}

/** Renames an account. Email is not editable here — see `updateAdminMemberDAL`. */
function RenameForm({ userId, name, disabled }) {
  const [state, action, isPending] = useActionState(updateMember, null);
  useFeedback(state);

  return (
    <form action={action} className="flex items-center gap-1.5">
      <input type="hidden" name="userId" value={userId} />
      <label className="sr-only" htmlFor={`name-${userId}`}>
        Display name
      </label>
      <Input
        id={`name-${userId}`}
        name="name"
        defaultValue={name ?? ""}
        maxLength={100}
        disabled={disabled || isPending}
        className="h-7 w-40 text-xs"
        placeholder="Display name"
      />
      <Button
        type="submit"
        variant="ghost"
        size="sm"
        disabled={disabled || isPending}
      >
        {isPending ? "Saving" : "Save"}
      </Button>
    </form>
  );
}

/** Flips `isActive`. A suspended account cannot sign in. */
function SuspendForm({ userId, isActive, disabled }) {
  const [state, action, isPending] = useActionState(updateMember, null);
  useFeedback(state);

  const nextActive = !isActive;

  return (
    <form action={action}>
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="isActive" value={String(nextActive)} />
      <Button
        type="submit"
        variant="outline"
        size="sm"
        disabled={disabled || isPending}
      >
        {isPending ? "Saving" : isActive ? "Suspend" : "Activate"}
      </Button>
    </form>
  );
}

/**
 * Revokes admin access, behind an explicit second click.
 *
 * The backend resets the account to the USER role rather than deleting it, and
 * that is the opposite of what "Remove" usually means — so the first click only
 * reveals the confirmation, and the confirmation says what will actually
 * happen. `window.confirm` is avoided because a blocking dialog cannot be
 * styled, read by every screen reader, or tested.
 */
function RevokeAccessForm({ userId, displayName }) {
  const [state, action, isPending] = useActionState(revokeAccess, null);
  const [confirming, setConfirming] = useState(false);

  useFeedback(state);

  useEffect(() => {
    if (state?.success) setConfirming(false);
  }, [state]);

  if (!confirming) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => setConfirming(true)}
      >
        Revoke admin access
      </Button>
    );
  }

  return (
    <form action={action} className="flex flex-wrap items-center gap-1.5">
      <input type="hidden" name="userId" value={userId} />
      <span className="text-[11px] text-muted-foreground">
        This reverts {displayName} to the USER role. The account and its history
        are kept.
      </span>
      <Button
        type="submit"
        variant="destructive"
        size="sm"
        disabled={isPending}
      >
        {isPending ? "Revoking" : "Yes, revoke"}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={isPending}
        onClick={() => setConfirming(false)}
      >
        Cancel
      </Button>
    </form>
  );
}

/**
 * Account-level controls for one row.
 *
 * The operator's own row hides Suspend and Revoke: an admin who suspends or
 * demotes themselves loses the very screen they are standing on, and with a
 * single administrator that is unrecoverable without touching the database.
 */
export function AdminUserAccountControls({
  userId,
  name,
  isActive,
  isSelf = false,
  canManage = true,
  holdsAdminRole = false,
}) {
  const displayName = name ?? "this account";
  const disableDestructive = !canManage || isSelf;

  return (
    <div className="flex flex-col items-end gap-1.5">
      <RenameForm userId={userId} name={name} disabled={!canManage} />
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <SuspendForm
          userId={userId}
          isActive={isActive}
          disabled={disableDestructive}
        />
        {holdsAdminRole ? (
          disableDestructive ? (
            <span className="text-[11px] text-muted-foreground">
              {isSelf ? "This is your own account" : "Superadmin-only"}
            </span>
          ) : (
            <RevokeAccessForm userId={userId} displayName={displayName} />
          )
        ) : null}
      </div>
    </div>
  );
}
