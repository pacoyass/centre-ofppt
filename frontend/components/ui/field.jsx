"use client";

import { Children, cloneElement, isValidElement, useId } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/**
 * Field — label + control + hint/error wiring in one place.
 *
 * Props
 *   label      node     rendered through the shared Label primitive
 *   hint       node     optional help text, linked via aria-describedby
 *   error      node     optional error text, sets aria-invalid
 *   required   boolean  adds the required marker and the `required` attribute
 *   id         string   optional; a stable id is derived when omitted
 *   className  string
 *
 * When given exactly one element child, Field injects `id`,
 * `aria-describedby`, `aria-invalid` and `required` so assistive technology
 * sees the complete relationship. An `id` set explicitly on the child always
 * wins and is what the label points at. Multiple or non-element children are
 * rendered untouched, in which case the caller owns the aria wiring.
 *
 * Must be a Client Component: it uses `useId` and `cloneElement`.
 */
function Field({
  label,
  hint,
  error,
  required = false,
  id,
  className,
  children,
}) {
  // useId output differs between React versions and may contain characters that
  // are awkward in selectors; normalise it to a plain, stable token.
  const generatedId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const fallbackId = `field-${generatedId}`;

  const child =
    Children.count(children) === 1 && isValidElement(children)
      ? children
      : null;
  const controlId = id ?? child?.props?.id ?? fallbackId;
  const hintId = `${controlId}-hint`;
  const errorId = `${controlId}-error`;

  // The hint is suppressed while an error is showing, so its id must not be
  // advertised in aria-describedby unless the element is actually rendered.
  const showHint = Boolean(hint) && !error;

  const describedBy =
    [error ? errorId : null, showHint ? hintId : null]
      .filter(Boolean)
      .join(" ") || undefined;

  const control = child
    ? cloneElement(child, {
        id: controlId,
        "aria-describedby": child.props["aria-describedby"] ?? describedBy,
        "aria-invalid": error ? true : child.props["aria-invalid"],
        required: required || child.props.required || undefined,
      })
    : children;

  return (
    <div data-slot="field" className={cn("flex flex-col gap-1.5", className)}>
      {label && (
        <Label
          htmlFor={controlId}
          className="text-xs font-medium text-topos-ink"
        >
          {label}
          {required && (
            <span aria-hidden="true" className="text-topos-danger">
              *
            </span>
          )}
        </Label>
      )}

      {control}

      {showHint && (
        <p id={hintId} className="text-xs text-topos-ink-muted">
          {hint}
        </p>
      )}

      {error && (
        <p id={errorId} className="text-xs text-topos-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export { Field };
