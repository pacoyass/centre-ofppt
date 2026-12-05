import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  cookies: vi.fn().mockResolvedValue({
    get: vi.fn(),
    set: vi.fn(),
    delete: vi.fn(),
    getAll: vi.fn().mockReturnValue([]),
    toString: vi.fn().mockReturnValue(""),
  }),
}));

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("@/lib/config", () => ({
  config: {
    API_BASE_URL: "http://127.0.0.1:5000/api",
    APP_URL: "http://localhost:3000",
  },
}));

vi.mock("@/lib/auth/session", () => ({
  createSession: vi.fn(),
  deleteSession: vi.fn(),
}));

vi.mock("@/lib/actions", () => ({
  getCsrfConfig: vi.fn(),
}));

vi.mock("@/lib/auth/roles", () => ({
  getPostLoginUrl: vi.fn().mockReturnValue("/account/security"),
}));

vi.mock("@/data-access/auth/dal", () => ({
  verifySession: vi.fn().mockResolvedValue({ id: "user-1", role: "USER" }),
  getUser: vi.fn().mockResolvedValue({ id: "user-1", name: "Test User" }),
  getActivityLogs: vi.fn().mockResolvedValue([]),
  getActiveSessions: vi.fn().mockResolvedValue([]),
  getPasskeys: vi.fn().mockResolvedValue([]),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/data-access/superadmin/dal", () => ({
  getUsersDAL: vi.fn().mockResolvedValue([{ id: "user-1", name: "Test" }]),
  getRolesDAL: vi.fn().mockResolvedValue([]),
  getPermissionsDAL: vi.fn().mockResolvedValue([]),
  getInvitationsDAL: vi.fn().mockResolvedValue([]),
  updateUserRoleDAL: vi.fn().mockResolvedValue({ success: true }),
  toggleUserStatusDAL: vi.fn().mockResolvedValue({ success: true }),
  inviteUserDAL: vi.fn(),
  revokeInvitationDAL: vi.fn(),
  createRoleDAL: vi.fn(),
  updateRoleDAL: vi.fn(),
  deleteRoleDAL: vi.fn(),
  getAuditLogsDAL: vi
    .fn()
    .mockResolvedValue({ items: [], pagination: { total: 0 } }),
  getBlacklistDAL: vi.fn().mockResolvedValue([]),
  addToBlacklistDAL: vi.fn(),
  removeFromBlacklistDAL: vi.fn(),
}));

const mockFetch = vi.fn();
global.fetch = mockFetch;

let actions;
let _getCsrfConfig;
let _createSession;
let deleteSession;
let redirect;

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.FormData = class FormData {
    constructor(data = {}) {
      this.data = data;
    }
    get(key) {
      return this.data[key];
    }
  };
});

describe("Auth Actions - Query Actions", () => {
  beforeAll(async () => {
    actions = await import("../auth-queries.js");
    _getCsrfConfig = (await import("@/lib/actions")).getCsrfConfig;
    _createSession = (await import("@/lib/auth/session")).createSession;
    deleteSession = (await import("@/lib/auth/session")).deleteSession;
    redirect = (await import("next/navigation")).redirect;
  });

  it("getSession returns DAL result", async () => {
    const result = await actions.getSession();
    expect(result).toEqual({ id: "user-1", role: "USER" });
  });

  it("fetchUser returns DAL result", async () => {
    const result = await actions.fetchUser();
    expect(result).toEqual({ id: "user-1", name: "Test User" });
  });

  it("fetchActivityLogs returns DAL result", async () => {
    const result = await actions.fetchActivityLogs();
    expect(result).toEqual([]);
  });

  it("fetchActiveSessions returns DAL result", async () => {
    const result = await actions.fetchActiveSessions();
    expect(result).toEqual([]);
  });
});

describe("Auth Actions - logout", () => {
  beforeAll(async () => {
    actions = await import("../auth.js");
    deleteSession = (await import("@/lib/auth/session")).deleteSession;
    redirect = (await import("next/navigation")).redirect;
  });

  it("calls deleteSession and redirects to login", async () => {
    await actions.logout();
    expect(deleteSession).toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith("/");
  });
});

describe("Superadmin Actions", () => {
  beforeAll(async () => {
    _getCsrfConfig = (await import("@/lib/actions")).getCsrfConfig;
  });

  it("fetchUsers returns DAL result", async () => {
    const mod = await import("../superadmin.js");
    const result = await mod.fetchUsers();
    expect(result).toBeDefined();
  });

  it("updateUserRoleAction returns error on missing fields", async () => {
    const mod = await import("../superadmin.js");
    const formData = new FormData({});
    const result = await mod.updateUserRoleAction(null, formData);
    expect(result.message).toBe("Missing fields");
  });

  it("toggleUserStatusAction returns error on missing userId", async () => {
    const mod = await import("../superadmin.js");
    const formData = new FormData({});
    const result = await mod.toggleUserStatusAction(null, formData);
    expect(result.message).toBe("Missing user ID");
  });
});
