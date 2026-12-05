import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The dashboard DAL and its DTO — `api_contracts.md` § 9.
 *
 * The transport is replaced: what is under test is this layer's policy — the
 * allow-list, the two number shapes § 9 publishes, that `null` (BR-10.6) is never
 * turned into `0`, and that a failed read is a **state**, not an empty dashboard
 * a page would render as "you have nothing".
 */
vi.mock("server-only", () => ({}));

vi.mock("@/lib/actions", () => ({
  getCsrfConfig: () => ({ csrfToken: "csrf", cookieHeader: "ps-anon-id=abc" }),
}));

const { verifySessionMock, apiRequestMock } = vi.hoisted(() => ({
  verifySessionMock: vi.fn(),
  apiRequestMock: vi.fn(),
}));

vi.mock("@/data-access/auth/dal", () => ({
  verifySession: verifySessionMock,
}));

vi.mock("@/data-access/api-client", async (importOriginal) => {
  const actual = await importOriginal();

  return { ...actual, apiRequest: apiRequestMock };
});

import {
  DASHBOARD_READ_STATE,
  getTeacherDashboardDAL,
} from "@/data-access/dashboard/dal";
import { mapToTeacherDashboardDTO } from "@/data-access/dashboard/dto";

const ok = (data) => ({
  ok: true,
  status: 200,
  data,
  message: null,
  error: null,
});

const failure = ({ status = 500, message = "Failed." } = {}) => ({
  ok: false,
  status,
  data: null,
  message,
  error: {
    status,
    code: null,
    message,
    errors: [],
    requestId: null,
    retryAfter: null,
  },
});

const WIRE = {
  totals: {
    classes: 2,
    students: 3,
    exercises: 22,
    exams: 6,
    draftAssessments: 3,
    pendingAppeals: 4,
    ungradedAttempts: 0,
  },
  classes: [
    {
      id: "class-1",
      name: "SIO 1A",
      students: 2,
      gradedAttempts: 40,
      averagePercentage: 74.2,
    },
    {
      id: "class-2",
      name: "SIO 1B",
      students: 1,
      gradedAttempts: 0,
      averagePercentage: null,
    },
  ],
  recentSubmissions: [
    {
      attemptId: "attempt-1",
      studentName: "Youssef El Amrani",
      assessmentTitle: "Examen Réseaux",
      submittedAt: "2026-12-03T09:00:00.000Z",
      score: "31.50",
      maxScore: "40.00",
      percentage: 78.75,
      published: false,
    },
  ],
  pendingAppeals: [
    {
      appealId: "appeal-1",
      studentName: "Amine El Idrissi",
      assessmentTitle: "Examen Réseaux",
      scope: "QUESTION",
      createdAt: "2026-12-02T08:00:00.000Z",
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  verifySessionMock.mockResolvedValue({ isAuth: true, accessToken: "token" });
  apiRequestMock.mockResolvedValue(ok(WIRE));
});

describe("getTeacherDashboardDAL", () => {
  it("reads the teacher endpoint with the session's token and no parameters", async () => {
    const result = await getTeacherDashboardDAL();

    expect(result.state).toBe(DASHBOARD_READ_STATE.OK);
    expect(apiRequestMock).toHaveBeenCalledWith("/dashboard/teacher", {
      accessToken: "token",
    });
  });

  it("answers unauthenticated without calling the API", async () => {
    verifySessionMock.mockResolvedValue({ isAuth: false, accessToken: null });

    const result = await getTeacherDashboardDAL();

    expect(result.state).toBe(DASHBOARD_READ_STATE.UNAUTHENTICATED);
    expect(apiRequestMock).not.toHaveBeenCalled();
  });

  it("reports a failed read as an error, not as an empty dashboard", async () => {
    apiRequestMock.mockResolvedValue(failure({ message: "Backend down." }));

    const result = await getTeacherDashboardDAL();

    expect(result.state).toBe(DASHBOARD_READ_STATE.ERROR);
    expect(result.message).toBe("Backend down.");
    // The empty payload is a fallback for destructuring, never a claim.
    expect(result.dashboard.totals.classes).toBe(0);
  });

  it("reports a payload it cannot read instead of rendering zeroes", async () => {
    apiRequestMock.mockResolvedValue(ok({ nope: true }));

    const result = await getTeacherDashboardDAL();

    expect(result.state).toBe(DASHBOARD_READ_STATE.ERROR);
  });
});

describe("mapToTeacherDashboardDTO", () => {
  it("keeps the two number shapes § 9 publishes", () => {
    const dto = mapToTeacherDashboardDTO(WIRE);

    // An aggregate average is a number, rounded to 1 dp by the backend.
    expect(dto.classes[0].averagePercentage).toBe(74.2);
    // A stored score is a canonical 2-dp string.
    expect(dto.recentSubmissions[0].score).toBe("31.50");
    expect(dto.recentSubmissions[0].maxScore).toBe("40.00");
    // A stored percentage in the row is a number, as § 9 shows.
    expect(dto.recentSubmissions[0].percentage).toBe(78.75);
  });

  it("keeps null as null so a class with nothing to average reads —", () => {
    const dto = mapToTeacherDashboardDTO(WIRE);

    expect(dto.classes[1].averagePercentage).toBeNull();
    expect(dto.classes[1].averagePercentage).not.toBe(0);
  });

  it("keeps a real zero as zero, not as an empty state", () => {
    const dto = mapToTeacherDashboardDTO({
      ...WIRE,
      classes: [{ ...WIRE.classes[1], averagePercentage: 0 }],
    });

    expect(dto.classes[0].averagePercentage).toBe(0);
  });

  it("never invents a score for an ungraded submission", () => {
    const dto = mapToTeacherDashboardDTO({
      ...WIRE,
      recentSubmissions: [
        {
          attemptId: "attempt-2",
          studentName: "Salma Benali",
          assessmentTitle: "Exercice VLAN",
          submittedAt: "2026-12-03T09:30:00.000Z",
          score: null,
          maxScore: null,
          percentage: null,
          published: false,
        },
      ],
    });

    expect(dto.recentSubmissions[0]).toMatchObject({
      score: null,
      percentage: null,
      published: false,
    });
  });

  it("drops a decimal that is not canonical rather than parsing it", () => {
    const dto = mapToTeacherDashboardDTO({
      ...WIRE,
      recentSubmissions: [{ ...WIRE.recentSubmissions[0], score: 31.5 }],
    });

    expect(dto.recentSubmissions[0].score).toBeNull();
  });

  it("carries no field the contract does not name", () => {
    const dto = mapToTeacherDashboardDTO({
      ...WIRE,
      teacherId: "teacher-secret",
      classes: [{ ...WIRE.classes[0], teacherId: "teacher-secret" }],
    });

    expect(JSON.stringify(dto)).not.toContain("secret");
    expect(dto).not.toHaveProperty("teacherId");
  });

  it("collapses an unknown appeal scope to empty instead of trusting it", () => {
    const dto = mapToTeacherDashboardDTO({
      ...WIRE,
      pendingAppeals: [{ ...WIRE.pendingAppeals[0], scope: "SOMETHING" }],
    });

    expect(dto.pendingAppeals[0].scope).toBe("");
  });

  it("returns null for a payload with no totals", () => {
    expect(mapToTeacherDashboardDTO(null)).toBeNull();
    expect(mapToTeacherDashboardDTO({})).toBeNull();
  });
});
