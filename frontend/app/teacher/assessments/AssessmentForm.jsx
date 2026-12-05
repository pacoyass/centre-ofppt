"use client";

import { useActionState } from "react";

import { createAssessment } from "@/actions/assessments";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * The create form for an assessment.
 *
 * A draft is created with its first version in one request, so the fields here
 * are the version's own: a title, an optional description and instructions, the
 * delivery window and the attempt ceiling. Questions are added afterwards, on
 * the assessment itself.
 *
 * Classes are selectable at creation but not required: a teacher may want to
 * prepare a draft before choosing its audience. Publishing is what requires one,
 * and the backend enforces it.
 */
export function AssessmentForm({ classes = [] }) {
  const [state, formAction, isPending] = useActionState(createAssessment, null);

  return (
    <form action={formAction} className="space-y-5">
      {state?.success === false ? (
        <p
          role="alert"
          className="rounded-topos-2 border border-topos-danger/40 bg-topos-danger-soft px-3 py-2 text-sm text-topos-danger"
        >
          {state.message}
        </p>
      ) : null}

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Type</legend>
        <div className="flex flex-wrap gap-4">
          {[
            { value: "EXERCISE", label: "Exercise" },
            { value: "EXAM", label: "Exam" },
          ].map((option) => (
            <label
              key={option.value}
              className="flex items-center gap-2 text-sm"
            >
              <input
                type="radio"
                name="type"
                value={option.value}
                defaultChecked={option.value === "EXERCISE"}
                required
              />
              {option.label}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="space-y-1.5">
        <Label htmlFor="assessment-title">Title</Label>
        <Input
          id="assessment-title"
          name="title"
          required
          maxLength={200}
          placeholder="Réseaux — contrôle 1"
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="assessment-description">Description</Label>
        <textarea
          id="assessment-description"
          name="description"
          rows={3}
          maxLength={5000}
          className="w-full rounded-topos-2 border border-input bg-transparent px-2.5 py-2 text-sm"
          placeholder="What this assessment covers."
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="assessment-instructions">Instructions</Label>
        <textarea
          id="assessment-instructions"
          name="instructions"
          rows={3}
          maxLength={5000}
          className="w-full rounded-topos-2 border border-input bg-transparent px-2.5 py-2 text-sm"
          placeholder="What students should do before they start."
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="assessment-duration">Duration (minutes)</Label>
          <Input
            id="assessment-duration"
            name="durationMinutes"
            type="number"
            min={1}
            max={600}
            placeholder="No limit"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="assessment-attempts">Attempts allowed</Label>
          <Input
            id="assessment-attempts"
            name="maxAttempts"
            type="number"
            min={1}
            max={10}
            defaultValue={1}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="assessment-open">Opens</Label>
          <Input id="assessment-open" name="openAt" type="datetime-local" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="assessment-close">Closes</Label>
          <Input id="assessment-close" name="closeAt" type="datetime-local" />
        </div>
      </div>

      {/* A `fieldset` rather than the `Field` primitive: this is a group of
          controls, and `Field` injects `id`/`required` onto its single child —
          attributes that mean nothing on a list. */}
      <fieldset
        className="space-y-2"
        aria-describedby="assessment-classes-hint"
      >
        <legend className="text-sm font-medium">Classes</legend>
        <p
          id="assessment-classes-hint"
          className="text-xs text-muted-foreground"
        >
          Optional now — required before the assessment can be published.
        </p>
        {classes.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            You have no active classes yet.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {classes.map((record) => (
              <li key={record.id}>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="classGroupIds"
                    value={record.id}
                  />
                  <span className="font-medium">{record.name}</span>
                  {record.code ? (
                    <span className="font-mono text-xs text-muted-foreground">
                      {record.code}
                    </span>
                  ) : null}
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <Button type="submit" disabled={isPending}>
        {isPending ? "Creating..." : "Create draft"}
      </Button>
    </form>
  );
}
