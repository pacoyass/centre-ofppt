import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The attempt runner — autosave, conflict, submit, and the 503.
 *
 * The two server actions are replaced: what is under test is the component's own
 * policy — when it saves, what it does with `conflict`, what it renders after a
 * submit, and what it never renders (a score before publication, or any internal
 * id from a failure).
 *
 * Timers are fake so the debounce can be advanced deterministically instead of
 * waited on.
 */

const { saveAnswersProgressMock, submitAttemptMock, toastMock } = vi.hoisted(
  () => ({
    saveAnswersProgressMock: vi.fn(),
    submitAttemptMock: vi.fn(),
    toastMock: { success: vi.fn(), error: vi.fn() },
  }),
);

vi.mock("@/actions/attempts", () => ({
  saveAnswersProgress: saveAnswersProgressMock,
  submitAttempt: submitAttemptMock,
}));

vi.mock("sonner", () => ({ toast: toastMock }));

const { AttemptRunner } = await import(
  "@/app/account/assessments/[versionId]/AttemptRunner"
);

const CONTENT = {
  assessmentId: "assessment-1",
  versionId: "version-1",
  type: "EXAM",
  title: "Examen Réseaux",
  description: null,
  instructions: "Répondez à tout.",
  durationMinutes: 90,
  totalPoints: "40.00",
  openAt: null,
  closeAt: null,
  state: "IN_PROGRESS",
  attemptId: "attempt-1",
  expiresAt: "2026-12-02T11:00:00.000Z",
  remainingSeconds: 600,
  serverTime: "2026-12-02T10:00:00.000Z",
  questions: [
    {
      id: "q1",
      position: 1,
      type: "SINGLE_CHOICE",
      prompt: "Quel protocole ?",
      points: "2.00",
      isChoice: true,
      singleOption: true,
      options: [
        { id: "o1", key: "A", label: "OSPF" },
        { id: "o2", key: "B", label: "RIP" },
      ],
    },
    {
      id: "q3",
      position: 2,
      type: "CISCO_CLI",
      prompt: "Configurez l’interface",
      points: "4.00",
      isChoice: false,
      singleOption: false,
      options: [],
    },
  ],
};

const ATTEMPT = {
  attemptId: "attempt-1",
  status: "IN_PROGRESS",
  revision: 7,
  startedAt: null,
  submittedAt: null,
  expiresAt: "2026-12-02T11:00:00.000Z",
  remainingSeconds: 600,
  serverTime: null,
  answers: [{ questionId: "q1", selectedOptionIds: ["o2"], textAnswer: "" }],
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  saveAnswersProgressMock.mockReset();
  submitAttemptMock.mockReset();
  toastMock.success.mockReset();
  toastMock.error.mockReset();

  saveAnswersProgressMock.mockResolvedValue({
    success: true,
    revision: 8,
    conflict: false,
    message: "",
  });
});

describe("AttemptRunner", () => {
  it("renders the questions and the stored answer", () => {
    render(<AttemptRunner content={CONTENT} attempt={ATTEMPT} />);

    // The prompt appears twice on purpose: once in the card title and once as
    // the fieldset legend, which is the accessible name of the choice group.
    expect(screen.getAllByText(/Quel protocole/).length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/Configurez l’interface/).length,
    ).toBeGreaterThan(0);
    expect(screen.getByLabelText(/B\./)).toBeChecked();
    expect(
      screen.getByRole("button", { name: /Submit attempt/i }),
    ).toBeInTheDocument();
  });

  it("saves a typed answer once, after the debounce, with the current revision", async () => {
    render(<AttemptRunner content={CONTENT} attempt={ATTEMPT} />);

    fireEvent.change(screen.getByLabelText(/Your answer/i), {
      target: { value: "interface Gi0/1" },
    });

    // Nothing is sent while the student is still typing.
    expect(saveAnswersProgressMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1600);

    await waitFor(() => {
      expect(saveAnswersProgressMock).toHaveBeenCalledTimes(1);
    });

    expect(saveAnswersProgressMock).toHaveBeenCalledWith({
      attemptId: "attempt-1",
      baseRevision: 7,
      answers: [{ questionId: "q3", textAnswer: "interface Gi0/1" }],
    });
  });

  it("keeps the batch to the questions that changed", async () => {
    render(<AttemptRunner content={CONTENT} attempt={ATTEMPT} />);

    fireEvent.click(screen.getByLabelText(/A\./));
    await vi.advanceTimersByTimeAsync(1600);

    await waitFor(() => {
      expect(saveAnswersProgressMock).toHaveBeenCalledWith({
        attemptId: "attempt-1",
        baseRevision: 7,
        answers: [{ questionId: "q1", selectedOptionIds: ["o1"] }],
      });
    });
  });

  it("reports a conflict as a notice and offers a reload", async () => {
    saveAnswersProgressMock.mockResolvedValue({
      success: true,
      revision: 9,
      conflict: true,
      message: "",
    });

    render(<AttemptRunner content={CONTENT} attempt={ATTEMPT} />);

    fireEvent.change(screen.getByLabelText(/Your answer/i), {
      target: { value: "show ip route" },
    });
    await vi.advanceTimersByTimeAsync(1600);

    expect(await screen.findByText(/may be out of date/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Reload/i })).toBeInTheDocument();
  });

  it("shows a save failure without claiming the answer was stored", async () => {
    saveAnswersProgressMock.mockResolvedValue({
      success: false,
      kind: "error",
      message: "Your answer could not be saved.",
    });

    render(<AttemptRunner content={CONTENT} attempt={ATTEMPT} />);

    fireEvent.change(screen.getByLabelText(/Your answer/i), {
      target: { value: "x" },
    });
    await vi.advanceTimersByTimeAsync(1600);

    expect(
      await screen.findByText("Your answer could not be saved."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Saved.")).not.toBeInTheDocument();
  });

  it("submits the answers carried by the form and shows the submitted state without a score", async () => {
    submitAttemptMock.mockResolvedValue({
      success: true,
      alreadySubmitted: false,
      result: null,
      message: "Your answers have been submitted.",
    });

    const { container } = render(
      <AttemptRunner content={CONTENT} attempt={ATTEMPT} />,
    );

    fireEvent.change(screen.getByLabelText(/Your answer/i), {
      target: { value: "interface Gi0/1" },
    });

    const form = container.querySelector("form");
    fireEvent.submit(form);

    await waitFor(() => {
      expect(submitAttemptMock).toHaveBeenCalledTimes(1);
    });

    // The action receives a FormData carrying the attempt, the revision and the
    // answers — the flush is structural, not a timer the client must win.
    const [, formData] = submitAttemptMock.mock.calls[0];
    expect(formData.get("attemptId")).toBe("attempt-1");
    expect(formData.get("revision")).toBe("7");
    expect(JSON.parse(formData.get("answersPayload"))).toEqual([
      { questionId: "q1", selectedOptionIds: ["o2"] },
      { questionId: "q3", textAnswer: "interface Gi0/1" },
    ]);

    expect(await screen.findByText("Submitted")).toBeInTheDocument();
    expect(
      screen.getByText(/once your teacher publishes it/i),
    ).toBeInTheDocument();
    // BR-7.3: no score before publication, and none invented here.
    expect(screen.queryByText(/\/ 40\.00/)).not.toBeInTheDocument();
  });

  it("shows GRADING_UNAVAILABLE as itself, with no score and no internal id", async () => {
    submitAttemptMock.mockResolvedValue({
      success: false,
      kind: "grading-unavailable",
      code: "GRADING_UNAVAILABLE",
      message:
        "Grading could not complete for this attempt. Nothing was scored and the attempt is unchanged.",
    });

    const { container } = render(
      <AttemptRunner content={CONTENT} attempt={ATTEMPT} />,
    );

    fireEvent.submit(container.querySelector("form"));

    expect(
      await screen.findByText(
        /nothing was scored and your attempt is unchanged/i,
      ),
    ).toBeInTheDocument();
    // The student is told a retry is not guaranteed and that an edit can change
    // the score — the ratified contract wording, not an optimistic one.
    expect(screen.getByText(/success is not guaranteed/i)).toBeInTheDocument();

    const alert = container.textContent;
    expect(alert).not.toMatch(/q-undecidable|exhaustedQuestionIds/);
    expect(alert).not.toMatch(/\d+\.\d{2}\s*\/\s*\d+\.\d{2}/);
  });

  it("renders a submitted attempt read-only", () => {
    const { container } = render(
      <AttemptRunner
        content={{ ...CONTENT, state: "SUBMITTED" }}
        attempt={{ ...ATTEMPT, status: "SUBMITTED" }}
      />,
    );

    expect(
      screen.queryByRole("button", { name: /Submit attempt/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/cannot be edited any more/i)).toBeInTheDocument();
    expect(container.querySelector("textarea")).toBeDisabled();
  });
});
