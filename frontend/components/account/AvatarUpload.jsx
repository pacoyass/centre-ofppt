"use client";

import { Camera, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { uploadAvatar } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { monogramInitial } from "@/lib/monogram";

/**
 * Avatar picker for the profile page — `/account`, `/admin/profile` and
 * `/superadmin/profile` all render it.
 *
 * ## The control was unreachable by keyboard (fixed in slice 9)
 *
 * It used to be a `<label>` wrapping the file input, with the input carrying
 * `className="hidden"` — `display: none`, which removes it from the tab order
 * entirely. The only affordance was a hover-only camera glyph. It is now a real
 * `<button>` with an accessible name, and the file input is `sr-only` with
 * `tabIndex={-1}` so it stays functional without duplicating the tab stop. The focus
 * ring is painted on the button, the focused element, because Chrome suppresses an
 * author outline on an ancestor that merely *contains* focus under `forced-colors`.
 *
 * The hover scrim stays a **literal black** on purpose: it is drawn over a
 * user-supplied photo and has to darken it in both themes so the white camera glyph
 * remains legible.
 *
 * ## The mutation ran beside the form, not through it (fixed here)
 *
 * The hook was destructured as `[state, _action, isPending]` and `_action` was then
 * never used: the `<form>` had `onSubmit={handleSubmit}` and the handler called
 * `uploadAvatar` **directly**. `useActionState` only enters a transition when its own
 * `formAction` is dispatched, so both halves of the triple were unreachable —
 * `isPending` was permanently `false` (no "Saving…", no disabled submit during an
 * in-flight upload) and `state` was permanently `null` (the inline error could never
 * render). The body was also assembled by hand and stashed on the DOM node as
 * `fileRef.current._formData`.
 *
 * Now the file input is a named control of a real `<form action={formAction}>`, so
 * the browser builds the multipart body the backend has always expected
 * (`upload.single("avatar")`) and React owns the pending and result states.
 *
 * ## Feedback
 *
 * Success and failure render as durable, announced regions — `role="status"` and
 * `role="alert"` — instead of transient toasts, which are invisible to a screen
 * reader that was not listening at that moment. The previous inline error line existed
 * but could never appear; it is now the primary failure channel.
 *
 * The avatar itself is not taken from the action's return value: the server holds the
 * profile, so `router.refresh()` re-reads it. That keeps one source of truth for the
 * image rather than two that can disagree.
 */
export function AvatarUpload({ currentAvatarUrl, userName }) {
  const router = useRouter();
  const [preview, setPreview] = useState(null);
  const [version, setVersion] = useState(0);
  const [localError, setLocalError] = useState("");
  const fileRef = useRef(null);
  const inputId = useId();
  const [state, formAction, isPending] = useActionState(uploadAvatar, null);

  // A settled success means the server's copy of the profile changed, so the
  // preview is dropped and the server-rendered image is re-read.
  useEffect(() => {
    if (!state?.success) return;
    setPreview(null);
    setVersion((value) => value + 1);
    router.refresh();
  }, [state, router]);

  const handleFileSelect = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    // The only check made here is the one the browser can answer. Size, content
    // type and filename safety belong to the backend route, which enforces them for
    // every caller; duplicating them here would only add a second, weaker rule.
    if (!file.type.startsWith("image/")) {
      setLocalError(
        "Please select an image file. PNG, JPEG, GIF or WebP all work.",
      );
      setPreview(null);
      return;
    }

    setLocalError("");
    setPreview(URL.createObjectURL(file));
  };

  const message = localError || (state && !state.success ? state.message : "");

  return (
    <div className="flex flex-col items-center gap-3">
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        aria-label={preview ? "Choose a different avatar" : "Change avatar"}
        className="group relative flex size-20 items-center justify-center overflow-hidden border border-topos-line bg-topos-surface-sunken transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
      >
        {preview || currentAvatarUrl ? (
          // biome-ignore lint/performance/noImgElement: avatar preview
          <img
            key={version}
            src={preview || currentAvatarUrl}
            alt={userName ? `${userName}` : "Avatar"}
            className="size-full object-cover"
          />
        ) : (
          <span
            key={version}
            aria-hidden="true"
            className="font-topos-display text-2xl font-semibold text-topos-ink-subtle"
          >
            {monogramInitial(userName, null, "U")}
          </span>
        )}

        {/* Visible on hover for a pointer and on focus for a keyboard user: the
            affordance must not depend on a pointer device. */}
        <span
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-opacity group-hover:bg-black/40 group-hover:opacity-100 group-focus-visible:bg-black/40 group-focus-visible:opacity-100 motion-reduce:transition-none"
        >
          <Camera className="size-5 text-white" />
        </span>
      </button>

      {/* The input is a control of this form, so the browser — not a handler —
          supplies the multipart body. It stays out of the tab order because the
          button above is this control's single stop. */}
      <form action={formAction} className="flex flex-col items-center gap-2">
        <label className="sr-only" htmlFor={inputId}>
          Avatar image
        </label>
        <input
          ref={fileRef}
          id={inputId}
          type="file"
          name="avatar"
          accept="image/*"
          tabIndex={-1}
          onChange={handleFileSelect}
          className="sr-only"
        />

        {preview ? (
          <Button
            type="submit"
            disabled={isPending}
            size="xs"
            aria-busy={isPending || undefined}
          >
            {isPending ? (
              <Loader2
                aria-hidden="true"
                className="size-3 animate-spin motion-reduce:animate-none"
              />
            ) : null}
            {isPending ? "Saving…" : "Save Avatar"}
          </Button>
        ) : null}
      </form>

      {message ? (
        <p role="alert" className="text-xs text-topos-danger">
          {message}
        </p>
      ) : state?.success ? (
        <p role="status" className="text-xs text-topos-ink-muted">
          {state.message}
        </p>
      ) : null}
    </div>
  );
}
