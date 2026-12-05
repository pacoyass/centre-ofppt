import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The SUPERADMIN platform overview data boundary.
 *
 * Three promises are kept here, in the data layer:
 *
 * 1. The console reads its OWN route (`/superadmin/platform-overview`), not the
 *    `/admin/stats` path. SUPERADMIN is authorized on both, but the console must
 *    not depend on an admin URL, nor inherit admin semantics by accident.
 * 2. An unavailable aggregate is `{ available: false, data: null }`, never a
 *    payload of zeros: the page's own counts derive percentages from these
 *    figures, and a fabricated zero would be rendered as a real 0%.
 * 3. A figure the backend omits maps to `null`, while a delivered `0` stays `0`.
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

import {
  mapToGrowthWindowDTO,
  mapToPlatformOverviewDTO,
  mapToRoleDTO,
} from "@/data-access/superadmin/dto";

const PAYLOAD = {
  generatedAt: "2026-11-20T10:00:00.000Z",
  accounts: {
    live: 11,
    historical: 12,
    active: 9,
    suspended: 2,
    locked: 1,
    unverified: 4,
  },
  access: { mfaEnabled: 4, mfaAdoptionRate: 36, activeSessions: 6 },
  onboarding: { newUsers24h: 1, newUsers7d: 3, newUsers30d: 8 },
  security: { failedLogins24h: 5 },
  // A sparse window: three days carry a signup, the rest are measured zeros.
  growth: {
    windowDays: 30,
    series: [
      { date: "2026-10-22", count: 0 },
      { date: "2026-10-23", count: 2 },
      { date: "2026-11-19", count: 1 },
      { date: "2026-11-20", count: 3 },
    ],
  },
};

async function loadDal() {
  vi.resetModules();
  const mod = await import("@/data-access/superadmin/dal");
  return mod.getPlatformOverviewDAL;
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

describe("mapToPlatformOverviewDTO — availability-preserving mapping", () => {
  it("maps the aggregate onto the ratified sections", () => {
    expect(mapToPlatformOverviewDTO(PAYLOAD)).toEqual(PAYLOAD);
  });

  it("returns null for an absent payload", () => {
    expect(mapToPlatformOverviewDTO(null)).toBeNull();
    expect(mapToPlatformOverviewDTO(undefined)).toBeNull();
  });

  it("keeps a real zero and nulls only what was not returned", () => {
    const mapped = mapToPlatformOverviewDTO({
      accounts: { live: 0, active: 0 },
      access: { mfaEnabled: 0, mfaAdoptionRate: "36" },
    });

    // A delivered zero is a fact, on an empty platform most of all...
    expect(mapped.accounts.live).toBe(0);
    expect(mapped.accounts.active).toBe(0);
    expect(mapped.access.mfaEnabled).toBe(0);
    // ...while an absent or non-numeric figure becomes null, never 0.
    expect(mapped.accounts.suspended).toBeNull();
    expect(mapped.accounts.historical).toBeNull();
    expect(mapped.access.mfaAdoptionRate).toBeNull();
    expect(mapped.onboarding.newUsers7d).toBeNull();
    expect(mapped.security.failedLogins24h).toBeNull();

    // An omitted section yields nulls rather than missing keys, so the console
    // can report the gap instead of crashing on `undefined`.
    expect(Object.keys(mapped.accounts)).toEqual([
      "live",
      "historical",
      "active",
      "suspended",
      "locked",
      "unverified",
    ]);
  });

  it("drops anything the console does not render", () => {
    const mapped = mapToPlatformOverviewDTO({
      ...PAYLOAD,
      accounts: { ...PAYLOAD.accounts, recentUsers: [{ id: "u1" }] },
      accessTokens: ["secret"],
    });

    const serialized = JSON.stringify(mapped);
    expect(serialized).not.toMatch(/recentUsers|accessTokens|secret|u1/);
  });

  it("normalizes an unusable generation stamp to null", () => {
    expect(
      mapToPlatformOverviewDTO({ generatedAt: "nope" }).generatedAt,
    ).toBeNull();
    expect(mapToPlatformOverviewDTO({}).generatedAt).toBeNull();
  });
});

describe("mapToGrowthWindowDTO — a missing window is never a flat line at zero", () => {
  it("maps the window and preserves measured zeros", () => {
    const mapped = mapToGrowthWindowDTO(PAYLOAD.growth);

    expect(mapped.windowDays).toBe(30);
    expect(mapped.series).toEqual(PAYLOAD.growth.series);
    // The two zero days are facts, not gaps: they stay `0`.
    expect(mapped.series.filter((point) => point.count === 0)).toHaveLength(1);
  });

  it("reports an absent window as null", () => {
    for (const missing of [undefined, null, "30d", 30, []]) {
      expect(mapToGrowthWindowDTO(missing)).toBeNull();
    }
  });

  it("reports an unusable series as null rather than an empty list", () => {
    // An empty array would render as "no signups"; `null` renders as
    // "unavailable". Only the backend may say the window is genuinely empty.
    expect(
      mapToGrowthWindowDTO({ windowDays: 30, series: "30" }).series,
    ).toBeNull();
    expect(
      mapToGrowthWindowDTO({ windowDays: 30, series: null }).series,
    ).toBeNull();
  });

  it("drops malformed points instead of drawing them as zero days", () => {
    const mapped = mapToGrowthWindowDTO({
      windowDays: 30,
      series: [
        { date: "2026-11-18", count: 2 },
        { date: "nope", count: 9 },
        { date: "2026-11-19", count: Number.NaN },
        { date: "2026-11-20", count: -1 },
        { date: "2026-11-21", count: "4" },
        null,
      ],
    });

    expect(mapped.series).toEqual([{ date: "2026-11-18", count: 2 }]);
  });

  it("keeps the count but not the timestamp granularity", () => {
    const mapped = mapToGrowthWindowDTO({
      windowDays: 30,
      series: [{ date: "2026-11-20T23:30:00.000Z", count: 4 }],
    });

    // Points are keyed by calendar day, so a full timestamp is normalized.
    expect(mapped.series[0].date).toBe("2026-11-20");
  });

  it("leaves windowDays null when the payload omits or invalidates it", () => {
    for (const bad of [undefined, null, 0, -30, "30", Number.NaN]) {
      expect(
        mapToGrowthWindowDTO({ windowDays: bad, series: [] }).windowDays,
      ).toBeNull();
    }
  });

  it("survives a payload whose points were all unusable", () => {
    const mapped = mapToGrowthWindowDTO({
      windowDays: 30,
      series: [
        { date: "nope", count: 1 },
        { date: "2026-11-20", count: -2 },
      ],
    });

    // Not zeros, not an empty list: no series at all.
    expect(mapped).toEqual({ windowDays: 30, series: null });
  });
});

describe("mapToRoleDTO — role assignment counts", () => {
  it("maps the backend's assignment count", () => {
    const role = mapToRoleDTO({
      id: "r1",
      name: "TEACHER",
      _count: { permissions: 3, assignments: 7 },
    });

    expect(role.assignmentCount).toBe(7);
  });

  it("reports a missing count as null, not as zero", () => {
    // A role nobody holds and a role the backend did not count are different
    // statements; the distribution renders "0" only for the first.
    expect(
      mapToRoleDTO({ id: "r1", name: "TEACHER" }).assignmentCount,
    ).toBeNull();
    expect(
      mapToRoleDTO({ id: "r1", name: "TEACHER", _count: {} }).assignmentCount,
    ).toBeNull();
  });

  it("keeps a counted zero", () => {
    expect(
      mapToRoleDTO({ id: "r1", name: "AUDITOR", _count: { assignments: 0 } })
        .assignmentCount,
    ).toBe(0);
  });
});

describe("getPlatformOverviewDAL — a failure is never a zero", () => {
  it("reports a failed request instead of zeros", async () => {
    const dal = await loadDal();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 500 })),
    );

    expect(await dal()).toEqual({
      available: false,
      reason: "request_failed",
      data: null,
    });
  });

  it("reports a thrown request instead of zeros", async () => {
    const dal = await loadDal();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      }),
    );

    expect(await dal()).toEqual({
      available: false,
      reason: "request_failed",
      data: null,
    });
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it("reports a missing session without calling the backend", async () => {
    const dal = await loadDal();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    verifySessionMock.mockResolvedValue({ isAuth: false });

    expect(await dal()).toEqual({
      available: false,
      reason: "unauthenticated",
      data: null,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports an unexpected payload instead of zeros", async () => {
    const dal = await loadDal();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse(null)),
    );

    expect(await dal()).toEqual({
      available: false,
      reason: "unexpected_payload",
      data: null,
    });
  });

  it("reads the SUPERADMIN route, not the admin one, with a GET", async () => {
    const dal = await loadDal();
    const fetchMock = vi.fn(async () => okResponse(PAYLOAD));
    vi.stubGlobal("fetch", fetchMock);

    const result = await dal();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/superadmin\/platform-overview$/);
    // The route the console must not depend on: SUPERADMIN is authorized there,
    // but its URL and semantics belong to the admin dashboard.
    expect(url).not.toMatch(/\/admin\/stats/);
    // GET only: a read surface must not carry a method or a body.
    expect(init.method).toBeUndefined();
    expect(init.body).toBeUndefined();
    expect(init.headers.Authorization).toBe("Bearer tok");

    expect(result.available).toBe(true);
    expect(result.reason).toBeNull();
    expect(result.data.accounts.live).toBe(11);
    expect(result.data.access.activeSessions).toBe(6);
    // The window travels through the DAL untouched, so a consumer can render it
    // without a second read.
    expect(result.data.growth.windowDays).toBe(30);
    expect(result.data.growth.series).toEqual(PAYLOAD.growth.series);
  });
});

describe("the overview page reads aggregates, not a page of accounts", () => {
  const page = fs.readFileSync(
    path.resolve(
      import.meta.dirname,
      "..",
      "..",
      "app",
      "superadmin",
      "page.jsx",
    ),
    "utf8",
  );

  it("founds no figure on the paginated account list", () => {
    // The defect this guards: `users.length` is the size of one page (20 rows by
    // default), so it silently reported "20 accounts" once the platform grew.
    expect(page).not.toMatch(/users\.length/);
    expect(page).not.toMatch(/users\.filter/);
    // Role distribution is counted per role by the backend for the same reason.
    expect(page).toMatch(/role\.assignmentCount/);
  });

  it("reads the governance aggregate and pins the preview page size", () => {
    expect(page).toMatch(/fetchPlatformOverview\(\)/);
    expect(page).toMatch(
      /fetchUsers\(\{\s*limit:\s*RECENT_ACCOUNTS_LIMIT\s*\}\)/,
    );
  });

  it("asks the operations panel for the administrative scope only", () => {
    // The panel is titled "administrative operations", so it reads the filtered
    // page; Audit Logs keeps the unfiltered one.
    expect(page).toMatch(/fetchAuditLogs\(1, 8, "administrative"\)/);
  });
});

describe("getAuditLogsDAL — the scope is passed through, or not at all", () => {
  const loadAuditDal = async () => {
    vi.resetModules();
    const mod = await import("@/data-access/superadmin/dal");
    return mod.getAuditLogsDAL;
  };

  const auditResponse = (logs = []) => ({
    ok: true,
    status: 200,
    json: async () => ({
      status: "success",
      data: { logs, pagination: { page: 1, pages: 1, total: 0, limit: 8 } },
    }),
  });

  it("asks for the administrative scope when one is given", async () => {
    const dal = await loadAuditDal();
    const fetchMock = vi.fn(async () => auditResponse());
    vi.stubGlobal("fetch", fetchMock);

    await dal(1, 8, "administrative");

    const [url] = fetchMock.mock.calls[0];
    expect(url).toMatch(
      /\/superadmin\/audit-logs\?page=1&limit=8&scope=administrative$/,
    );
    // A superadmin screen must not read through an `/admin` path.
    expect(url).not.toMatch(/\/admin\/audit-logs/);
  });

  it("sends no scope parameter when the caller wants the whole trail", async () => {
    const dal = await loadAuditDal();
    const fetchMock = vi.fn(async () => auditResponse());
    vi.stubGlobal("fetch", fetchMock);

    await dal(1, 8);

    const [url] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/superadmin\/audit-logs\?page=1&limit=8$/);
    expect(url).not.toMatch(/scope=/);
    expect(url).not.toMatch(/\/admin\/audit-logs/);
  });
});
