import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The attempt server actions — the flush contract.
 *
 * The component test proves the form carries the answers; this one proves what
 * the action does with them: it **saves before it submits**, it sends only the
 * two fields the API accepts, and it never turns a failed save into a successful
 * submission.
 */

const { saveAnswersDALMock, submitAttemptDALMock, startAttemptDALMock, cache } =
  vi.hoisted(() => ({
    saveAnswersDALMock: vi.fn(),
    submitAttemptDALMock: vi.fn(),
    startAttemptDALMock: vi.fn(),
    cache: { revalidatePath: vi.fn() },
  }));

vi.mock("@/data-access/attempts/dal", () => ({
  saveAnswersDAL: saveAnswersDALMock,
  submitAttemptDAL: submitAttemptDALMock,
  startAttemptDAL: startAttemptDALMock,
}));

vi.mock("next/cache", () => cache);

// The real `redirect` throws a control-flow error the Next runtime catches. Mocked
// the same way here so the action's navigation can be asserted rather than crashing
// the test.
const REDIRECT_ERROR = "NEXT_REDIRECT";
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url) => {
    const error = new Error(REDIRECT_ERROR);
    error.digest = `${REDIRECT_ERROR};replace;${url}`;
    throw error;
  }),
}));

const { saveAnswersProgress, startAttempt, submitAttempt } = await import(
  "@/actions/attempts"
);

const ATTEMPT_ID = "attempt-1";
const VERSION_ID = "version-1";

/**
 * A `FormData` shaped like the runner's submit form.
 *
 * @param {{answers?: unknown, revision?: string}} [options]
 * @returns {FormData}
 */
function submitForm({ answers = [], revision = "7" } = {}) {
  const formData = new FormData();
  formData.set("attemptId", ATTEMPT_ID);
  formData.set("versionId", VERSION_ID);
  formData.set("revision", revision);
  formData.set("answersPayload", JSON.stringify(answers));
  return formData;
}

beforeEach(() => {
  vi.clearAllMocks();

  saveAnswersDALMock.mockResolvedValue({
    success: true,
    message: "",
    saved: { revision: 8, conflict: false, savedAt: null, rejected: [] },
  });
  submitAttemptDALMock.mockResolvedValue({
    success: true,
    message: "",
    submitted: {
      attemptId: ATTEMPT_ID,
      status: "GRADED",
      submittedAt: null,
      alreadySubmitted: false,
      result: null,
    },
  });
});

describe("submitAttempt", () => {
  it("saves the carried answers before submitting", async () => {
    const result = await submitAttempt(
      null,
      submitForm({
        answers: [
          { questionId: "q1", selectedOptionIds: ["o1"] },
          { questionId: "q3", textAnswer: "interface Gi0/1" },
        ],
      }),
    );

    expect(saveAnswersDALMock).toHaveBeenCalledWith(ATTEMPT_ID, {
      baseRevision: 7,
      answers: [
        { questionId: "q1", selectedOptionIds: ["o1"] },
        { questionId: "q3", textAnswer: "interface Gi0/1" },
      ],
    });
    expect(submitAttemptDALMock).toHaveBeenCalledWith(ATTEMPT_ID);

    // Order matters: a submit that ran first would grade the stored answers
    // without this batch.
    const saveOrder = saveAnswersDALMock.mock.invocationCallOrder[0];
    const submitOrder = submitAttemptDALMock.mock.invocationCallOrder[0];
    expect(saveOrder).toBeLessThan(submitOrder);

    expect(result).toMatchObject({ success: true, result: null });
  });

  it("sends only the fields the API accepts", async () => {
    await submitAttempt(
      null,
      submitForm({
        answers: [
          {
            questionId: "q1",
            selectedOptionIds: ["o1"],
            textAnswer: "ignored",
            points: 5,
            awardedPoints: 5,
            isCorrect: true,
          },
        ],
      }),
    );

    const [, batch] = saveAnswersDALMock.mock.calls[0];
    expect(batch.answers).toEqual([
      { questionId: "q1", selectedOptionIds: ["o1"], textAnswer: "ignored" },
    ]);
    // Nothing invented, nothing echoed: no grading field survives the whitelist.
    expect(JSON.stringify(batch)).not.toMatch(/points|isCorrect|score/);
  });

  it("drops a malformed payload instead of failing the submit", async () => {
    const formData = submitForm();
    formData.set("answersPayload", "{not json");

    await submitAttempt(null, formData);

    expect(saveAnswersDALMock).not.toHaveBeenCalled();
    expect(submitAttemptDALMock).toHaveBeenCalledTimes(1);
  });

  it("does not submit when the save failed for a real reason", async () => {
    saveAnswersDALMock.mockResolvedValue({
      success: false,
      kind: "error",
      code: null,
      message: "Your answer could not be saved.",
    });

    const result = await submitAttempt(
      null,
      submitForm({ answers: [{ questionId: "q3", textAnswer: "x" }] }),
    );

    expect(result.success).toBe(false);
    expect(submitAttemptDALMock).not.toHaveBeenCalled();
  });

  it("still submits when the save lost a conflict, because the attempt moved on", async () => {
    saveAnswersDALMock.mockResolvedValue({
      success: false,
      kind: "conflict",
      code: "ALREADY_SUBMITTED",
      message: "This attempt has already been submitted",
    });

    await submitAttempt(
      null,
      submitForm({ answers: [{ questionId: "q3", textAnswer: "x" }] }),
    );

    expect(submitAttemptDALMock).toHaveBeenCalledTimes(1);
  });

  it("forwards GRADING_UNAVAILABLE without a score", async () => {
    submitAttemptDALMock.mockResolvedValue({
      success: false,
      kind: "grading-unavailable",
      code: "GRADING_UNAVAILABLE",
      message: "Grading could not complete for this attempt.",
    });

    const result = await submitAttempt(null, submitForm());

    expect(result).toMatchObject({
      success: false,
      kind: "grading-unavailable",
      code: "GRADING_UNAVAILABLE",
    });
    expect(JSON.stringify(result)).not.toMatch(/score|percentage|awarded/);
  });

  it("revalidates the list and the runner after a successful submit", async () => {
    await submitAttempt(null, submitForm());

    expect(cache.revalidatePath).toHaveBeenCalledWith("/account/assessments");
    expect(cache.revalidatePath).toHaveBeenCalledWith(
      `/account/assessments/${VERSION_ID}`,
    );
  });
});

describe("startAttempt", () => {
  it("refuses a form without a version", async () => {
    const formData = new FormData();
    formData.set("versionId", " ");

    const result = await startAttempt(null, formData);

    expect(result.success).toBe(false);
    expect(startAttemptDALMock).not.toHaveBeenCalled();
  });

  it("starts the attempt, revalidates the list, and redirects to the runner", async () => {
    // Regression (Slice 11): Start used to return `{success, attemptId}` for a
    // client `router.push`. The action's own `revalidatePath` then re-rendered the
    // list, `AssessmentRow` swapped `StartAssessmentForm` for a `Resume` link, and
    // the component whose effect would have navigated was unmounted — so the
    // attempt existed but the student stayed on the list and had to click Resume.
    // The redirect is atomic with the action and cannot be unmounted.
    startAttemptDALMock.mockResolvedValue({
      success: true,
      message: "",
      attemptId: ATTEMPT_ID,
      created: true,
    });

    const formData = new FormData();
    formData.set("versionId", VERSION_ID);

    await expect(startAttempt(null, formData)).rejects.toThrow(REDIRECT_ERROR);
    expect(cache.revalidatePath).toHaveBeenCalledWith("/account/assessments");

    const { redirect } = await import("next/navigation");
    expect(redirect).toHaveBeenCalledWith(`/account/assessments/${VERSION_ID}`);
  });

  it("does not navigate when the attempt could not be started", async () => {
    startAttemptDALMock.mockResolvedValue({
      success: false,
      message: "This attempt could not be started.",
    });

    const formData = new FormData();
    formData.set("versionId", VERSION_ID);

    const result = await startAttempt(null, formData);

    expect(result.success).toBe(false);
    const { redirect } = await import("next/navigation");
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe("saveAnswersProgress", () => {
  it("returns the new revision and the conflict flag", async () => {
    saveAnswersDALMock.mockResolvedValue({
      success: true,
      message: "",
      saved: {
        revision: 9,
        conflict: true,
        savedAt: "2026-12-02T10:05:00.000Z",
        rejected: [],
      },
    });

    const result = await saveAnswersProgress({
      attemptId: ATTEMPT_ID,
      baseRevision: 8,
      answers: [{ questionId: "q1", selectedOptionIds: [] }],
    });

    expect(result).toMatchObject({
      success: true,
      revision: 9,
      conflict: true,
    });
  });

  it("refuses a request with no attempt or no revision before calling the API", async () => {
    expect(await saveAnswersProgress({ baseRevision: 4 })).toMatchObject({
      success: false,
    });
    expect(await saveAnswersProgress({ attemptId: ATTEMPT_ID })).toMatchObject({
      success: false,
    });

    expect(saveAnswersDALMock).not.toHaveBeenCalled();
  });
});
