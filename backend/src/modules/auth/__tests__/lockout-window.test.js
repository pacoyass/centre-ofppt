import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * How long a password lockout lasts, and what it costs.
 *
 * The lock is global to the account and reachable from any address, so it is also
 * a denial-of-service lever: `authLimiter` permits ten requests per fifteen
 * minutes per address, which is two complete lockout cycles, so a handful of
 * requests per window can keep a known account locked more or less permanently.
 * The window was shortened from thirty minutes to five for that reason.
 *
 * Nothing asserted any of this before -- the suite had no lockout test at all, so
 * the duration and the messages that quote it could drift apart silently.
 */
const v7 = vi.hoisted(() => ({ store: {}, calls: [], failOn: undefined }));

vi.mock('../../../core/config/prisma.js', async () => {
  const { createV7DbFake } = await import(
    '../../../__tests__/helpers/v7-db-fake.js'
  );
  return { default: createV7DbFake(v7).prisma };
});

vi.mock('../../../core/utils/email.service.js', () => ({
  EmailService: {
    bestEffort: async (_label, send) => {
      try {
        return await send();
      } catch {
        return false;
      }
    },
    sendNewLoginAlert: vi.fn(),
    sendMfaAlert: vi.fn(),
    sendWelcomeEmail: vi.fn(),
    sendVerificationEmail: vi.fn(),
    sendPasswordResetEmail: vi.fn(),
    sendMfaRecoveryEmail: vi.fn(),
    sendInvitationEmail: vi.fn(),
  },
}));

vi.mock('../../../core/utils/geo.service.js', () => ({
  GeoService: {
    getLocation: vi
      .fn()
      .mockResolvedValue({ city: 'Test City', country: 'Test Country' }),
  },
}));

vi.mock('../../../core/utils/device.service.js', () => ({
  DeviceService: {
    trackDevice: vi.fn().mockResolvedValue({ isNew: false }),
    parseUA: vi.fn().mockReturnValue({ os: 'TestOS', browser: 'TestBrowser' }),
  },
}));

vi.mock('../../../utils/push.js', () => ({
  PushService: { sendNotification: vi.fn() },
}));

// The lock path is only reachable on a wrong password, so the comparator is
// false by default here -- the opposite of the sibling suite.
vi.mock('../../../core/utils/auth.js', () => ({
  comparePassword: vi.fn().mockResolvedValue(false),
  hashPassword: vi.fn().mockResolvedValue('hashed-password'),
  generateAccessToken: vi.fn().mockReturnValue('mock-access-token'),
  generateRefreshToken: vi.fn().mockReturnValue('mock-refresh-token'),
  hashToken: vi.fn().mockReturnValue('hashed-token'),
  verifyRefreshToken: vi.fn().mockReturnValue({ userId: 'user-1' }),
}));

vi.mock('uuid', () => ({ v4: vi.fn().mockReturnValue('mock-uuid') }));

vi.mock('../../../queues/notification.queue.js', () => ({
  addNotificationJob: vi.fn(),
}));

// Reached only when the lock is set. Left real, it would try to write a model the
// shared fake does not carry.
vi.mock('../services/notification.service.js', () => ({
  NotificationService: { create: vi.fn().mockResolvedValue(undefined) },
}));

let AuthService;
let MAX_FAILED_ATTEMPTS;
let LOCK_TIME_MS;
let LOCK_TIME_MINUTES;

/** Row shaped like the columns the service selects. */
const mockUser = (overrides) => ({
  id: 'user-1',
  name: 'Test User',
  email: 'test@example.com',
  phone: null,
  password: 'hashed-password',
  isActive: true,
  emailVerified: new Date('2026-01-01T00:00:00Z'),
  mfaEnabled: false,
  mfaSecret: null,
  mfaRecoveryPending: false,
  failedLoginAttempts: 0,
  lockUntil: null,
  deletedAt: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  ...overrides,
});

const device = { ip: '127.0.0.1', ua: 'test' };

const attemptLogin = () =>
  AuthService.login(
    { email: 'test@example.com', password: 'wrong-password' },
    device,
  );

beforeAll(async () => {
  const mod = await import('../services/auth.service.js');
  AuthService = mod.AuthService;
  MAX_FAILED_ATTEMPTS = mod.MAX_FAILED_ATTEMPTS;
  LOCK_TIME_MS = mod.LOCK_TIME_MS;
  LOCK_TIME_MINUTES = mod.LOCK_TIME_MINUTES;
});

beforeEach(() => {
  vi.clearAllMocks();
  v7.failOn = undefined;
  for (const model of Object.keys(v7.store)) delete v7.store[model];
  v7.calls.length = 0;
  v7.store.User = [mockUser()];
});

describe('the lockout window', () => {
  it('is five minutes, not thirty', () => {
    // Pinned because the number is the whole point of the DoS trade-off: it is
    // what bounds how long one caller can keep a known account unusable.
    expect(LOCK_TIME_MS).toBe(5 * 60 * 1000);
    expect(LOCK_TIME_MINUTES).toBe(5);
  });

  it('keeps the attempt ceiling where it was', () => {
    expect(MAX_FAILED_ATTEMPTS).toBe(5);
  });
});

describe('reaching the ceiling', () => {
  it('sets the lock one window ahead, and says so', async () => {
    let lastError;

    for (let attempt = 1; attempt <= MAX_FAILED_ATTEMPTS; attempt += 1) {
      lastError = await attemptLogin().catch((error) => error);
    }

    // The fifth failure locks rather than counting down.
    expect(lastError).toBeDefined();
    expect(String(lastError.message)).toContain(
      `locked for ${LOCK_TIME_MINUTES} minutes`,
    );
    expect(String(lastError.message)).not.toContain('30 minutes');

    // The write is real: the shared fake applies it to the row.
    const row = v7.store.User[0];
    expect(row.lockUntil).toBeInstanceOf(Date);

    const windowMs = row.lockUntil.getTime() - Date.now();
    expect(windowMs).toBeGreaterThan(LOCK_TIME_MS - 5000);
    expect(windowMs).toBeLessThanOrEqual(LOCK_TIME_MS);

    // The counter resets as it locks, so the next window starts clean.
    expect(row.failedLoginAttempts).toBe(0);
  });

  it('refuses a locked account before comparing the password, and quotes the remainder', async () => {
    // Locked five minutes out, so the remainder reads as five rather than four.
    v7.store.User = [
      mockUser({ lockUntil: new Date(Date.now() + LOCK_TIME_MS) }),
    ];

    const error = await attemptLogin().catch((caught) => caught);

    expect(String(error.message)).toContain('Account locked. Try again in');
    expect(String(error.message)).toContain(`${LOCK_TIME_MINUTES} minutes`);
    // Nothing was compared, so nothing was written.
    expect(
      v7.calls.filter((call) => call.model === 'User' && call.op === 'update'),
    ).toHaveLength(0);
  });

  it('does not lock before the ceiling is reached', async () => {
    for (let attempt = 1; attempt < MAX_FAILED_ATTEMPTS; attempt += 1) {
      const error = await attemptLogin().catch((caught) => caught);
      expect(String(error.message)).toContain('attempts remaining');
    }

    expect(v7.store.User[0].lockUntil).toBeNull();
    expect(v7.store.User[0].failedLoginAttempts).toBe(MAX_FAILED_ATTEMPTS - 1);
  });
});

describe('the messages cannot drift from the value', () => {
  const services = [
    '../services/auth.service.js',
    '../services/student-credential.service.js',
  ];

  it.each(services)('%s quotes no hard-coded duration', (relative) => {
    const source = fs.readFileSync(
      path.resolve(import.meta.dirname, relative),
      'utf8',
    );

    // A literal here is how the two drifted before: the constant moved and the
    // text kept promising the old window.
    expect(source).not.toMatch(/locked for \d+ minutes/);
    expect(source).toMatch(/locked for \$\{LOCK_TIME_MINUTES\} minutes/);
  });
});
