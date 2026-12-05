"use client";

import { Check, Copy, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { createStudent, updateStudent } from "@/actions/students";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const MAX_FIRST_NAME = 100;
const MAX_LAST_NAME = 100;
const MAX_EMAIL = 254;
const MAX_NOTES = 2000;

/**
 * One credential value with its own copy button.
 *
 * The value sits in a `readOnly` input rather than a paragraph so it is
 * selectable and keyboard-reachable when the clipboard API is unavailable, which
 * is the only fallback an honest copy failure can offer.
 */
function CredentialField({ id, label, value, copied, onCopy }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          value={value}
          readOnly
          onFocus={(event) => event.currentTarget.select()}
          className="font-mono text-sm"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onCopy}
          aria-label={`Copy ${label}`}
        >
          {copied ? (
            <Check className="h-4 w-4" />
          ) : (
            <Copy className="h-4 w-4" />
          )}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Create / edit form for a student profile.
 *
 * The mutation runs through `useActionState` with a `(prevState, formData)`
 * Server Action (AGENTS.md Data Flow rule 1). Field limits are declared as HTML
 * constraints so the browser blocks an invalid submission before it leaves the
 * page — a usability win only; the action and the backend stay authoritative and
 * any rejection they produce is surfaced verbatim below the form.
 *
 * `studentNumber` is deliberately absent in both modes: it is server-generated
 * and the backend rejects a client-supplied value rather than ignoring it
 * (BR-2.12 **[C]**). In edit mode `email` is read-only for the same reason —
 * the PATCH contract does not accept it.
 *
 * ## The one-time credential handoff
 *
 * A student created without an address cannot receive their temporary password
 * by email, so the creation response is the only moment it ever exists in
 * readable form. `BR-3.25 [C]` and `BR-3.25a [C]` make that deliberate: the
 * credential is shown **exactly once** and is unrecoverable afterwards
 * (`credential_handoff_contract.md` § 6.2). This form is the one place that shows
 * it, and the dialog below is the whole of that mechanism — no list column, no
 * retrieval action, no endpoint.
 *
 * The value lives in this component's `useState` and nowhere else: not in
 * storage, not in the URL, not in a cache, not in a log. Closing the dialog
 * clears it, so it cannot be brought back by reopening, re-rendering or
 * revisiting the page. Because it arrives only in the creation response, a
 * student created with a working address yields `null` and never opens the
 * dialog at all — their credential went by email and is not duplicated here.
 */
export function StudentForm({
  mode = "create",
  classId,
  studentRecord = null,
}) {
  const router = useRouter();
  const isEdit = mode === "edit";

  const [state, formAction, isPending] = useActionState(
    isEdit ? updateStudent : createStudent,
    null,
  );

  // The one-time credential. `null` means "nothing to hand over", which covers
  // both a normal edit and a creation whose credential went by email.
  const [credential, setCredential] = useState(null);
  const [copied, setCopied] = useState(null);

  /**
   * The action result whose side effects have already been applied.
   *
   * `useActionState` keeps returning the same result object until the next
   * submission, so this effect can re-run for reasons that have nothing to do
   * with a new result — `router` is in the dependency list, and a parent
   * re-render is enough. Without this guard a re-run would lift the credential
   * back into state **after** the teacher dismissed the dialog, which is exactly
   * the "retrievable again" behaviour the one-time policy forbids. Identity is
   * the right key: a new submission produces a new object.
   */
  const consumedStateRef = useRef(null);

  useEffect(() => {
    if (!state) return;
    if (consumedStateRef.current === state) return;

    consumedStateRef.current = state;

    if (state.success) {
      toast.success(state.message);
      // Only a creation can carry it, and only when the backend could not email
      // it. Guarding on the value rather than on `mode` means an edit can never
      // open the dialog even if a future payload grew the field.
      if (state.credential?.temporaryPassword) {
        setCredential(state.credential);
      }
      router.refresh();
      return;
    }

    toast.error(state.message);
  }, [state, router]);

  /**
   * Radix calls this on every open/close transition. Only the close matters:
   * it is the single place the credential leaves memory, so the X button, the
   * overlay, Escape and the footer button all take the same path.
   */
  function handleDialogOpenChange(open) {
    if (open) return;

    setCredential(null);
    setCopied(null);
  }

  async function copyValue(field, value) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(field);
    } catch {
      // The clipboard refused — insecure context, denied permission, or no API
      // at all. Report the failure and do not claim success.
      setCopied(null);
      toast.error("Could not copy to the clipboard.");
    }
  }

  const failed = state?.success === false;

  return (
    <>
      <form action={formAction} className="space-y-4">
        <input type="hidden" name="classId" value={classId ?? ""} />
        {isEdit ? (
          <input
            type="hidden"
            name="studentId"
            value={studentRecord?.id ?? ""}
          />
        ) : null}

        {failed ? (
          <p
            role="alert"
            className="border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-topos-danger"
          >
            {state.message}
          </p>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="student-first-name">
              First name <span className="text-topos-danger">*</span>
            </Label>
            <Input
              id="student-first-name"
              name="firstName"
              required
              maxLength={MAX_FIRST_NAME}
              autoComplete="off"
              defaultValue={studentRecord?.firstName ?? ""}
              placeholder="Yassine"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="student-last-name">
              Last name <span className="text-topos-danger">*</span>
            </Label>
            <Input
              id="student-last-name"
              name="lastName"
              required
              maxLength={MAX_LAST_NAME}
              autoComplete="off"
              defaultValue={studentRecord?.lastName ?? ""}
              placeholder="El Amrani"
            />
          </div>
        </div>

        {isEdit ? (
          <div className="space-y-1.5">
            <Label htmlFor="student-email">Email</Label>
            <Input
              id="student-email"
              value={studentRecord?.email ?? "No email on file"}
              readOnly
              disabled
              aria-describedby="student-email-hint"
            />
            <p
              id="student-email-hint"
              className="text-xs text-muted-foreground"
            >
              The address cannot be changed from this form. A student without
              one keeps a placeholder address that cannot receive mail.
            </p>
          </div>
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor="student-email">Email</Label>
            <Input
              id="student-email"
              name="email"
              type="email"
              maxLength={MAX_EMAIL}
              autoComplete="off"
              placeholder="Optional"
              aria-describedby="student-email-hint"
            />
            <p
              id="student-email-hint"
              className="text-xs text-muted-foreground"
            >
              Optional. When it is left empty the student is created without a
              usable address, which means no email can ever be delivered to
              them.
            </p>
          </div>
        )}

        {isEdit ? (
          <div className="space-y-1.5">
            <Label htmlFor="student-notes">Notes</Label>
            <textarea
              id="student-notes"
              name="notes"
              rows={4}
              maxLength={MAX_NOTES}
              defaultValue={studentRecord?.notes ?? ""}
              placeholder="Optional notes about this student."
              className="h-auto w-full min-w-0 resize-none border border-input bg-transparent px-2.5 py-2 text-xs outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed"
            />
            <p className="text-xs text-muted-foreground">
              Up to {MAX_NOTES} characters. Clearing this field clears the
              notes.
            </p>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button type="submit" disabled={isPending}>
            {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {isPending
              ? "Saving..."
              : isEdit
                ? "Save changes"
                : "Create and enroll"}
          </Button>

          {isEdit ? (
            <Button asChild variant="ghost">
              <Link
                href={
                  classId ? `/teacher/classes/${classId}` : "/teacher/classes"
                }
              >
                Cancel
              </Link>
            </Button>
          ) : null}
        </div>
      </form>

      {/*
        Born from the creation response and from nothing else. `open` is derived
        from the credential rather than kept as a second flag, so there is no
        state in which the dialog is open with nothing to show.
      */}
      <Dialog open={Boolean(credential)} onOpenChange={handleDialogOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Temporary credentials</DialogTitle>
            <DialogDescription>
              This is the only time these values are shown. They are not stored
              in readable form and cannot be retrieved again — copy them now.
            </DialogDescription>
          </DialogHeader>

          {credential ? (
            <div className="space-y-4">
              <CredentialField
                id="handoff-student-number"
                label="Student Number"
                value={credential.studentNumber}
                copied={copied === "studentNumber"}
                onCopy={() =>
                  copyValue("studentNumber", credential.studentNumber)
                }
              />
              <CredentialField
                id="handoff-temporary-password"
                label="Temporary Password"
                value={credential.temporaryPassword}
                copied={copied === "temporaryPassword"}
                onCopy={() =>
                  copyValue("temporaryPassword", credential.temporaryPassword)
                }
              />

              <p className="border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
                <strong className="text-foreground">
                  Hand these over securely.
                </strong>{" "}
                Give both values to the student in person or through a channel
                you trust. The temporary password only works for their first
                sign-in and is replaced by the password they choose immediately
                afterwards. Closing this dialog erases them from this page for
                good.
              </p>
              <p className="text-xs text-muted-foreground">
                The student signs in at{" "}
                <span className="font-mono">/auth/student</span> (or{" "}
                <span className="font-mono">/auth/login</span> → Student Space)
                with their <strong>Student Number</strong> — not their email
                address.
              </p>
            </div>
          ) : null}

          <DialogFooter>
            <Button type="button" onClick={() => handleDialogOpenChange(false)}>
              I have handed them over
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
