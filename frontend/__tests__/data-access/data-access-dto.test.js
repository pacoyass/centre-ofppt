import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * AGENTS.md Data Security Rules (Next.js 16), rules 1-2:
 *  - every DAL/DTO module is `server-only`;
 *  - every DAL response is mapped through a DTO before it can reach a component.
 *
 * These tests prove that the sensitive backend fields (internal debug tokens,
 * recent-user password hashes, activity-log detail objects) cannot leak through
 * the ordinary list/read DAL responses.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: () => "vitest" }),
}));
vi.mock("@/data-access/auth/dal", () => ({
  verifySession: vi.fn(async () => ({
    isAuth: true,
    accessToken: "test-token",
  })),
}));

import { mapToAdminStatsDTO } from "@/data-access/admin/dto";

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe("server-only boundary", () => {
  const modules = [
    "../data-access/admin/dal.js",
    "../data-access/admin/dto.js",
  ];

  it.each(modules)("%s declares the server-only import", (relPath) => {
    const source = fs.readFileSync(
      path.resolve(import.meta.dirname, "..", relPath),
      "utf8",
    );
    expect(source).toMatch(/^import "server-only";/m);
  });
});

describe("admin stats DTO — allow-list mapping", () => {
  it("keeps dashboard fields and drops unknown backend extras", () => {
    const raw = {
      totalUsers: 10,
      activeUsers: 8,
      inactiveUsers: 2,
      lockedUsers: 0,
      emailVerified: 9,
      mfaEnabled: 4,
      mfaAdoptionRate: 40,
      newUsers24h: 1,
      newUsers7d: 3,
      newUsers30d: 7,
      failedLogins24h: 0,
      activeSessions: 6,
      internalDebugToken: "must-not-leak",
      recentUsers: [
        {
          id: "u-1",
          name: "A",
          email: "a@example.com",
          role: "TEACHER",
          mfaEnabled: true,
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          password: "hash-must-not-leak",
        },
      ],
      signupsByDay: [{ date: "2026-01-01", count: "3" }],
      recentActivity: [
        {
          id: "l-1",
          action: "LOGIN_SUCCESS",
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          ipAddress: "127.0.0.1",
          user: { name: "A", email: "a@example.com", password: "x" },
          details: { secret: "must-not-leak" },
        },
      ],
    };

    const dto = mapToAdminStatsDTO(raw);

    expect(dto.totalUsers).toBe(10);
    expect(dto.activeSessions).toBe(6);
    expect(dto.signupsByDay).toEqual([{ date: "2026-01-01", count: 3 }]);
    expect(dto.recentUsers[0]).toEqual({
      id: "u-1",
      name: "A",
      email: "a@example.com",
      role: "TEACHER",
      mfaEnabled: true,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    expect(dto.recentActivity[0].user).toEqual({ name: "A" });
    expect(JSON.stringify(dto)).not.toContain("must-not-leak");
    expect(JSON.stringify(dto)).not.toContain("hash-must-not-leak");
  });

  it("returns null when the backend returned nothing", () => {
    expect(mapToAdminStatsDTO(null)).toBeNull();
  });
});
