import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Slice 9 — the import confirmation is a real dialog, not a div that looks like one.
 *
 * ## The defect
 *
 * `ImportClient` rendered its summary as a plain `<div role="dialog"
 * aria-modal="true" aria-labelledby="…">`. That advertises a modal to assistive
 * technology while providing none of the behaviour: **Escape did nothing**, focus
 * stayed on the trigger behind the overlay, Tab walked straight out into the page
 * behind it, and closing never returned focus. Confirming this dialog creates
 * student accounts, so the one moment that needs deliberate navigation had none.
 *
 * ## Why the shared Dialog, and what it must not change
 *
 * `components/ui/dialog.jsx` is Radix-based: it supplies the focus trap, Escape,
 * initial focus, focus return and `aria-modal` for free, which is why hand-rolling
 * was rejected. The conversion must keep every semantic the source-level
 * `import-wizard.test.js` pins — the confirm form, the hidden ids, the
 * acknowledgement field, the two controls — and must not let a pending confirm be
 * dismissed, which is what the previously-disabled "Go back" button enforced.
 */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));

vi.mock("@/actions/imports", () => ({
  bulkResolveImportRows: vi.fn(),
  cancelImportBatch: vi.fn(),
  confirmImportBatch: vi.fn(),
  createImportBatch: vi.fn(),
  updateImportRow: vi.fn(),
}));

import { ImportClient } from "@/app/teacher/classes/[classId]/import/ImportClient";

const BATCH = {
  id: "batch-1",
  status: "PARSED",
  totalRows: 12,
  validRows: 9,
  invalidRows: 3,
  createdAt: "2026-12-01T10:00:00.000Z",
  detectedColumns: ["First name", "Last name", "Email"],
};

const ROWS = [];

function renderWizard() {
  return render(<ImportClient classId="class-1" batch={BATCH} rows={ROWS} />);
}

/** Opens the confirmation the way a teacher does: the review button. */
async function openConfirmation() {
  renderWizard();
  fireEvent.click(screen.getByRole("button", { name: /review and confirm/i }));
  return waitFor(() => screen.getByRole("dialog"));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the confirmation dialog is modal in behaviour, not just in ARIA", () => {
  it("closes on Escape", async () => {
    const dialog = await openConfirmation();

    fireEvent.keyDown(dialog, { key: "Escape", code: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("moves focus into the dialog when it opens", async () => {
    await openConfirmation();

    const dialog = screen.getByRole("dialog");
    await waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true);
    });
  });

  it("returns focus to the trigger when it closes", async () => {
    renderWizard();
    const trigger = screen.getByRole("button", { name: /review and confirm/i });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await waitFor(() => screen.getByRole("dialog"));

    fireEvent.keyDown(dialog, { key: "Escape", code: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(document.activeElement).toBe(trigger);
    });
  });

  it("exposes a title as the dialog's accessible name", async () => {
    await openConfirmation();

    expect(
      screen.getByRole("dialog", { name: /confirm this import/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: /confirm this import/i }),
    ).toBeInTheDocument();
  });
});

describe("the confirmation keeps every semantic it had before", () => {
  it("still rests this on a form that submits the confirm action", async () => {
    await openConfirmation();
    const dialog = screen.getByRole("dialog");
    const form = dialog.querySelector("form");

    expect(form).not.toBeNull();
    expect(
      form.querySelector('input[type="hidden"][name="batchId"]'),
    ).toHaveValue("batch-1");
    expect(
      form.querySelector('input[type="hidden"][name="classGroupId"]'),
    ).toHaveValue("class-1");
  });

  it("still requires the acknowledgement when rows will be skipped", async () => {
    await openConfirmation();
    const dialog = screen.getByRole("dialog");

    // 3 invalid rows, so acknowledgement is mandatory and the submit starts disabled.
    expect(
      dialog.querySelector('input[type="hidden"][name="acknowledgeSkipped"]'),
    ).toHaveValue("false");

    const confirm = screen.getByRole("button", { name: /confirm import/i });
    expect(confirm).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox"));
    expect(
      dialog.querySelector('input[type="hidden"][name="acknowledgeSkipped"]'),
    ).toHaveValue("true");
    expect(
      screen.getByRole("button", { name: /confirm import/i }),
    ).toBeEnabled();
  });

  it("still shows the counts the backend reported", async () => {
    await openConfirmation();
    const dialog = screen.getByRole("dialog");

    expect(dialog).toHaveTextContent("12");
    expect(dialog).toHaveTextContent("9");
    expect(dialog).toHaveTextContent("3");
  });

  it("still offers a way back", async () => {
    await openConfirmation();

    fireEvent.click(screen.getByRole("button", { name: /go back/i }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});
