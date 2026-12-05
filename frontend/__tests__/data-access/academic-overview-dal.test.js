import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Turn 306 — the SUPERADMIN academic overview data boundary.
 *
 * The console's central promise for this feature is that an unavailable metric
 * is never rendered as a zero. That promise is kept here, in the data layer, not
 * in the component: `getAcademicOverviewDAL` returns an availability envelope
 * and `mapToAcademicOverviewDTO` preserves `null` for any figure the backend did
 * not supply. If either of them collapsed a failure into `0`, no amount of
 * component care could recover the truth.
 *
 * These are the AGENTS.md Data Security Rules 1-2 checks (server-only, every DAL
 * response mapped through a DTO) plus the availability contract itself.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: () => "vitest" }),
}));
vi.mock("@/lib/config", () => ({
  config: { API_BASE_URL: "http://api.test" },
}));
vi.mock("@/lib/actions", () => ({ getCsrfConfig: () => ({}) }));

const { verifySessionMock } = vi.hoisted(() => ({
  verifySessionMock: vi.fn(),
}));
vi.mock("@/data-access/auth/dal", () => ({
  verifySession: verifySessionMock,
}));

import { mapToAcademicOverviewDTO } from "@/data-access/superadmin/dto";

const PAYLOAD = {
  generatedAt: "2026-11-16T10:00:00.000Z",
  people: { students: 128, teachers: 6 },
  classes: { total: 7, active: 5, archived: 2 },
  enrollments: { total: 40, active: 33, classesWithoutStudents: 1 },
  learning: { exercises: 9, exams: 4, published: 6 },
  attempts: {
    total: 20,
    inProgress: 2,
    submitted: 3,
    graded: 14,
    expired: 1,
    submittedLast7Days: 5,
  },
};

/**
 * `getAcademicOverviewDAL` is wrapped in React's `cache()`, which memoizes for
 * the lifetime of a module instance. In a node test that is the whole file, so
 * each DAL case imports a fresh copy instead of reading a sibling's result.
 */
async function loadDal() {
  vi.resetModules();
  const mod = await import("@/data-access/superadmin/dal");
  return mod.getAcademicOverviewDAL;
}

const okResponse = (data) => ({
  ok: true,
  status: 200,
  json: async () => ({ status: "success", data }),
});

beforeEach(() => {
  vi.unstubAllGlobals();
  verifySessionMock.mockReset();
  verifySessionMock.mockResolvedValue({ isAuth: true, accessToken: "tok" });
});

describe("superadmin academic overview — server-only boundary", () => {
  it.each([
    "../data-access/superadmin/dal.js",
    "../data-access/superadmin/dto.js",
  ])("%s declares the server-only import", (relPath) => {
    const source = fs.readFileSync(
      path.resolve(import.meta.dirname, "..", relPath),
      "utf8",
    );
    expect(source).toMatch(/^import "server-only";/m);
  });
});

describe("mapToAcademicOverviewDTO — availability-preserving mapping", () => {
  it("maps the aggregate onto the ratified sections", () => {
    expect(mapToAcademicOverviewDTO(PAYLOAD)).toEqual({
      people: { students: 128, teachers: 6 },
      classes: { total: 7, active: 5, archived: 2 },
      enrollments: { total: 40, active: 33, classesWithoutStudents: 1 },
      learning: { exercises: 9, exams: 4, published: 6 },
      attempts: {
        total: 20,
        inProgress: 2,
        submitted: 3,
        graded: 14,
        expired: 1,
        submittedLast7Days: 5,
      },
      generatedAt: "2026-11-16T10:00:00.000Z",
    });
  });

  it("returns null for an absent payload", () => {
    expect(mapToAcademicOverviewDTO(null)).toBeNull();
    expect(mapToAcademicOverviewDTO(undefined)).toBeNull();
  });

  it("keeps a real zero and nulls only what was not returned", () => {
    const mapped = mapToAcademicOverviewDTO({
      generatedAt: "2026-11-16T10:00:00.000Z",
      people: { students: 0 },
      classes: { total: "7" },
    });

    // A delivered zero is a fact and survives...
    expect(mapped.people.students).toBe(0);
    // ...while an absent or non-numeric figure becomes null, never 0.
    expect(mapped.people.teachers).toBeNull();
    expect(mapped.classes.total).toBeNull();
    expect(mapped.enrollments.active).toBeNull();
    expect(mapped.attempts.graded).toBeNull();
    // An omitted section yields nulls rather than missing keys, so the UI can
    // report the gap instead of crashing on `undefined`.
    expect(Object.keys(mapped.classes)).toEqual([
      "total",
      "active",
      "archived",
    ]);
  });

  it("normalizes generatedAt and rejects an unparseable one", () => {
    expect(mapToAcademicOverviewDTO(PAYLOAD).generatedAt).toBe(
      "2026-11-16T10:00:00.000Z",
    );
    expect(
      mapToAcademicOverviewDTO({ generatedAt: "not-a-date" }).generatedAt,
    ).toBeNull();
    expect(mapToAcademicOverviewDTO({}).generatedAt).toBeNull();
  });

  it("exposes numbers only - no records, rosters or identifiers", () => {
    const mapped = mapToAcademicOverviewDTO({
      ...PAYLOAD,
      // Persisted records and personal fields the endpoint must never carry.
      students: [
        { id: "s1", firstName: "Amina", lastName: "B", studentNumber: "X1" },
      ],
      people: { students: 5, teachers: 2, roster: [{ id: "s1" }] },
    });

    for (const [section, values] of Object.entries(mapped)) {
      if (section === "generatedAt") continue;
      for (const value of Object.values(values)) {
        expect(value === null || typeof value === "number").toBe(true);
      }
    }

    // Injected record data and unknown keys are dropped by the allow-list.
    const serialized = JSON.stringify(mapped);
    expect(serialized).not.toMatch(/Amina|studentNumber|roster|"X1"/);
  });
});

describe("getAcademicOverviewDAL — a failure is never a zero", () => {
  it("reports a failed request instead of zeros", async () => {
    const getAcademicOverviewDAL = await loadDal();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 500 })),
    );

    expect(await getAcademicOverviewDAL()).toEqual({
      available: false,
      reason: "request_failed",
      data: null,
    });
  });

  it("reports a thrown request instead of zeros", async () => {
    const getAcademicOverviewDAL = await loadDal();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      }),
    );

    expect(await getAcademicOverviewDAL()).toEqual({
      available: false,
      reason: "request_failed",
      data: null,
    });
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it("reports a missing session without calling the backend", async () => {
    const getAcademicOverviewDAL = await loadDal();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    verifySessionMock.mockResolvedValue({ isAuth: false });

    expect(await getAcademicOverviewDAL()).toEqual({
      available: false,
      reason: "unauthenticated",
      data: null,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports an unexpected payload instead of zeros", async () => {
    const getAcademicOverviewDAL = await loadDal();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse(null)),
    );

    expect(await getAcademicOverviewDAL()).toEqual({
      available: false,
      reason: "unexpected_payload",
      data: null,
    });
  });

  it("reads the dedicated endpoint with a GET and maps the aggregate", async () => {
    const getAcademicOverviewDAL = await loadDal();
    const fetchMock = vi.fn(async () => okResponse(PAYLOAD));
    vi.stubGlobal("fetch", fetchMock);

    const result = await getAcademicOverviewDAL();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/superadmin\/academic-overview$/);
    // GET only: a read surface must not carry a method or a body.
    expect(init.method).toBeUndefined();
    expect(init.body).toBeUndefined();
    expect(init.headers.Authorization).toBe("Bearer tok");

    expect(result.available).toBe(true);
    expect(result.reason).toBeNull();
    expect(result.data.people.students).toBe(128);
    expect(result.data.attempts.graded).toBe(14);
  });
});
