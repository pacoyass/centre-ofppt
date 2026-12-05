import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QuestionEditor } from "@/app/teacher/assessments/[assessmentId]/QuestionEditor";
import { QuestionForm } from "@/app/teacher/assessments/[assessmentId]/QuestionForm";

vi.mock("@/actions/questions", () => ({
  createQuestion: vi.fn(),
  updateQuestion: vi.fn(),
}));
vi.mock("@/components/ui/checkbox", () => ({
  Checkbox: ({ checked, onCheckedChange, ...props }) => (
    <input
      type="checkbox"
      checked={checked}
      onChange={(event) => onCheckedChange(event.target.checked)}
      {...props}
    />
  ),
}));

function submittedConfig(container) {
  return JSON.parse(
    container.querySelector('input[name="gradingConfig"]').value,
  );
}

describe("question grading editor", () => {
  it("shows suggested normalization flags without serializing them until changed", () => {
    const { container } = render(<QuestionForm assessmentId="assessment-1" />);

    fireEvent.change(screen.getByLabelText("Type"), {
      target: { value: "SHORT_TEXT" },
    });

    expect(
      screen.getByRole("checkbox", { name: "Normalize Unicode (NFKC)" }),
    ).toBeChecked();
    expect(submittedConfig(container)).toEqual({
      matchMode: "EXACT_AFTER_NORMALIZATION",
    });

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Normalize Unicode (NFKC)" }),
    );

    expect(submittedConfig(container)).not.toHaveProperty("unicodeNormalize");

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Normalize Unicode (NFKC)" }),
    );
    expect(submittedConfig(container).unicodeNormalize).toBe("NFKC");
  });

  it("edits token groups and reports the points total live in cents", () => {
    render(<QuestionForm assessmentId="assessment-1" question={null} />);

    fireEvent.change(screen.getByLabelText("Type"), {
      target: { value: "CISCO_CLI" },
    });
    fireEvent.change(screen.getByLabelText("Match mode"), {
      target: { value: "TOKEN_GROUPS" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Points" }), {
      target: { value: "2" },
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The group total must equal the question points before publishing.",
    );

    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Points for group 1" }),
      { target: { value: "2" } },
    );
    fireEvent.change(screen.getByLabelText("Accepted forms, one per line"), {
      target: { value: "no shutdown" },
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      "Group total: 2.00 / 2.00 points.",
    );
  });

  it("preserves unknown config keys when opening an existing question for edit", () => {
    const question = {
      id: "question-1",
      position: 1,
      type: "CISCO_CLI",
      prompt: "Configure the interface",
      points: "2.00",
      explanation: null,
      options: [],
      acceptedAnswers: [],
      gradingConfig: {
        matchMode: "TOKEN_GROUPS",
        groups: [{ id: "g1", points: 2, anyOf: ["no shutdown"] }],
        customFutureRule: { version: 3 },
      },
    };
    const { container } = render(
      <QuestionEditor assessmentId="assessment-1" question={question} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit question 1" }));

    expect(submittedConfig(container).customFutureRule).toEqual({ version: 3 });
    expect(submittedConfig(container).groups).toEqual([
      { id: "g1", points: 2, anyOf: ["no shutdown"] },
    ]);
  });

  /**
   * `stripComments` was withdrawn on 2026-12-02 (option B of the Phase 2 Slice 2
   * review). It is no longer a known field in `gradingConfig`, no question type
   * strips comments, and the form offers no control for it — a visible switch
   * storing a flag nothing honours would be a promise the matching engine
   * breaks.
   *
   * The key is not deleted from storage, though. `gradingConfig` ends in
   * `.passthrough()`, so a question that already carries it round-trips through
   * an edit unchanged, as an unknown field with no effect.
   */
  it("offers no control for the unimplemented stripComments flag", () => {
    render(<QuestionForm assessmentId="assessment-1" />);

    // The command type is what used to reveal the switch.
    fireEvent.change(screen.getByLabelText("Type"), {
      target: { value: "CISCO_CLI" },
    });

    expect(
      screen.queryByLabelText("Ignore supported shell comments"),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/shell comments/i)).not.toBeInTheDocument();
  });

  it("keeps a stripComments key that the stored config already carries", () => {
    // Forward compatibility: the key is unknown to the editor, and an edit must
    // not silently drop it just because nothing in the UI can set it.
    const question = {
      id: "question-1",
      position: 1,
      type: "CISCO_CLI",
      prompt: "Configure the interface",
      points: "2.00",
      explanation: null,
      options: [],
      acceptedAnswers: [],
      gradingConfig: {
        matchMode: "TOKEN_GROUPS",
        groups: [{ id: "g1", points: 2, anyOf: ["no shutdown"] }],
        stripComments: true,
      },
    };
    const { container } = render(
      <QuestionEditor assessmentId="assessment-1" question={question} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit question 1" }));

    expect(submittedConfig(container).stripComments).toBe(true);
  });
});
