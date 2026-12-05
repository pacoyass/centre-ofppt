import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The one-time credential handoff after a student is created.
 *
 * `BR-3.25 [C]` and `BR-3.25a [C]` make the temporary password a **one-time**
 * disclosure: it is revealed once, at creation, and is unrecoverable afterwards
 * (`credential_handoff_contract.md` § 6.2). The creation response is therefore
 * the only place it can ever be read, and this component is the only place the
 * teacher can see it.
 *
 * These tests pin the four things that would silently break that promise:
 *
 * 1. The dialog appears only when the backend actually returned a plaintext
 *    credential (so a student created with a working address never gets a
 *    second delivery path).
 * 2. Both values reach the teacher with working copy actions.
 * 3. Closing clears the credential, so it cannot be surfaced again.
 * 4. Nothing is written to browser storage.
 */

const { refreshMock, createStudentMock } = vi.hoisted(() => ({
  refreshMock: vi.fn(),
  createStudentMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: refreshMock, push: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/actions/students", () => ({
  createStudent: createStudentMock,
  updateStudent: vi.fn(),
}));

const { toast } = await import("sonner");
const { StudentForm } = await import("@/components/students/StudentForm");

const TEMPORARY_PASSWORD = "Tmp-9f2Kx-Q4wZm";

/** Renders the create form and submits it with the given action result. */
async function submitCreate(result) {
  createStudentMock.mockResolvedValue(result);

  const { container, unmount } = render(<StudentForm classId="class-1" />);
  fireEvent.submit(container.querySelector("form"));

  return { container, unmount };
}

describe("one-time credential handoff — student created without an email", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
  });

  it("opens the dialog and shows both values", async () => {
    await submitCreate({
      success: true,
      message: "Student enrolled.",
      studentId: "student-1",
      credential: {
        studentNumber: "STU-4K7P-2M9Q",
        temporaryPassword: TEMPORARY_PASSWORD,
      },
    });

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeInTheDocument();

    expect(screen.getByLabelText("Student Number")).toHaveValue(
      "STU-4K7P-2M9Q",
    );
    expect(screen.getByLabelText("Temporary Password")).toHaveValue(
      TEMPORARY_PASSWORD,
    );
    // The values are presented as labelled fields, not as anonymous blocks, so
    // the teacher cannot swap the two on the way to the student.
    expect(screen.getByText("Temporary credentials")).toBeInTheDocument();
  });

  it("copies each value from its own button", async () => {
    await submitCreate({
      success: true,
      message: "Student enrolled.",
      studentId: "student-1",
      credential: {
        studentNumber: "STU-4K7P-2M9Q",
        temporaryPassword: TEMPORARY_PASSWORD,
      },
    });

    await screen.findByRole("dialog");

    fireEvent.click(
      screen.getByRole("button", { name: "Copy Temporary Password" }),
    );

    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        TEMPORARY_PASSWORD,
      );
    });
    expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: "Copy Student Number" }),
    );

    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith(
        "STU-4K7P-2M9Q",
      );
    });
  });

  it("reports a copy failure instead of claiming success", async () => {
    navigator.clipboard.writeText.mockRejectedValue(new Error("denied"));

    await submitCreate({
      success: true,
      message: "Student enrolled.",
      studentId: "student-1",
      credential: {
        studentNumber: "STU-4K7P-2M9Q",
        temporaryPassword: TEMPORARY_PASSWORD,
      },
    });

    await screen.findByRole("dialog");
    fireEvent.click(
      screen.getByRole("button", { name: "Copy Temporary Password" }),
    );

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Could not copy to the clipboard.",
      );
    });
    // The button must not advertise a copy that did not happen.
    expect(
      screen.getByRole("button", { name: "Copy Temporary Password" }),
    ).toHaveTextContent("Copy");
  });

  it("clears the credential when the dialog closes", async () => {
    await submitCreate({
      success: true,
      message: "Student enrolled.",
      studentId: "student-1",
      credential: {
        studentNumber: "STU-4K7P-2M9Q",
        temporaryPassword: TEMPORARY_PASSWORD,
      },
    });

    await screen.findByRole("dialog");
    expect(screen.getByLabelText("Temporary Password")).toHaveValue(
      TEMPORARY_PASSWORD,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "I have handed them over" }),
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    // The value is gone from the DOM, not merely hidden.
    expect(document.body.textContent).not.toContain(TEMPORARY_PASSWORD);
  });

  it("does not restore the credential after a re-render", async () => {
    const { unmount } = await submitCreate({
      success: true,
      message: "Student enrolled.",
      studentId: "student-1",
      credential: {
        studentNumber: "STU-4K7P-2M9Q",
        temporaryPassword: TEMPORARY_PASSWORD,
      },
    });

    await screen.findByRole("dialog");
    fireEvent.click(
      screen.getByRole("button", { name: "I have handed them over" }),
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    // A fresh mount is what "revisiting the page" reduces to: the credential
    // lived in component state, so nothing survives the remount.
    unmount();
    render(<StudentForm classId="class-1" />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(TEMPORARY_PASSWORD);
  });

  it("writes nothing to browser storage", async () => {
    const localSet = vi.spyOn(Storage.prototype, "setItem");
    const localGet = vi.spyOn(Storage.prototype, "getItem");

    await submitCreate({
      success: true,
      message: "Student enrolled.",
      studentId: "student-1",
      credential: {
        studentNumber: "STU-4K7P-2M9Q",
        temporaryPassword: TEMPORARY_PASSWORD,
      },
    });

    await screen.findByRole("dialog");

    expect(localSet).not.toHaveBeenCalled();
    expect(localGet).not.toHaveBeenCalled();

    localSet.mockRestore();
    localGet.mockRestore();
  });
});

describe("credential handoff — student created with an email", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not open the dialog when the credential was emailed", async () => {
    await submitCreate({
      success: true,
      message: "Student enrolled.",
      studentId: "student-1",
      // The backend withholds the plaintext when delivery succeeded.
      credential: null,
    });

    await waitFor(() => {
      expect(refreshMock).toHaveBeenCalled();
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(TEMPORARY_PASSWORD);
  });

  it("opens no dialog when the action omits the field entirely", async () => {
    await submitCreate({
      success: true,
      message: "Student enrolled.",
      studentId: "student-1",
    });

    await waitFor(() => {
      expect(refreshMock).toHaveBeenCalled();
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
