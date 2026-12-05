"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import { createClass, updateClass } from "@/actions/classes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const MAX_NAME = 120;
const MAX_CODE = 32;
const MAX_DESCRIPTION = 2000;

/**
 * Create / edit form for a class.
 *
 * The mutation runs through `useActionState` with a `(prevState, formData)`
 * Server Action (AGENTS.md Data Flow rule 1). Field limits are also declared as
 * HTML constraints so the browser blocks an invalid submission before it leaves
 * the page — a usability win only; the action and the backend stay authoritative
 * and any rejection they produce is surfaced verbatim below the form.
 */
export function ClassForm({ mode = "create", classRecord = null }) {
  const router = useRouter();
  const isEdit = mode === "edit";

  const [state, formAction, isPending] = useActionState(
    isEdit ? updateClass : createClass,
    null,
  );

  useEffect(() => {
    if (!state) return;

    if (state.success) {
      toast.success(state.message);
      router.push(
        state.classId
          ? `/teacher/classes/${state.classId}`
          : "/teacher/classes",
      );
      router.refresh();
      return;
    }

    toast.error(state.message);
  }, [state, router]);

  const failed = state?.success === false;

  return (
    <form action={formAction} className="space-y-5">
      {isEdit ? (
        <input type="hidden" name="classId" value={classRecord?.id ?? ""} />
      ) : null}

      {failed ? (
        <p
          role="alert"
          className="rounded-topos-2 border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-topos-danger"
        >
          {state.message}
        </p>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="name">
          Class name <span className="text-topos-danger">*</span>
        </Label>
        <Input
          id="name"
          name="name"
          required
          maxLength={MAX_NAME}
          autoComplete="off"
          defaultValue={classRecord?.name ?? ""}
          placeholder="SIO 1ère année A"
          aria-describedby="class-name-hint"
        />
        <p id="class-name-hint" className="text-xs text-muted-foreground">
          Required, up to {MAX_NAME} characters. Names are unique per teacher,
          ignoring case.
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="code">Code</Label>
        <Input
          id="code"
          name="code"
          maxLength={MAX_CODE}
          pattern="[A-Za-z0-9._\-]+"
          autoComplete="off"
          defaultValue={classRecord?.code ?? ""}
          placeholder="SIO-1A"
          aria-describedby="class-code-hint"
        />
        <p id="class-code-hint" className="text-xs text-muted-foreground">
          Optional, up to {MAX_CODE} characters: letters, digits, dot,
          underscore and hyphen. Unique per teacher.
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="description">Description</Label>
        <textarea
          id="description"
          name="description"
          rows={4}
          maxLength={MAX_DESCRIPTION}
          defaultValue={classRecord?.description ?? ""}
          placeholder="Optional notes about this group."
          className="h-auto w-full min-w-0 resize-none rounded-topos-2 border border-input bg-transparent px-2.5 py-2 text-xs transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed"
        />
      </div>

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <Button type="submit" disabled={isPending}>
          {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {isPending ? "Saving..." : isEdit ? "Save changes" : "Create class"}
        </Button>

        <Button asChild variant="ghost">
          <Link
            href={
              isEdit && classRecord?.id
                ? `/teacher/classes/${classRecord.id}`
                : "/teacher/classes"
            }
          >
            Cancel
          </Link>
        </Button>
      </div>
    </form>
  );
}
