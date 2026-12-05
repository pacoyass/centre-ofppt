"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import { enrollStudent } from "@/actions/enrollments";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Enrolls an **existing** student profile into this class.
 *
 * This is the BR-2.7/BR-2.8 path: the profile already exists and belongs to
 * another class; nothing is created. Creating a brand-new student — which makes
 * the `User`, the profile and the first enrollment atomically (BR-2.14) — is
 * `StudentForm` in the same card.
 *
 * The identifier is pasted rather than picked from a search list because the
 * backend exposes no cross-class student search: a teacher is only ever
 * authorised to read the students of their own classes. A picker over a list
 * that does not exist would be a lie rendered as a dropdown.
 */
export function EnrollStudentForm({ classId, disabled = false }) {
  const router = useRouter();

  const [state, formAction, isPending] = useActionState(enrollStudent, null);

  useEffect(() => {
    if (!state) return;

    if (state.success) {
      toast.success(state.message);
      router.refresh();
      return;
    }

    toast.error(state.message);
  }, [state, router]);

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="classId" value={classId} />

      <div className="space-y-1.5">
        <Label htmlFor="enroll-student-id">Existing student identifier</Label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="enroll-student-id"
            name="studentProfileId"
            required
            autoComplete="off"
            disabled={disabled}
            placeholder="Student identifier"
            className="max-w-xs"
            aria-describedby="enroll-student-hint"
          />
          <Button type="submit" size="sm" disabled={isPending || disabled}>
            {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {isPending ? "Enrolling..." : "Enroll"}
          </Button>
        </div>
        <p id="enroll-student-hint" className="text-xs text-muted-foreground">
          {disabled
            ? "This class is archived, so enrollment is closed. Restore the class to enroll again."
            : "Use this when the student already exists in another of your classes. To add someone new, use the form above."}
        </p>
      </div>

      {state?.success === false ? (
        <p role="alert" className="text-xs text-topos-danger">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
