import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The appeals DAL, its DTOs and the two actions — `api_contracts.md` § 8.
 *
 * The transport is replaced: what is under test is this layer's policy — the
 * allow-list on both payloads, that `APPEAL_WINDOW_CLOSED` and
 * `APPEAL_ALREADY_OPEN` are classified as their own kinds rather than as generic
 * refusals, that the decision form's `adjustments` survive the whitelist, and that
 * a rejection cannot smuggle a score change.
 */
vi.mock("server-only", () => ({}));

vi.mock("@/lib/actions", () => ({
  getCsrfConfig: () => ({ csrfToken: "csrf", cookieHeader: "ps-anon-id=abc" }),
}));

const { verifySessionMock, apiRequestMock, mutateRequestMock, revalidateMock } =
  vi.hoisted(() => ({
    verifySessionMock: vi.fn(),
    apiRequestMock: vi.fn(),
    mutateRequestMock: vi.fn(),
    revalidateMock: vi.fn(),
  }));

vi.mock("@/data-access/auth/dal", () => ({
  verifySession: verifySessionMock,
}));

vi.mock("@/data-access/api-client", async (importOriginal) => {
  const actual = await importOriginal();

  return { ...actual, apiRequest: apiRequestMock };
});

vi.mock("@/data-access/request", () => ({
  mutateRequest: mutateRequestMock,
}));

vi.mock("next/cache", () => ({ revalidatePath: revalidateMock }));

import { createAppeal, decideAppeal } from "@/actions/appeals";
import {
  createAppealDAL,
  decideAppealDAL,
  getAppealDAL,
  getAppealsDAL,
} from "@/data-access/appeals/dal";
import { mapToAppealDTO, toAppealFailure } from "@/data-access/appeals/dto";

const ATTEMPT_ID = "attempt-1";
const APPEAL_ID = "appeal-1";
const ANSWER_ID = "answer-1";

const ok = (data) => ({
  ok: true,
  status: 200,
  data,
  message: null,
  error: null,
});

const failure = ({ status = 400, code = null, message = "Failed." } = {}) => ({
  ok: false,
  status,
  data: null,
  message,
  error: {
    status,
    code,
    message,
    errors: [],
    requestId: null,
    retryAfter: null,
  },
});

const APPEAL = {
  appealId: APPEAL_ID,
  attemptId: ATTEMPT_ID,
  scope: "QUESTION",
  status: "SUBMITTED",
  answerId: ANSWER_ID,
  question: { id: "q1", position: 1, prompt: "Configurez" },
  studentMessage: "Selon le cours, cette commande est correcte.",
  decisionMessage: null,
  decidedAt: null,
  createdAt: "2026-12-03T09:00:00.000Z",
  resolutionGradeHistoryId: null,
  version: {
    id: "version-1",
    assessmentId: "assessment-1",
    title: "Examen Réseaux",
    versionNumber: 1,
  },
  student: { id: "s1", firstName: "Amine", lastName: "El Idrissi" },
  thread: [],
  actions: { canDecide: false, canWithdraw: false },
};

beforeEach(() => {
  vi.clearAllMocks();
  verifySessionMock.mockResolvedValue({ isAuth: true, accessToken: "token" });
  apiRequestMock.mockResolvedValue(
    ok({ items: [], total: 0, page: 1, limit: 20, totalPages: 0 }),
  );
});

describe("reads", () => {
  it("maps one appeal with its version, question and actions", async () => {
    apiRequestMock.mockResolvedValue(ok(APPEAL));

    const result = await getAppealDAL(APPEAL_ID);

    expect(result.state).toBe("ok");
    expect(result.appeal).toMatchObject({
      appealId: APPEAL_ID,
      status: "SUBMITTED",
      scope: "QUESTION",
      answerId: ANSWER_ID,
    });
    expect(result.appeal.version).toMatchObject({
      assessmentId: "assessment-1",
      title: "Examen Réseaux",
    });
    expect(result.appeal.actions).toEqual({
      canDecide: false,
      canWithdraw: false,
    });
  });

  it("answers not-found for a 404 rather than an empty appeal", async () => {
    apiRequestMock.mockResolvedValue(
      failure({ status: 404, code: "NOT_FOUND" }),
    );

    const result = await getAppealDAL(APPEAL_ID);

    expect(result.state).toBe("not-found");
    expect(result.appeal).toBeNull();
  });

  it("lists appeals with a student name only when the server sent one", async () => {
    apiRequestMock.mockResolvedValue(
      ok({
        items: [
          {
            appealId: APPEAL_ID,
            attemptId: ATTEMPT_ID,
            scope: "OVERALL",
            status: "SUBMITTED",
            assessmentTitle: "Examen",
            versionId: "version-1",
            student: null,
            createdAt: "2026-12-03T09:00:00.000Z",
            decidedAt: null,
          },
        ],
        total: 1,
      }),
    );

    const result = await getAppealsDAL();

    expect(result.state).toBe("ok");
    expect(result.items[0].student).toBeNull();
    expect(result.total).toBe(1);
  });
});

describe("DTO hardening", () => {
  it("drops fields the contract does not name", () => {
    const dto = mapToAppealDTO({
      ...APPEAL,
      decidedByUserId: "teacher-secret",
    });

    expect(JSON.stringify(dto)).not.toContain("secret");
    expect(dto).not.toHaveProperty("decidedByUserId");
  });

  it("classifies a closed window and a duplicate as their own kinds", () => {
    expect(
      toAppealFailure({ status: 403, code: "APPEAL_WINDOW_CLOSED" }).kind,
    ).toBe("forbidden");
    expect(
      toAppealFailure({ status: 409, code: "APPEAL_ALREADY_OPEN" }).code,
    ).toBe("APPEAL_ALREADY_OPEN");
    expect(
      toAppealFailure({ status: 400, code: "VALIDATION_FAILED" }).kind,
    ).toBe("validation");
  });
});

describe("createAppealDAL", () => {
  it("posts a question appeal with the answer id", async () => {
    mutateRequestMock.mockResolvedValue({
      success: true,
      message: "",
      status: 201,
      data: { appeal: APPEAL },
    });

    const result = await createAppealDAL({
      attemptId: ATTEMPT_ID,
      scope: "QUESTION",
      answerId: ANSWER_ID,
      message: "Selon le cours, cette commande est correcte.",
    });

    expect(result.success).toBe(true);
    expect(mutateRequestMock).toHaveBeenCalledWith("/appeals", "POST", {
      attemptId: ATTEMPT_ID,
      scope: "QUESTION",
      answerId: ANSWER_ID,
      message: "Selon le cours, cette commande est correcte.",
    });
  });

  it("never sends an answer id for an overall appeal", async () => {
    mutateRequestMock.mockResolvedValue({
      success: true,
      message: "",
      status: 201,
      data: { appeal: { ...APPEAL, scope: "OVERALL", answerId: null } },
    });

    await createAppealDAL({
      attemptId: ATTEMPT_ID,
      scope: "OVERALL",
      answerId: ANSWER_ID,
      message: "Selon le cours, cette commande est correcte.",
    });

    expect(mutateRequestMock.mock.calls[0][2]).not.toHaveProperty("answerId");
  });

  it("returns the refusal's own code, not just a message", async () => {
    mutateRequestMock.mockResolvedValue({
      success: false,
      message: "The appeal window for this result is closed",
      status: 403,
      code: "APPEAL_WINDOW_CLOSED",
    });

    const result = await createAppealDAL({
      attemptId: ATTEMPT_ID,
      scope: "OVERALL",
      message: "Selon le cours, cette commande est correcte.",
    });

    expect(result.success).toBe(false);
    expect(result.code).toBe("APPEAL_WINDOW_CLOSED");
    expect(result.kind).toBe("forbidden");
  });
});

describe("decideAppealDAL", () => {
  it("posts a decision with its adjustments and returns the outcome", async () => {
    mutateRequestMock.mockResolvedValue({
      success: true,
      message: "",
      status: 200,
      data: {
        appeal: { ...APPEAL, status: "ACCEPTED" },
        scoreChanged: true,
        previousScore: "31.50",
        newScore: "35.50",
        gradeHistoryId: "history-1",
      },
    });

    const result = await decideAppealDAL(APPEAL_ID, {
      status: "ACCEPTED",
      decisionMessage: "Commande équivalente acceptée.",
      adjustments: [{ answerId: ANSWER_ID, awardedPoints: "4.00" }],
    });

    expect(result.outcome).toMatchObject({
      scoreChanged: true,
      previousScore: "31.50",
      newScore: "35.50",
      gradeHistoryId: "history-1",
    });
    expect(mutateRequestMock).toHaveBeenCalledWith(
      `/appeals/${APPEAL_ID}`,
      "PATCH",
      {
        status: "ACCEPTED",
        decisionMessage: "Commande équivalente acceptée.",
        adjustments: [{ answerId: ANSWER_ID, awardedPoints: "4.00" }],
      },
    );
  });

  it("omits adjustments when there are none", async () => {
    mutateRequestMock.mockResolvedValue({
      success: true,
      message: "",
      status: 200,
      data: {
        appeal: { ...APPEAL, status: "REJECTED" },
        scoreChanged: false,
        previousScore: null,
        newScore: null,
        gradeHistoryId: null,
      },
    });

    await decideAppealDAL(APPEAL_ID, {
      status: "REJECTED",
      decisionMessage: "Non accepté.",
    });

    expect(mutateRequestMock.mock.calls[0][2]).not.toHaveProperty(
      "adjustments",
    );
  });
});

describe("createAppeal action", () => {
  function form(overrides = {}) {
    const formData = new FormData();
    formData.set("attemptId", overrides.attemptId ?? ATTEMPT_ID);
    formData.set("scope", overrides.scope ?? "OVERALL");
    formData.set(
      "message",
      overrides.message ?? "Selon le cours, cette commande est correcte.",
    );
    if (overrides.answerId) formData.set("answerId", overrides.answerId);
    return formData;
  }

  it("refuses a question appeal without choosing a question", async () => {
    const result = await createAppeal(null, form({ scope: "QUESTION" }));

    expect(result.success).toBe(false);
    expect(mutateRequestMock).not.toHaveBeenCalled();
  });

  it("refuses a message under 20 characters before calling the API", async () => {
    const result = await createAppeal(null, form({ message: "trop court" }));

    expect(result.success).toBe(false);
    expect(mutateRequestMock).not.toHaveBeenCalled();
  });

  it("files the appeal and revalidates the result page", async () => {
    mutateRequestMock.mockResolvedValue({
      success: true,
      message: "",
      status: 201,
      data: { appeal: APPEAL },
    });

    const result = await createAppeal(null, form());

    expect(result).toMatchObject({ success: true, appealId: APPEAL_ID });
    expect(revalidateMock).toHaveBeenCalledWith(
      `/account/results/${ATTEMPT_ID}`,
    );
  });

  it("surfaces a closed window as a refusal with its code", async () => {
    mutateRequestMock.mockResolvedValue({
      success: false,
      message: "The appeal window for this result is closed",
      status: 403,
      code: "APPEAL_WINDOW_CLOSED",
    });

    const result = await createAppeal(null, form());

    expect(result).toMatchObject({
      success: false,
      code: "APPEAL_WINDOW_CLOSED",
    });
  });
});

describe("decideAppeal action", () => {
  function form(overrides = {}) {
    const formData = new FormData();
    formData.set("appealId", overrides.appealId ?? APPEAL_ID);
    formData.set("status", overrides.status ?? "REJECTED");
    formData.set(
      "decisionMessage",
      overrides.decisionMessage ?? "Non accepté.",
    );
    if (overrides.adjustments) {
      formData.set("adjustments", JSON.stringify(overrides.adjustments));
    }
    return formData;
  }

  it("requires a decision message", async () => {
    const result = await decideAppeal(null, form({ decisionMessage: " " }));

    expect(result.success).toBe(false);
    expect(mutateRequestMock).not.toHaveBeenCalled();
  });

  it("refuses a rejection that carries a score change", async () => {
    const result = await decideAppeal(
      null,
      form({ adjustments: [{ answerId: ANSWER_ID, awardedPoints: "4.00" }] }),
    );

    expect(result.success).toBe(false);
    expect(mutateRequestMock).not.toHaveBeenCalled();
  });

  it("whitelists the adjustments it forwards", async () => {
    mutateRequestMock.mockResolvedValue({
      success: true,
      message: "",
      status: 200,
      data: {
        appeal: { ...APPEAL, status: "ACCEPTED" },
        scoreChanged: false,
        previousScore: "31.50",
        newScore: "31.50",
        gradeHistoryId: null,
      },
    });

    await decideAppeal(
      null,
      form({
        status: "ACCEPTED",
        adjustments: [
          {
            answerId: ANSWER_ID,
            awardedPoints: "4.00",
            reason: "Commande équivalente",
            score: 99,
          },
          { answerId: "", awardedPoints: "1.00" },
        ],
      }),
    );

    const body = mutateRequestMock.mock.calls[0][2];
    expect(body.adjustments).toEqual([
      {
        answerId: ANSWER_ID,
        awardedPoints: "4.00",
        reason: "Commande équivalente",
      },
    ]);
    expect(JSON.stringify(body)).not.toMatch(/score/);
  });

  it("says whether the score changed", async () => {
    mutateRequestMock.mockResolvedValue({
      success: true,
      message: "",
      status: 200,
      data: {
        appeal: { ...APPEAL, status: "ACCEPTED" },
        scoreChanged: true,
        previousScore: "31.50",
        newScore: "35.50",
        gradeHistoryId: "history-1",
      },
    });

    const result = await decideAppeal(null, form({ status: "ACCEPTED" }));

    expect(result.success).toBe(true);
    expect(result.scoreChanged).toBe(true);
    expect(result.message).toMatch(/31\.50 to 35\.50/);
  });
});
