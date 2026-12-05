import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../core/config/prisma.js', () => {
  const _tx = vi.fn();
  const mock = {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    profile: { create: vi.fn() },
    refreshToken: {
      create: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    blacklistedToken: { create: vi.fn() },
    verificationToken: {
      findUnique: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    passwordResetToken: {
      findUnique: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    device: { upsert: vi.fn() },
    userRole: { findUnique: vi.fn() },
    account: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    session: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
    activityLog: { create: vi.fn() },
    auditLog: { create: vi.fn() },
    securityBlacklist: { findFirst: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn((arg) => {
      if (Array.isArray(arg)) return arg;
      const tx = {
        user: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
        profile: { create: vi.fn() },
        account: { create: vi.fn() },
        verificationToken: { create: vi.fn() },
        userRole: { findUnique: vi.fn() },
        activityLog: { create: vi.fn() },
        auditLog: { create: vi.fn() },
        refreshToken: { create: vi.fn() },
      };
      return arg(tx);
    }),
  };
  return { default: mock };
});

vi.mock('../core/utils/email.service.js', () => ({
  EmailService: {
    bestEffort: async (_label, send) => {
      try {
        return await send();
      } catch {
        return false;
      }
    },
    sendVerificationEmail: vi.fn(),
    sendPasswordResetEmail: vi.fn(),
    sendNewLoginAlert: vi.fn(),
  },
}));

vi.mock('../core/utils/geo.service.js', () => ({
  GeoService: {
    getLocation: vi.fn().mockResolvedValue({
      city: 'Test City',
      country: 'Test Country',
    }),
  },
}));

vi.mock('../core/utils/device.service.js', () => ({
  DeviceService: {
    trackDevice: vi.fn().mockResolvedValue({ isNew: false }),
    parseUA: vi.fn().mockReturnValue({ os: 'TestOS', browser: 'TestBrowser' }),
  },
}));

vi.mock('../utils/push.js', () => ({
  PushService: { sendNotification: vi.fn() },
}));

vi.mock('../core/utils/auth.js', () => ({
  comparePassword: vi.fn().mockResolvedValue(true),
  hashPassword: vi.fn().mockResolvedValue('hashed-password'),
  generateAccessToken: vi.fn().mockReturnValue('mock-access-token'),
  generateRefreshToken: vi.fn().mockReturnValue('mock-refresh-token'),
  hashToken: vi.fn().mockReturnValue('hashed-token'),
  verifyRefreshToken: vi.fn().mockReturnValue({ userId: 'user-1' }),
}));

vi.mock('uuid', () => ({ v4: vi.fn().mockReturnValue('mock-uuid') }));

vi.mock('../queues/notification.queue.js', () => ({
  addNotificationJob: vi.fn(),
}));

vi.mock('../core/utils/token.service.js', () => ({
  TokenService: {
    createVerificationToken: vi.fn(),
    createPasswordResetToken: vi.fn(),
  },
}));

vi.mock('../core/utils/audit.service.js', () => ({
  AuditService: { log: vi.fn() },
  AuditAction: {
    LOGIN_SUCCESS: 'LOGIN_SUCCESS',
    UPDATE_PROFILE: 'UPDATE_PROFILE',
    UPDATE_PASSWORD: 'UPDATE_PASSWORD',
    REGISTER_SUCCESS: 'REGISTER_SUCCESS',
  },
}));

vi.mock('../core/utils/activity-log.service.js', () => ({
  ActivityLogService: { log: vi.fn() },
}));

vi.mock('../core/utils/notification.service.js', () => ({
  NotificationService: { create: vi.fn() },
}));

let AuthService;
let TokenService;
let DeviceService;
let EmailService;
let prisma;

const mockUser = (overrides) => ({
  id: 'user-1',
  email: 'test@example.com',
  name: 'Test User',
  password: 'hashed-password',
  isActive: true,
  emailVerified: new Date(),
  mfaEnabled: false,
  mfaSecret: null,
  mfaRecoveryPending: false,
  failedLoginAttempts: 0,
  lockUntil: null,
  deletedAt: null,
  roleId: 'role-1',
  userRole: { id: 'role-1', name: 'user' },
  ...overrides,
});

beforeAll(async () => {
  AuthService = (await import('../modules/auth/services/auth.service.js'))
    .AuthService;
  TokenService = (await import('../core/utils/token.service.js')).TokenService;
  DeviceService = (await import('../core/utils/device.service.js'))
    .DeviceService;
  EmailService = (await import('../core/utils/email.service.js')).EmailService;
  prisma = (await import('../core/config/prisma.js')).default;
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Auth fallback hardening — TokenService', () => {
  describe('password reset — TokenService failure', () => {
    it('fails when TokenService.createPasswordResetToken throws', async () => {
      TokenService.createPasswordResetToken.mockRejectedValue(
        new Error('DB connection lost'),
      );
      prisma.user.findUnique.mockResolvedValue(mockUser());

      await expect(
        AuthService.forgotPassword('test@example.com'),
      ).rejects.toThrow('DB connection lost');

      expect(EmailService.sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it('still returns success for unknown email (no token needed)', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      const result = await AuthService.forgotPassword('unknown@example.com');

      expect(result.success).toBe(true);
      expect(TokenService.createPasswordResetToken).not.toHaveBeenCalled();
      expect(EmailService.sendPasswordResetEmail).not.toHaveBeenCalled();
    });
  });
});

describe('Auth fallback hardening — DeviceService', () => {
  const deviceInfo = {
    ip: '192.168.1.1',
    ua: 'Mozilla/5.0',
    fingerprint: 'fp1',
  };

  describe('login — DeviceService failure', () => {
    it('succeeds with isNew=true and enables alert path', async () => {
      DeviceService.trackDevice.mockRejectedValue(
        new Error('Redis unavailable'),
      );
      prisma.user.findUnique.mockResolvedValue(mockUser());
      prisma.refreshToken.create.mockResolvedValue({});

      const result = await AuthService.login(
        { email: 'test@example.com', password: 'Str0ng!Pass' },
        deviceInfo,
      );

      expect(result).toHaveProperty('accessToken', 'mock-access-token');
      expect(result).toHaveProperty('refreshToken');

      // isNew defaults to true, so new-login alert should fire
      expect(EmailService.sendNewLoginAlert).toHaveBeenCalledTimes(1);
      expect(EmailService.sendNewLoginAlert).toHaveBeenCalledWith(
        'test@example.com',
        expect.objectContaining({
          ip: '192.168.1.1',
          os: 'Unknown',
          browser: 'Unknown',
        }),
        'user-1',
      );
    });
  });

  describe('OAuth login — DeviceService failure', () => {
    it('succeeds with isNew=true and enables alert path', async () => {
      DeviceService.trackDevice.mockRejectedValue(
        new Error('Redis unavailable'),
      );
      prisma.account.findUnique.mockResolvedValue({
        user: mockUser(),
      });

      const result = await AuthService.loginWithOAuth(
        {
          email: 'test@example.com',
          name: 'Test User',
          provider: 'google',
          providerAccountId: 'google-id-123',
          picture: 'https://example.com/avatar.png',
          emailVerified: true,
        },
        deviceInfo,
      );

      expect(result).toHaveProperty('accessToken', 'mock-access-token');

      expect(EmailService.sendNewLoginAlert).toHaveBeenCalledTimes(1);
    });
  });

  describe('Passkey login — DeviceService failure', () => {
    it('succeeds with isNew=true and enables alert path', async () => {
      DeviceService.trackDevice.mockRejectedValue(
        new Error('Redis unavailable'),
      );
      prisma.user.findUnique.mockResolvedValue(mockUser());

      const result = await AuthService.finalizePasskeyLogin(
        'user-1',
        deviceInfo,
        'session-1',
        false,
      );

      expect(result).toHaveProperty('accessToken', 'mock-access-token');

      expect(EmailService.sendNewLoginAlert).toHaveBeenCalledTimes(1);
    });
  });
});
