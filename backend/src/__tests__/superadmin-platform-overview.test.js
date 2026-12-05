import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The SUPERADMIN platform overview is a projection of the single platform
 * computation (`AdminService.getStats`), not a second set of counts. These tests
 * pin that contract: the console's figures come from the admin buckets, the
 * population it renders is the live one, and a bucket the payload does not carry
 * is never invented.
 */
const stats = vi.hoisted(() => ({ value: null }));

vi.mock('../modules/auth/services/platform-stats.service.js', () => ({
  PlatformStatsService: {
    getStats: vi.fn(async () => stats.value),
  },
}));

const { PlatformStatsService } = await import(
  '../modules/auth/services/platform-stats.service.js'
);
const { SuperAdminService } = await import(
  '../modules/auth/services/superadmin.service.js'
);

/** A payload with a soft-deleted account, so `totalUsers` and `liveUsers` differ. */
const adminStats = (overrides = {}) => ({
  totalUsers: 12, // every row ever created, deleted account included
  liveUsers: 11,
  activeUsers: 9,
  inactiveUsers: 2,
  lockedUsers: 1,
  emailVerified: 7,
  mfaEnabled: 4,
  mfaAdoptionRate: 33, // 4/12 — the admin payload divides by the historical count
  newUsers24h: 1,
  newUsers7d: 3,
  newUsers30d: 8,
  failedLogins24h: 5,
  activeSessions: 6,
  recentUsers: [],
  signupsByDay: [],
  recentActivity: [],
  ...overrides,
});

beforeEach(() => {
  stats.value = adminStats();
  // Cleared so a test can assert how many reads one projection performs: the
  // mock accumulates calls across tests otherwise.
  PlatformStatsService.getStats.mockClear();
});

describe('SuperAdminService.getPlatformOverview', () => {
  it('projects the shared buckets onto the console contract', async () => {
    const overview = await SuperAdminService.getPlatformOverview();

    expect(overview.accounts).toEqual({
      live: 11,
      historical: 12,
      active: 9,
      suspended: 2,
      locked: 1,
      unverified: 4,
    });
    expect(overview.onboarding).toEqual({
      newUsers24h: 1,
      newUsers7d: 3,
      newUsers30d: 8,
    });
    expect(overview.security).toEqual({ failedLogins24h: 5 });
    expect(overview.access.activeSessions).toBe(6);
    expect(overview.access.mfaEnabled).toBe(4);
  });

  it('states the live population as active plus suspended', async () => {
    const { accounts } = await SuperAdminService.getPlatformOverview();

    // The invariant that makes `accounts.live` safe to label "Total accounts":
    // soft-deleted rows are in `historical` only.
    expect(accounts.live).toBe(accounts.active + accounts.suspended);
    expect(accounts.historical).toBeGreaterThan(accounts.live);
  });

  it('rates MFA adoption over live accounts, not over every row ever created', async () => {
    const { access } = await SuperAdminService.getPlatformOverview();

    // 4 of 11 live accounts, not the admin payload's 4/12 = 33%. The rate is
    // rendered beside "4 of 11", so the two must share a denominator.
    expect(access.mfaAdoptionRate).toBe(36);
    expect(access.mfaAdoptionRate).not.toBe(stats.value.mfaAdoptionRate);
  });

  it('never reports a negative unverified count', async () => {
    stats.value = adminStats({ liveUsers: 2, emailVerified: 2 });
    const { accounts } = await SuperAdminService.getPlatformOverview();

    expect(accounts.unverified).toBe(0);
  });

  it('reads zero rather than dividing by zero on an empty platform', async () => {
    stats.value = adminStats({
      totalUsers: 0,
      liveUsers: 0,
      activeUsers: 0,
      inactiveUsers: 0,
      lockedUsers: 0,
      emailVerified: 0,
      mfaEnabled: 0,
      failedLogins24h: 0,
      activeSessions: 0,
    });

    const overview = await SuperAdminService.getPlatformOverview();

    expect(overview.access.mfaAdoptionRate).toBe(0);
    expect(overview.accounts.live).toBe(0);
  });

  it('stamps the snapshot with its generation time', async () => {
    const before = Date.now();
    const { generatedAt } = await SuperAdminService.getPlatformOverview();
    const parsed = new Date(generatedAt);

    expect(Number.isNaN(parsed.getTime())).toBe(false);
    expect(parsed.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('publishes an explicit field list, not the admin payload', async () => {
    // `rawNotes` stands for any field added to the shared payload later: it must
    // not appear here without a deliberate decision.
    stats.value = adminStats({
      rawNotes: 'internal',
      recentUsers: [{ id: 'u1' }],
    });

    const overview = await SuperAdminService.getPlatformOverview();

    expect(overview.rawNotes).toBeUndefined();
    expect(overview.recentUsers).toBeUndefined();
    expect(overview.signupsByDay).toBeUndefined();
    expect(Object.keys(overview).sort()).toEqual([
      'access',
      'accounts',
      'generatedAt',
      'growth',
      'onboarding',
      'security',
    ]);
  });
});

/**
 * The growth window is built from the rows `getStats()` already read. These tests
 * pin the two properties that matter: the window is exactly as long as it claims
 * and ordered, and a zero in it is a measured zero - never a stand-in for a read
 * that did not happen.
 */
describe('SuperAdminService.getPlatformOverview — growth window', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const isoDay = (date) => date.toISOString().split('T')[0];
  /** The UTC day `days` before the given instant. */
  const dayBefore = (date, days) =>
    isoDay(
      new Date(
        Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) -
          days * DAY_MS,
      ),
    );

  it('emits exactly windowDays points, ascending, ending on the generation day', async () => {
    const { generatedAt, growth } =
      await SuperAdminService.getPlatformOverview();
    const at = new Date(generatedAt);

    expect(growth.windowDays).toBe(30);
    expect(growth.series).toHaveLength(30);

    // The last point is the day the snapshot was stamped with...
    expect(growth.series.at(-1).date).toBe(isoDay(at));
    // ...and the first is 29 days before it, so the window is contiguous.
    expect(growth.series[0].date).toBe(dayBefore(at, 29));

    // Ascending, one calendar day apart, no gaps and no duplicates.
    for (let index = 1; index < growth.series.length; index += 1) {
      const previous = new Date(growth.series[index - 1].date);
      const current = new Date(growth.series[index].date);
      expect(current.getTime() - previous.getTime()).toBe(DAY_MS);
      expect(current > previous).toBe(true);
    }
    expect(new Set(growth.series.map((point) => point.date)).size).toBe(30);
  });

  it('densifies the sparse series and keeps the counts it was given', async () => {
    const generatedAt = new Date();
    stats.value = adminStats({
      signupsByDay: [
        { date: dayBefore(generatedAt, 10), count: 3 },
        { date: dayBefore(generatedAt, 2), count: 1 },
        { date: isoDay(generatedAt), count: 5 },
      ],
    });

    const { growth } = await SuperAdminService.getPlatformOverview();
    const byDate = new Map(growth.series.map((p) => [p.date, p.count]));

    expect(growth.series).toHaveLength(30);
    expect(byDate.get(dayBefore(generatedAt, 10))).toBe(3);
    expect(byDate.get(dayBefore(generatedAt, 2))).toBe(1);
    expect(byDate.get(isoDay(generatedAt))).toBe(5);

    // Every other day in the window is a measured zero, not a gap.
    const filled = growth.series.filter((p) => p.count === 0);
    expect(filled).toHaveLength(27);
    expect(growth.series.every((p) => typeof p.count === 'number')).toBe(true);
  });

  it('treats an empty series as a measured empty platform', async () => {
    // `buildSignupSeries` returns `[]` when the read succeeded and nobody signed
    // up: that densifies to 30 real zeros, which is the truth.
    stats.value = adminStats({ signupsByDay: [] });

    const { growth } = await SuperAdminService.getPlatformOverview();

    expect(growth.series).toHaveLength(30);
    expect(growth.series.every((point) => point.count === 0)).toBe(true);
  });

  it('emits no window when the read supplied no series at all', async () => {
    for (const missing of [undefined, null, 'thirty-days', 42, {}]) {
      stats.value = adminStats({ signupsByDay: missing });

      const { growth } = await SuperAdminService.getPlatformOverview();

      // Not 30 zeros: a chart must render "unavailable" here.
      expect(growth).toBeNull();
    }
  });

  it('emits no window when the series is present but entirely unusable', async () => {
    stats.value = adminStats({
      signupsByDay: [
        { date: 'not-a-date', count: 2 },
        { date: null, count: 1 },
        { date: dayBefore(new Date(), 3), count: 'four' },
        { date: dayBefore(new Date(), 4), count: -1 },
      ],
    });

    const { growth } = await SuperAdminService.getPlatformOverview();

    expect(growth).toBeNull();
  });

  it('drops unusable points instead of drawing them as zero days', async () => {
    const generatedAt = new Date();
    stats.value = adminStats({
      signupsByDay: [
        { date: dayBefore(generatedAt, 5), count: 2 },
        { date: 'not-a-date', count: 9 },
        { date: dayBefore(generatedAt, 6), count: Number.NaN },
        { date: dayBefore(generatedAt, 7), count: -3 },
        { date: dayBefore(generatedAt, 8), count: '7' },
      ],
    });

    const { growth } = await SuperAdminService.getPlatformOverview();
    const byDate = new Map(growth.series.map((p) => [p.date, p.count]));

    expect(byDate.get(dayBefore(generatedAt, 5))).toBe(2);
    // The rejected points contribute nothing - they are not silently counted.
    expect(growth.series.reduce((sum, p) => sum + p.count, 0)).toBe(2);
  });

  it('builds the window from the one stats read, adding no query', async () => {
    await SuperAdminService.getPlatformOverview();

    expect(PlatformStatsService.getStats).toHaveBeenCalledTimes(1);
  });
});

describe('the SUPERADMIN read path does not depend on the admin modules', () => {
  const readSource = (file) =>
    fs.readFileSync(
      path.join(import.meta.dirname, '..', 'modules', 'auth', ...file),
      'utf8',
    );

  it('reads the shared platform-stats module, not AdminService', () => {
    // Both consoles read one computation, but neither owns it: the SUPERADMIN
    // service must not import the admin service, or the two would be coupled by
    // name as well as by data and a change to one would silently move the other.
    const source = readSource(['services', 'superadmin.service.js']);

    expect(source).toMatch(/platform-stats\.service\.js/);
    expect(source).not.toMatch(/admin\.service\.js/);
    // Word-bounded: `SuperAdminService` contains "AdminService" as a substring,
    // so an unbounded match would fail on the class's own name.
    expect(source).not.toMatch(/\bAdminService\b/);
  });

  it('serves its audit page and its user management from its own service', () => {
    const source = readSource(['controllers', 'superadmin.controller.js']);

    // The audit page is a read this console owns.
    expect(source).toMatch(/SuperAdminService\.getAuditLogs/);

    // User management is shared through `platform-users`, not borrowed from the
    // admin console's service. The controller must not name `AdminService` at
    // all: an import here is exactly the coupling this console was decoupled
    // from, and it would let a change to `/admin` move `/superadmin` silently.
    expect(source).not.toMatch(/\bAdminService\b/);
    // `/admin.service.js` with the leading slash: an unbounded `admin.service.js`
    // would also match this console's own `superadmin.service.js` import.
    expect(source).not.toMatch(/\/admin\.service\.js/);

    // Every user-management route reads the SUPERADMIN service surface.
    expect(source).toMatch(/SuperAdminService\.getUsers/);
    expect(source).toMatch(/SuperAdminService\.listAllUsers/);
    expect(source).toMatch(/SuperAdminService\.updateMember/);
    expect(source).toMatch(/SuperAdminService\.updateUserRole/);
  });

  it('keeps the shared user-administration module free of both consoles', () => {
    const source = readSource(['services', 'platform-users.service.js']);

    // The shared module owns one implementation of user administration. It must
    // not import either console's service: that is what keeps the graph
    // `admin -> platform-users <- superadmin` acyclic rather than a cycle.
    expect(source).not.toMatch(/['"]\.\/admin\.service\.js['"]/);
    expect(source).not.toMatch(/['"]\.\/superadmin\.service\.js['"]/);
    expect(source).toMatch(/platform-stats\.service\.js/);
  });
});
