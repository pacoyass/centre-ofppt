import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The attempts DAL and its DTOs — `api_contracts.md` § 6.
 *
 * The transport is replaced, not exercised: `api-client.test.js` owns the
 * envelope, the headers and the CSRF retry. What is unproven here is the DAL's
 * own policy — which DTO fields exist, what an unknown state becomes, and above
 * all **how a failure is classified**, because `GRADING_UNAVAILABLE` and
 * `ATTEMPT_EXPIRED` are the two failures the student must be told apart.
 */
vi.mock("server-only", () => ({}));

vi.mock("@/lib/actions", () => ({
  getCsrfConfig: () => ({ csrfToken: "csrf", cookieHeader: "ps-anon-id=abc" }),
}));

const { verifySessionMock, apiRequestMock, mutateRequestMock } = vi.hoisted(
  () => ({
    verifySessionMock: vi.fn(),
    apiRequestMock: vi.fn(),
    mutateRequestMock: vi.fn(),
  }),
);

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

import {
  getAssessmentContentDAL,
  getAttemptDAL,
  getStudentAssessmentsDAL,
  saveAnswersDAL,
  startAttemptDAL,
  submitAttemptDAL,
} from "@/data-access/attempts/dal";
import {
  mapToAssessmentContentDTO,
  mapToStudentAssessmentDTO,
  toAttemptFailure,
} from "@/data-access/attempts/dto";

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

const LIST_ROW = {
  assessmentId: "assessment-1",
  versionId: VERSION_ID,
  type: "EXAM",
  title: "Examen Réseaux",
  totalPoints: "40.00",
  durationMinutes: 90,
  openAt: "2026-12-02T09:00:00.000Z",
  closeAt: "2026-12-02T11:00:00.000Z",
  state: "AVAILABLE",
  attemptId: null,
  resultId: null,
  serverTime: "2026-12-02T10:00:00.000Z",
};

const CONTENT = {
  assessmentId: "assessment-1",
  versionId: VERSION_ID,
  type: "EXAM",
  title: "Examen Réseaux",
  description: null,
  instructions: "Répondez à tout.",
  durationMinutes: 90,
  totalPoints: "40.00",
  openAt: null,
  closeAt: null,
  state: "IN_PROGRESS",
  attemptId: ATTEMPT_ID,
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
      options: [
        { id: "o1", key: "A", label: "OSPF" },
        { id: "o2", key: "B", label: "RIP" },
      ],
    },
    {
      id: "q2",
      position: 2,
      type: "MULTIPLE_CHOICE",
      prompt: "Lesquels ?",
      points: "2.00",
      options: [
        { id: "o3", key: "A", label: "Un" },
        { id: "o4", key: "B", label: "Deux" },
      ],
    },
    {
      id: "q3",
      position: 3,
      type: "CISCO_CLI",
      prompt: "Configurez",
      points: "4.00",
      options: [],
    },
  ],
};

const ATTEMPT = {
  attempt: {
    id: ATTEMPT_ID,
    status: "IN_PROGRESS",
    revision: 7,
    startedAt: "2026-12-02T10:00:00.000Z",
    expiresAt: "2026-12-02T11:00:00.000Z",
    submittedAt: null,
    remainingSeconds: 600,
    serverTime: "2026-12-02T10:00:00.000Z",
    answers: [
      { questionId: "q1", selectedOptionIds: ["o2"], textAnswer: null },
      {
        questionId: "q3",
        selectedOptionIds: [],
        textAnswer: "interface Gi0/1",
      },
    ],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  verifySessionMock.mockResolvedValue({ isAuth: true, accessToken: "token" });
  apiRequestMock.mockResolvedValue(ok({ items: [LIST_ROW], total: 1 }));
});

describe("discovery reads", () => {
  it("maps the list and keeps the published decimal strings", async () => {
    const result = await getStudentAssessmentsDAL();

    expect(result.state).toBe("ok");
    expect(result.total).toBe(1);
    expect(result.items[0]).toMatchObject({
      versionId: VERSION_ID,
      state: "AVAILABLE",
      totalPoints: "40.00",
      attemptId: null,
    });
    expect(apiRequestMock).toHaveBeenCalledWith("/student/assessments", {
      accessToken: "token",
    });
  });

  it("answers unauthenticated without calling the API", async () => {
    verifySessionMock.mockResolvedValue({ isAuth: false, accessToken: null });

    const result = await getStudentAssessmentsDAL();

    expect(result.state).toBe("unauthenticated");
    expect(apiRequestMock).not.toHaveBeenCalled();
  });

  it("surfaces a failed list as an error rather than an empty one", async () => {
    apiRequestMock.mockResolvedValue(failure({ status: 500 }));

    const result = await getStudentAssessmentsDAL();

    expect(result.state).toBe("error");
    expect(result.items).toEqual([]);
    expect(result.message).toBe("Failed.");
  });

  it("turns a 404 on the content read into not-found", async () => {
    apiRequestMock.mockResolvedValue(
      failure({ status: 404, code: "NOT_FOUND" }),
    );

    const result = await getAssessmentContentDAL(VERSION_ID);

    expect(result.state).toBe("not-found");
    expect(result.content).toBeNull();
  });

  it("derives the answer shape of each question from its type", async () => {
    apiRequestMock.mockResolvedValue(ok(CONTENT));

    const result = await getAssessmentContentDAL(VERSION_ID);

    expect(result.state).toBe("ok");
    expect(result.content.questions[0]).toMatchObject({
      id: "q1",
      isChoice: true,
      singleOption: true,
    });
    expect(result.content.questions[1]).toMatchObject({
      id: "q2",
      isChoice: true,
      singleOption: false,
    });
    expect(result.content.questions[2]).toMatchObject({
      id: "q3",
      isChoice: false,
    });
  });

  it("maps one attempt with its stored answers and revision", async () => {
    apiRequestMock.mockResolvedValue(ok(ATTEMPT));

    const result = await getAttemptDAL(ATTEMPT_ID);

    expect(result.state).toBe("ok");
    expect(result.attempt).toMatchObject({
      attemptId: ATTEMPT_ID,
      status: "IN_PROGRESS",
      revision: 7,
    });
    expect(result.attempt.answers).toEqual([
      { questionId: "q1", selectedOptionIds: ["o2"], textAnswer: "" },
      {
        questionId: "q3",
        selectedOptionIds: [],
        textAnswer: "interface Gi0/1",
      },
    ]);
  });
});

describe("DTO hardening", () => {
  it("never carries an identifier it was not given", () => {
    const dto = mapToStudentAssessmentDTO({
      ...LIST_ROW,
      studentProfileId: "profile-secret",
      enrollmentId: "enrollment-secret",
    });

    expect(dto).not.toHaveProperty("studentProfileId");
    expect(dto).not.toHaveProperty("enrollmentId");
    expect(JSON.stringify(dto)).not.toContain("secret");
  });

  it("collapses an unknown state to CLOSED rather than trusting it", () => {
    const dto = mapToStudentAssessmentDTO({ ...LIST_ROW, state: "SOMETHING" });

    expect(dto.state).toBe("CLOSED");
  });

  it("drops a decimal that is not canonical instead of parsing it", () => {
    const dto = mapToAssessmentContentDTO({
      ...CONTENT,
      totalPoints: 40,
    });

    expect(dto.totalPoints).toBeNull();
  });

  it("drops an option that has no id", () => {
    const dto = mapToAssessmentContentDTO({
      ...CONTENT,
      questions: [
        {
          ...CONTENT.questions[0],
          options: [
            { key: "A", label: "no id" },
            { id: "o9", key: "B", label: "ok" },
          ],
        },
      ],
    });

    expect(dto.questions[0].options).toEqual([
      { id: "o9", key: "B", label: "ok" },
    ]);
  });
});

describe("failure classification", () => {
  it("reads GRADING_UNAVAILABLE as its own kind, not as a conflict", () => {
    const failure = toAttemptFailure({
      status: 503,
      code: "GRADING_UNAVAILABLE",
      message: "Grading could not complete.",
    });

    expect(failure.kind).toBe("grading-unavailable");
    // The server's own sentence is kept verbatim.
    expect(failure.message).toBe("Grading could not complete.");
  });

  it("classifies every expired or already-final attempt as a conflict", () => {
    for (const code of [
      "ATTEMPT_EXPIRED",
      "ALREADY_SUBMITTED",
      "ATTEMPT_NOT_SUBMITTABLE",
      "ATTEMPT_SUBMIT_RACE",
    ]) {
      expect(toAttemptFailure({ status: 409, code }).kind).toBe("conflict");
    }
  });

  it("classifies 401, 404 and 429", () => {
    expect(toAttemptFailure({ status: 401 }).kind).toBe("unauthenticated");
    expect(toAttemptFailure({ status: 404 }).kind).toBe("not-found");
    expect(toAttemptFailure({ status: 429 }).kind).toBe("rate-limited");
  });
});

describe("write transports", () => {
  it("starts an attempt and reports whether it was created", async () => {
    mutateRequestMock.mockResolvedValue({
      success: true,
      message: "",
      status: 201,
      data: { attempt: { id: ATTEMPT_ID } },
    });

    const result = await startAttemptDAL(VERSION_ID);

    expect(result).toMatchObject({
      success: true,
      attemptId: ATTEMPT_ID,
      created: true,
    });
    expect(mutateRequestMock).toHaveBeenCalledWith("/attempts", "POST", {
      assessmentVersionId: VERSION_ID,
    });
  });

  it("reports a refused start with its code", async () => {
    mutateRequestMock.mockResolvedValue({
      success: false,
      message: "This assessment is not available",
      status: 403,
      code: "ASSESSMENT_NOT_AVAILABLE",
    });

    const result = await startAttemptDAL(VERSION_ID);

    expect(result.success).toBe(false);
    expect(result.kind).toBe("error");
    expect(result.code).toBe("ASSESSMENT_NOT_AVAILABLE");
  });

  it("saves a batch and returns the new revision and conflict flag", async () => {
    mutateRequestMock.mockResolvedValue({
      success: true,
      message: "",
      status: 200,
      data: {
        revision: 8,
        savedAt: "2026-12-02T10:05:00.000Z",
        expiresAt: "2026-12-02T11:00:00.000Z",
        conflict: true,
        rejected: [],
      },
    });

    const result = await saveAnswersDAL(ATTEMPT_ID, {
      baseRevision: 7,
      answers: [{ questionId: "q1", selectedOptionIds: ["o1"] }],
    });

    expect(result.saved).toMatchObject({ revision: 8, conflict: true });
    expect(mutateRequestMock).toHaveBeenCalledWith(
      `/attempts/${ATTEMPT_ID}/answers`,
      "POST",
      {
        baseRevision: 7,
        answers: [{ questionId: "q1", selectedOptionIds: ["o1"] }],
      },
    );
  });

  it("submits and keeps an unpublished result null", async () => {
    mutateRequestMock.mockResolvedValue({
      success: true,
      message: "",
      status: 200,
      data: {
        attemptId: ATTEMPT_ID,
        status: "GRADED",
        submittedAt: "2026-12-02T10:30:00.000Z",
        alreadySubmitted: false,
        result: null,
      },
    });

    const result = await submitAttemptDAL(ATTEMPT_ID);

    expect(result.success).toBe(true);
    expect(result.submitted.result).toBeNull();
    expect(mutateRequestMock).toHaveBeenCalledWith(
      `/attempts/${ATTEMPT_ID}/submit`,
      "POST",
      { confirm: true },
    );
  });

  it("maps a published result when the contract sends one", async () => {
    mutateRequestMock.mockResolvedValue({
      success: true,
      message: "",
      status: 200,
      data: {
        attemptId: ATTEMPT_ID,
        status: "GRADED",
        submittedAt: "2026-12-02T10:30:00.000Z",
        alreadySubmitted: true,
        result: {
          score: "31.50",
          maxScore: "40.00",
          percentage: "78.75",
          published: true,
        },
      },
    });

    const result = await submitAttemptDAL(ATTEMPT_ID);

    expect(result.submitted).toMatchObject({
      alreadySubmitted: true,
      result: {
        score: "31.50",
        maxScore: "40.00",
        percentage: "78.75",
        published: true,
      },
    });
  });

  it("classifies a refused submit without inventing a score", async () => {
    mutateRequestMock.mockResolvedValue({
      success: false,
      message: "Grading could not complete for this attempt.",
      status: 503,
      code: "GRADING_UNAVAILABLE",
    });

    const result = await submitAttemptDAL(ATTEMPT_ID);

    expect(result.success).toBe(false);
    expect(result.kind).toBe("grading-unavailable");
    expect(JSON.stringify(result)).not.toMatch(/score|awarded|percentage/);
  });
});
