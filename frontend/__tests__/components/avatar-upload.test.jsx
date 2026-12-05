import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `AvatarUpload` — the mutation must run through the form, not beside it.
 *
 * ## The defect this file was written to prove
 *
 * The component destructured the hook as
 * `const [state, _action, isPending] = useActionState(uploadAvatar, null)` and then
 * **never used `_action`**. Its `<form>` carried `onSubmit={handleSubmit}`, and that
 * handler called `uploadAvatar(null, fd2)` **directly**.
 *
 * `useActionState` only enters a transition when *its own* `formAction` is
 * dispatched, so calling the action by hand left both halves of the triple dead:
 *
 * - `isPending` was permanently `false` — the "Saving…" label and the spinner could
 *   never render, and the submit was never disabled while an upload was in flight,
 *   so a double click uploaded twice;
 * - `state` was permanently `null` — `state?.success === false` could never be true,
 *   so the inline error could never render.
 *
 * The evidence below is deliberately split: the state tests fail on the old code
 * because the states are unreachable, and the flow tests fail because the file input
 * lived *outside* the form (`input.form === null`), with the `FormData` stashed on the
 * DOM node as `fileRef.current._formData`.
 *
 * ## What must survive the fix
 *
 * The client-side image check, the single tab stop from slice 9, and the accessible
 * name on the avatar button. Upload size and content-type limits are enforced by the
 * backend (`upload.single("avatar")`, `upload-security.test.js`) and are not
 * duplicated here — the field name `avatar` is the contract and is asserted.
 */

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("server-only", () => ({}));

vi.mock("@/actions/auth", () => ({ uploadAvatar: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
}));

import { uploadAvatar } from "@/actions/auth";
import { AvatarUpload } from "@/components/account/AvatarUpload";

const PNG = () =>
  new File([new Uint8Array([137, 80, 78, 71])], "a.png", { type: "image/png" });

function renderUpload() {
  return render(
    <AvatarUpload currentAvatarUrl={null} userName="Amina Idrissi" />,
  );
}

/** The avatar button that owns the single tab stop. */
function avatarButton() {
  return screen.getByRole("button", {
    name: /change avatar|different avatar/i,
  });
}

/** Select a file, as a pointer user does, so the preview and form state exist. */
function pick(file) {
  const input = document.querySelector('input[type="file"]');
  fireEvent.change(input, { target: { files: [file] } });
  return input;
}

/** The submit control that exists only once a file is staged. */
function saveButton() {
  return screen.getByRole("button", { name: /save avatar|saving/i });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the file input is a real control of the form", () => {
  it("carries the backend's field name and belongs to the form", () => {
    renderUpload();
    pick(PNG());

    const input = document.querySelector('input[type="file"]');
    const form = saveButton().closest("form");

    // The contract: the backend route is `upload.single("avatar")`.
    expect(input).toHaveAttribute("name", "avatar");
    // The flow: the browser builds the multipart body from the form's controls.
    // On the old code this was `null` — the input sat outside the form and the
    // body was assembled by hand.
    expect(input.form).toBe(form);
  });

  it("is submitted through the form action, not an onSubmit handler", async () => {
    // Source-level, because the difference is architectural: `useActionState`'s
    // dispatch is what produces a pending state at all.
    const { readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const raw = readFileSync(
      path.resolve(process.cwd(), "components/account/AvatarUpload.jsx"),
      "utf8",
    );
    // Comments describe the defect that was removed and must not satisfy — or trip
    // — an assertion about the code that remains.
    const source = raw
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^[ \t]*\/\/.*$/gm, "");

    expect(source).toMatch(/<form\s+action=\{formAction\}/);
    expect(source).not.toMatch(/onSubmit=\{/);
    // The DOM-node stash the manual path needed.
    expect(source).not.toContain("_formData");
  });

  it("hands the action a FormData from the form", async () => {
    uploadAvatar.mockResolvedValue({
      success: true,
      message: "Avatar updated!",
    });
    renderUpload();
    pick(PNG());
    fireEvent.click(saveButton());

    await waitFor(() => expect(uploadAvatar).toHaveBeenCalledTimes(1));
    const [prevState, formData] = uploadAvatar.mock.calls[0];
    expect(prevState).toBeNull();
    expect(formData).toBeInstanceOf(FormData);
  });
});

describe("pending state is reachable", () => {
  it("disables the submit and says Saving… while the upload is in flight", async () => {
    let release;
    uploadAvatar.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );

    renderUpload();
    pick(PNG());
    const button = saveButton();

    expect(button).toBeEnabled();
    fireEvent.click(button);

    // Both were unreachable before the fix: `isPending` never became true.
    await waitFor(() => expect(button).toBeDisabled());
    expect(within(button).getByText(/saving/i)).toBeInTheDocument();
    // A second submit while one is in flight would upload the image twice.
    expect(button).toHaveAttribute("aria-busy", "true");

    release({ success: true, message: "Avatar updated!" });
    await waitFor(() => expect(button).toBeEnabled());
  });
});

describe("success and failure are visible, not just announced", () => {
  it("shows a persistent confirmation and refreshes the server data", async () => {
    uploadAvatar.mockResolvedValue({
      success: true,
      message: "Avatar updated!",
    });

    renderUpload();
    pick(PNG());
    fireEvent.click(saveButton());

    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(/avatar updated/i);
    // A toast is transient and invisible to a screen reader that missed it; the
    // status region is the durable record of what happened.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // The avatar itself comes from the server's copy of the profile, so a refresh
    // is what makes the new image appear rather than a locally invented URL.
    expect(refresh).toHaveBeenCalled();
  });

  it("shows the backend's own failure message inside an alert", async () => {
    uploadAvatar.mockResolvedValue({
      success: false,
      message: "That file is too large.",
    });

    renderUpload();
    pick(PNG());
    fireEvent.click(saveButton());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("That file is too large.");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("validation is preserved", () => {
  it("rejects a non-image file without calling the action", async () => {
    renderUpload();
    pick(new File(["hello"], "notes.txt", { type: "text/plain" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/image/i);
    expect(uploadAvatar).not.toHaveBeenCalled();
    // Nothing is staged, so there is nothing to submit.
    expect(
      screen.queryByRole("button", { name: /save avatar/i }),
    ).not.toBeInTheDocument();
  });
});

describe("accessibility from slice 9 survives", () => {
  it("gives the file input a usable label", () => {
    renderUpload();

    // A file control with no label is announced as "button, no file chosen" with
    // nothing saying what it is for.
    const input = screen.getByLabelText(/avatar image/i);
    expect(input).toHaveAttribute("type", "file");
  });

  it("keeps one tab stop: the avatar button, not the hidden input", () => {
    renderUpload();
    const input = document.querySelector('input[type="file"]');

    expect(input).toHaveAttribute("tabindex", "-1");
    expect(input.className).toMatch(/sr-only/);
    expect(avatarButton()).toBeInTheDocument();
  });

  it("names the avatar button and reveals the affordance on focus", () => {
    const { container } = renderUpload();

    expect(avatarButton()).toHaveAttribute("aria-label");
    expect(container.innerHTML).toContain("group-focus-visible");
    expect(container.innerHTML).toContain("focus-visible:outline-topos-focus");
  });
});

describe("the DTO is the boundary the component sees", () => {
  /** The mapper is a pure function, so this needs no session or transport. */
  async function mapper() {
    const { mapToAvatarDTO } = await import("@/data-access/auth/dto");
    return mapToAvatarDTO;
  }

  it("exposes only the resolved URL, never the raw envelope", async () => {
    const mapToAvatarDTO = await mapper();
    const mapped = mapToAvatarDTO({
      avatarUrl: "/uploads/avatar-1-2.png",
      // Everything below is backend/storage internal and must not survive.
      filename: "avatar-1-2.png",
      storageKey: "avatars/u1/secret.png",
      userId: "u1",
      status: "success",
    });

    expect(Object.keys(mapped)).toEqual(["avatarUrl"]);
    // The file name is legitimately part of the public URL, so the leak to check is
    // the *separate* internal keys — a storage key and the backend envelope — not
    // the last path segment.
    expect(JSON.stringify(mapped)).not.toContain("secret.png");
    expect(JSON.stringify(mapped)).not.toContain("storageKey");
    expect(mapped.status).toBeUndefined();
    expect(mapped.userId).toBeUndefined();
  });

  it("resolves the storage-relative path the backend returns", async () => {
    const mapToAvatarDTO = await mapper();
    const { avatarUrl } = mapToAvatarDTO({ avatarUrl: "/uploads/a.png" });

    // The backend answers with `/uploads/…`; the browser needs an absolute URL.
    expect(avatarUrl).toMatch(/^https?:\/\//);
    expect(avatarUrl.endsWith("/uploads/a.png")).toBe(true);
  });

  it("passes an already-absolute URL through untouched", async () => {
    const mapToAvatarDTO = await mapper();

    expect(
      mapToAvatarDTO({ avatarUrl: "https://cdn.example.com/a.png" }).avatarUrl,
    ).toBe("https://cdn.example.com/a.png");
  });

  it("maps a missing URL to null rather than a broken string", async () => {
    const mapToAvatarDTO = await mapper();

    // `null` is what the profile page renders as a monogram, so an absent avatar
    // must not become "http://…/undefined".
    expect(mapToAvatarDTO({}).avatarUrl).toBeNull();
    expect(mapToAvatarDTO(null).avatarUrl).toBeNull();
  });
});
