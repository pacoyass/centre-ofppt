import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The results DAL, its DTOs and the publication action — `api_contracts.md` § 7.
 *
 * The transport is replaced: what is under test is this layer's policy — which
 * fields survive the allow-list, that an unpublished student result becomes the
 * `not-published` **state** rather than an error or a partial score, and that
 * publication reports "nothing left to publish" instead of failing on a repeat.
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

import { publishResults } from "@/actions/results";
import {
  getStudentResultDAL,
  getStudentResultsDAL,
  getSubmissionDAL,
  getSubmissionsDAL,
  publishResultsDAL,
} from "@/data-access/results/dal";
import {
  mapToPublishOutcomeDTO,
  mapToStudentResultDTO,
  mapToSubmissionRowDTO,
  toResultFailure,
} from "@/data-access/results/dto";

const ASSESSMENT_ID = "assessment-1";
const VERSION_ID = "version-1";
const ATTEMPT_ID = "attempt-1";

const ok = (data, status = 200) => ({
  ok: true,
  status,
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

const SUBMISSION_ROW = {
  attemptId: ATTEMPT_ID,
  student: { id: "s1", firstName: "Amine", lastName: "El Idrissi" },
  status: "GRADED",
  submittedAt: "2026-12-02T10:30:00.000Z",
  versionId: VERSION_ID,
  versionNumber: 1,
  score: "31.50",
  maxScore: "40.00",
  percentage: "78.75",
  publishedAt: null,
  resultRevision: 1,
};

const REVIEW = {
  submission: {
    attemptId: ATTEMPT_ID,
    status: "GRADED",
    submittedAt: "2026-12-02T10:30:00.000Z",
    student: { id: "s1", firstName: "Amine", lastName: "El Idrissi" },
    version: {
      id: VERSION_ID,
      title: "Examen Réseaux",
      versionNumber: 1,
      totalPoints: "40.00",
    },
    result: {
      resultId: "r1",
      score: "31.50",
      maxScore: "40.00",
      percentage: "78.75",
      revision: 1,
      publishedAt: null,
    },
    questions: [
      {
        questionId: "q1",
        position: 1,
        type: "MULTIPLE_CHOICE",
        prompt: "Quels protocoles ?",
        points: "4.00",
        textAnswer: null,
        selectedOptionIds: ["o1"],
        options: [
          { id: "o1", key: "A", label: "OSPF", isCorrect: true },
          { id: "o2", key: "B", label: "RIP", isCorrect: false },
        ],
        awarded: "2.67",
        maxPoints: "4.00",
        gradingStrategy: "MULTIPLE_CHOICE_V1",
        breakdown: [{ ruleId: "COVER_PARTIAL", points: 2.67 }],
      },
    ],
    history: [],
  },
};

const PUBLISHED_RESULT = {
  result: {
    attemptId: ATTEMPT_ID,
    status: "GRADED",
    submittedAt: "2026-12-02T10:30:00.000Z",
    version: {
      id: VERSION_ID,
      title: "Examen Réseaux",
      versionNumber: 1,
      totalPoints: "40.00",
    },
    result: {
      resultId: "r1",
      score: "31.50",
      maxScore: "40.00",
      percentage: "78.75",
      revision: 1,
      publishedAt: "2026-12-02T11:00:00.000Z",
    },
    questions: [
      {
        questionId: "q1",
        position: 1,
        type: "MULTIPLE_CHOICE",
        prompt: "Quels protocoles ?",
        points: "4.00",
        textAnswer: null,
        selectedOptionIds: ["o1"],
        correctOptionIds: ["o1"],
        options: [
          { id: "o1", key: "A", label: "OSPF", isCorrect: true },
          { id: "o2", key: "B", label: "RIP", isCorrect: false },
        ],
        awarded: "2.67",
        maxPoints: "4.00",
        breakdown: [{ ruleId: "COVER_PARTIAL", points: 2.67 }],
        gradingStrategy: "MULTIPLE_CHOICE_V1",
      },
    ],
    history: [],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  verifySessionMock.mockResolvedValue({ isAuth: true, accessToken: "token" });
  apiRequestMock.mockResolvedValue(
    ok({
      items: [SUBMISSION_ROW],
      total: 1,
      page: 1,
      limit: 20,
      totalPages: 1,
    }),
  );
});

describe("teacher reads", () => {
  it("maps the submission list and marks publication per row", async () => {
    const result = await getSubmissionsDAL(ASSESSMENT_ID, { status: "GRADED" });

    expect(result.state).toBe("ok");
    expect(result.page.items[0]).toMatchObject({
      attemptId: ATTEMPT_ID,
      versionId: VERSION_ID,
      score: "31.50",
      published: false,
    });
    expect(apiRequestMock).toHaveBeenCalledWith(
      `/assessments/${ASSESSMENT_ID}/submissions?status=GRADED`,
      { accessToken: "token" },
    );
  });

  it("turns a 404 into not-found, not into an empty list", async () => {
    apiRequestMock.mockResolvedValue(
      failure({ status: 404, code: "NOT_FOUND" }),
    );

    const result = await getSubmissionsDAL(ASSESSMENT_ID);

    expect(result.state).toBe("not-found");
    expect(result.page.items).toEqual([]);
  });

  it("maps one reviewed submission with its award, key and breakdown", async () => {
    apiRequestMock.mockResolvedValue(ok(REVIEW));

    const result = await getSubmissionDAL(ASSESSMENT_ID, ATTEMPT_ID);

    expect(result.state).toBe("ok");
    expect(result.submission.questions[0]).toMatchObject({
      questionId: "q1",
      awarded: "2.67",
      maxPoints: "4.00",
      selectedOptionIds: ["o1"],
      gradingStrategy: "MULTIPLE_CHOICE_V1",
    });
    expect(result.submission.questions[0].options[0]).toMatchObject({
      id: "o1",
      isCorrect: true,
    });
    expect(result.submission.result).toMatchObject({
      score: "31.50",
      publishedAt: null,
    });
  });
});

describe("publication", () => {
  it("reports how many results became visible", async () => {
    mutateRequestMock.mockResolvedValue({
      success: true,
      message: "",
      status: 200,
      data: {
        published: 18,
        skipped: 2,
        publishedAt: "2026-12-02T11:00:00.000Z",
      },
    });

    const result = await publishResultsDAL(ASSESSMENT_ID, VERSION_ID);

    expect(result.success).toBe(true);
    expect(result.outcome).toMatchObject({ published: 18, skipped: 2 });
    expect(mutateRequestMock).toHaveBeenCalledWith(
      `/assessments/${ASSESSMENT_ID}/versions/${VERSION_ID}/publish-results`,
      "POST",
      {},
    );
  });

  it("classifies a refusal instead of claiming success", async () => {
    mutateRequestMock.mockResolvedValue({
      success: false,
      message: "Results for this version are published automatically",
      status: 409,
      code: null,
    });

    const result = await publishResultsDAL(ASSESSMENT_ID, VERSION_ID);

    expect(result.success).toBe(false);
    expect(result.kind).toBe("conflict");
  });
});

describe("student reads", () => {
  it("lists only what the API already filtered to published rows", async () => {
    apiRequestMock.mockResolvedValue(
      ok({
        items: [
          {
            resultId: "r1",
            attemptId: ATTEMPT_ID,
            assessmentTitle: "Examen Réseaux",
            versionId: VERSION_ID,
            status: "GRADED",
            submittedAt: "2026-12-02T10:30:00.000Z",
            score: "31.50",
            maxScore: "40.00",
            percentage: "78.75",
            publishedAt: "2026-12-02T11:00:00.000Z",
            revision: 1,
          },
        ],
        total: 1,
      }),
    );

    const result = await getStudentResultsDAL();

    expect(result.state).toBe("ok");
    expect(result.items[0]).toMatchObject({
      resultId: "r1",
      score: "31.50",
      publishedAt: "2026-12-02T11:00:00.000Z",
    });
  });

  it("maps a published result with the award and the key", async () => {
    apiRequestMock.mockResolvedValue(ok(PUBLISHED_RESULT));

    const result = await getStudentResultDAL(ATTEMPT_ID);

    expect(result.state).toBe("ok");
    expect(result.result.result).toMatchObject({
      score: "31.50",
      percentage: "78.75",
      publishedAt: "2026-12-02T11:00:00.000Z",
    });
    expect(result.result.questions[0]).toMatchObject({
      awarded: "2.67",
      correctOptionIds: ["o1"],
    });
  });

  it("renders an unpublished result as a state, with no result object at all", async () => {
    apiRequestMock.mockResolvedValue(
      failure({
        status: 403,
        code: "RESULT_NOT_PUBLISHED",
        message: "This result has not been published yet",
      }),
    );

    const result = await getStudentResultDAL(ATTEMPT_ID);

    expect(result.state).toBe("not-published");
    // The DTO is never built on this path: there is nothing to leak.
    expect(result.result).toBeNull();
    expect(JSON.stringify(result)).not.toMatch(/31\.50|78\.75|score/);
  });
});

describe("DTO hardening", () => {
  it("drops a decimal that is not the canonical form", () => {
    const row = mapToSubmissionRowDTO({ ...SUBMISSION_ROW, score: 31.5 });

    expect(row.score).toBeNull();
    expect(row.percentage).toBe("78.75");
  });

  it("does not carry fields the contract does not name", () => {
    const dto = mapToStudentResultDTO({
      ...PUBLISHED_RESULT.result,
      teacherId: "teacher-secret",
      enrollmentId: "enrollment-secret",
    });

    expect(JSON.stringify(dto)).not.toContain("secret");
    expect(dto).not.toHaveProperty("teacherId");
  });

  it("maps the publication outcome without inventing counts", () => {
    expect(mapToPublishOutcomeDTO(undefined)).toEqual({
      published: 0,
      skipped: 0,
      publishedAt: null,
    });
  });

  it("separates not-published from forbidden", () => {
    expect(
      toResultFailure({ status: 403, code: "RESULT_NOT_PUBLISHED" }).kind,
    ).toBe("not-published");
    expect(toResultFailure({ status: 403, code: null }).kind).toBe("forbidden");
  });
});

describe("publishResults action", () => {
  function form(overrides = {}) {
    const formData = new FormData();
    formData.set("assessmentId", overrides.assessmentId ?? ASSESSMENT_ID);
    formData.set("versionId", overrides.versionId ?? VERSION_ID);
    return formData;
  }

  it("refuses a form without a version before calling the API", async () => {
    const result = await publishResults(null, form({ versionId: "" }));

    expect(result.success).toBe(false);
    expect(mutateRequestMock).not.toHaveBeenCalled();
  });

  it("reports the count and revalidates the review pages", async () => {
    mutateRequestMock.mockResolvedValue({
      success: true,
      message: "",
      status: 200,
      data: {
        published: 3,
        skipped: 0,
        publishedAt: "2026-12-02T11:00:00.000Z",
      },
    });

    const result = await publishResults(null, form());

    expect(result).toMatchObject({ success: true, published: 3 });
    expect(revalidateMock).toHaveBeenCalledWith(
      `/teacher/assessments/${ASSESSMENT_ID}/submissions`,
    );
  });

  it("says nothing was left to publish instead of failing a repeat", async () => {
    mutateRequestMock.mockResolvedValue({
      success: true,
      message: "",
      status: 200,
      data: { published: 0, skipped: 12, publishedAt: null },
    });

    const result = await publishResults(null, form());

    expect(result.success).toBe(true);
    expect(result.message).toMatch(/nothing left to publish/i);
  });
});
