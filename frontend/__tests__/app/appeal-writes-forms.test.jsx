import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The two appeal writes in the UI — a message and a withdrawal.
 *
 * These pin the parts a redesign must not lose:
 *
 * 1. **A student's form cannot ask for an internal note.** The checkbox does not
 *    exist unless the page passed `canWriteInternal`, which only the teacher's
 *    page does. The action is mocked, so this asserts the *control surface*, not
 *    what the backend then does with it (that is `appeals-workflow.test.js`).
 * 2. **Both are real `<form>`s driven by `useActionState`**, so a refusal is
 *    announced rather than swallowed, and the action receives a `FormData`.
 * 3. **A refusal is explained, not just reported.** `APPEAL_NOT_WITHDRAWABLE`
 *    means the moment passed, which the message has to say.
 */

const { toastSuccess, toastError } = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

vi.mock("@/actions/appeals", () => ({
  addAppealMessage: vi.fn(),
  withdrawAppeal: vi.fn(),
}));

const APPEAL_ID = "appeal-1";

const messageForm = async () =>
  (await import("@/components/appeals/AppealMessageForm")).AppealMessageForm;

const withdrawForm = async () =>
  (await import("@/app/account/appeals/[appealId]/WithdrawAppealForm"))
    .WithdrawAppealForm;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("AppealMessageForm — the student's form", () => {
  it("posts the body and the appeal id, with no visibility control offered", async () => {
    const { addAppealMessage } = await import("@/actions/appeals");
    addAppealMessage.mockResolvedValue({
      success: true,
      message: "Message sent.",
    });

    const AppealMessageForm = await messageForm();
    render(<AppealMessageForm appealId={APPEAL_ID} />);

    // The internal-note control belongs to the teacher's form and must not be
    // here: a student has no way to ask for one.
    expect(screen.queryByLabelText(/Internal note/i)).toBeNull();

    fireEvent.change(screen.getByLabelText(/Your message/i), {
      target: { value: "Pouvez-vous revérifier ?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(addAppealMessage).toHaveBeenCalledTimes(1);
    });

    const formData = addAppealMessage.mock.calls[0][1];
    expect(formData.get("appealId")).toBe(APPEAL_ID);
    expect(formData.get("body")).toBe("Pouvez-vous revérifier ?");
    // Not set, so the action falls back to the student-visible default.
    expect(formData.get("visibility")).toBeNull();
  });

  it("announces a refusal instead of claiming the message was sent", async () => {
    const { addAppealMessage } = await import("@/actions/appeals");
    addAppealMessage.mockResolvedValue({
      success: false,
      message: "This appeal can no longer receive messages",
      code: "APPEAL_NOT_DECIDABLE",
    });

    const AppealMessageForm = await messageForm();
    render(<AppealMessageForm appealId={APPEAL_ID} />);

    fireEvent.change(screen.getByLabelText(/Your message/i), {
      target: { value: "late" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(
        "This appeal can no longer receive messages",
      );
    });
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("states the 1–4 000 bound and enforces it on the field", async () => {
    const AppealMessageForm = await messageForm();
    render(<AppealMessageForm appealId={APPEAL_ID} />);

    expect(screen.getByText(/1–4 000 characters/)).toBeDefined();

    const field = screen.getByLabelText(/Your message/i);
    expect(field.required).toBe(true);
    expect(field.getAttribute("maxlength")).toBe("4000");
  });
});

describe("AppealMessageForm — the teacher's form", () => {
  it("offers the internal note and sends it when checked", async () => {
    const { addAppealMessage } = await import("@/actions/appeals");
    addAppealMessage.mockResolvedValue({
      success: true,
      message: "Internal note saved. The student cannot see it.",
    });

    const AppealMessageForm = await messageForm();
    render(<AppealMessageForm appealId={APPEAL_ID} canWriteInternal />);

    // Wording a teacher can act on: what the student will and will not see.
    expect(screen.getByText(/the student never sees this/i)).toBeDefined();

    fireEvent.change(screen.getByLabelText(/Your message/i), {
      target: { value: "à vérifier" },
    });
    fireEvent.click(screen.getByLabelText(/Internal note/i));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(addAppealMessage).toHaveBeenCalledTimes(1);
    });
    expect(addAppealMessage.mock.calls[0][1].get("visibility")).toBe(
      "INTERNAL",
    );
  });

  it("sends nothing about visibility when the box is left unchecked", async () => {
    const { addAppealMessage } = await import("@/actions/appeals");
    addAppealMessage.mockResolvedValue({
      success: true,
      message: "Message sent.",
    });

    const AppealMessageForm = await messageForm();
    render(<AppealMessageForm appealId={APPEAL_ID} canWriteInternal />);

    fireEvent.change(screen.getByLabelText(/Your message/i), {
      target: { value: "visible" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(addAppealMessage).toHaveBeenCalledTimes(1);
    });
    expect(addAppealMessage.mock.calls[0][1].get("visibility")).toBeNull();
  });
});

describe("WithdrawAppealForm", () => {
  it("posts a bare appeal id — the student is the session, not the body", async () => {
    const { withdrawAppeal } = await import("@/actions/appeals");
    withdrawAppeal.mockResolvedValue({
      success: true,
      message: "Your appeal was withdrawn.",
    });

    const WithdrawAppealForm = await withdrawForm();
    render(<WithdrawAppealForm appealId={APPEAL_ID} />);

    // It is final, so the consequence is on screen before the click.
    expect(screen.getByText(/cannot be appealed again/i)).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: /Withdraw this appeal/i }),
    );

    await waitFor(() => {
      expect(withdrawAppeal).toHaveBeenCalledTimes(1);
    });

    const formData = withdrawAppeal.mock.calls[0][1];
    expect(formData.get("appealId")).toBe(APPEAL_ID);
    // Nothing else: no student id, no status, nothing the client could forge.
    expect([...formData.keys()]).toEqual(["appealId"]);
  });

  it("replaces itself with a closed state once the withdrawal succeeds", async () => {
    const { withdrawAppeal } = await import("@/actions/appeals");
    withdrawAppeal.mockResolvedValue({
      success: true,
      message: "Your appeal was withdrawn.",
    });

    const WithdrawAppealForm = await withdrawForm();
    render(<WithdrawAppealForm appealId={APPEAL_ID} />);

    fireEvent.click(
      screen.getByRole("button", { name: /Withdraw this appeal/i }),
    );

    await waitFor(() => {
      expect(screen.getByText(/This appeal was withdrawn/i)).toBeDefined();
    });
    expect(
      screen.queryByRole("button", { name: /Withdraw this appeal/i }),
    ).toBeNull();
  });

  it("explains that the moment has passed when the backend refuses", async () => {
    const { withdrawAppeal } = await import("@/actions/appeals");
    withdrawAppeal.mockResolvedValue({
      success: false,
      code: "APPEAL_NOT_WITHDRAWABLE",
      message:
        "This appeal can no longer be withdrawn: your teacher has already taken it up, or it has been decided.",
    });

    const WithdrawAppealForm = await withdrawForm();
    render(<WithdrawAppealForm appealId={APPEAL_ID} />);

    fireEvent.click(
      screen.getByRole("button", { name: /Withdraw this appeal/i }),
    );

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(
        expect.stringContaining("your teacher has already taken it up"),
      );
    });
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
