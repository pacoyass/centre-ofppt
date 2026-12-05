import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/data-access/questions/dal", () => ({
  createQuestionDAL: vi.fn().mockResolvedValue({
    success: true,
    message: "Question added.",
  }),
  updateQuestionDAL: vi.fn().mockResolvedValue({
    success: true,
    message: "Question updated.",
  }),
  deleteQuestionDAL: vi.fn(),
}));

function formData(values) {
  return {
    get: (key) => values[key] ?? null,
    getAll: (key) => values[key] ?? [],
  };
}

describe("question mutation actions", () => {
  beforeEach(() => vi.clearAllMocks());

  it("submits TOKEN_GROUPS without requiring literal accepted answers", async () => {
    const { createQuestion } = await import("../questions.js");
    const { createQuestionDAL } = await import("@/data-access/questions/dal");
    const gradingConfig = {
      matchMode: "TOKEN_GROUPS",
      groups: [{ id: "g1", points: 2, anyOf: ["no shutdown"] }],
      forbidden: [],
      futureFlag: "preserved",
    };

    const result = await createQuestion(
      null,
      formData({
        assessmentId: "assessment-1",
        type: "CISCO_CLI",
        prompt: "Configure the interface",
        points: "2",
        acceptedAnswers: "",
        gradingConfig: JSON.stringify(gradingConfig),
        matchMode: "TOKEN_GROUPS",
      }),
    );

    expect(result.success).toBe(true);
    expect(createQuestionDAL).toHaveBeenCalledWith("assessment-1", {
      type: "CISCO_CLI",
      prompt: "Configure the interface",
      points: 2,
      gradingConfig,
      acceptedAnswers: [],
    });
  });

  it("rejects malformed config JSON before calling the data layer", async () => {
    const { createQuestion } = await import("../questions.js");
    const { createQuestionDAL } = await import("@/data-access/questions/dal");

    const result = await createQuestion(
      null,
      formData({
        assessmentId: "assessment-1",
        type: "CISCO_CLI",
        prompt: "Configure the interface",
        points: "2",
        acceptedAnswers: "show ip route",
        gradingConfig: "{bad json",
      }),
    );

    expect(result.success).toBe(false);
    expect(createQuestionDAL).not.toHaveBeenCalled();
  });

  it("submits the complete edited question through the existing PATCH action", async () => {
    const { updateQuestion } = await import("../questions.js");
    const { updateQuestionDAL } = await import("@/data-access/questions/dal");
    const gradingConfig = {
      matchMode: "TOKEN_GROUPS",
      groups: [{ id: "g1", points: 2, anyOf: ["no shutdown"] }],
      futureFlag: 7,
    };

    const result = await updateQuestion(
      null,
      formData({
        assessmentId: "assessment-1",
        questionId: "question-1",
        type: "CISCO_CLI",
        prompt: "Configure the interface",
        points: "2",
        acceptedAnswers: "",
        gradingConfig: JSON.stringify(gradingConfig),
        matchMode: "TOKEN_GROUPS",
      }),
    );

    expect(result.success).toBe(true);
    expect(updateQuestionDAL).toHaveBeenCalledWith(
      "assessment-1",
      "question-1",
      expect.objectContaining({ gradingConfig }),
    );
  });
});
