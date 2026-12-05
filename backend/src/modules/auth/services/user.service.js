import prisma from '../../../core/config/prisma.js';
import { BadRequestError, NotFoundError } from '../../../core/errors/errors.js';
import { roleContextFromUser } from '../../../core/security/roles.js';
import { ActivityLogService } from '../../../core/utils/activity.service.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';
import { comparePassword } from '../../../core/utils/auth.js';
import { EmailService } from '../../../core/utils/email.service.js';

/**
 * The user projection every profile read needs. Shared so the empty-profile
 * fallback below cannot drift from the populated one.
 */
const PROFILE_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  isActive: true,
  createdAt: true,
  mfaEnabled: true,
  mfaRecoveryPending: true,
  roleAssignments: {
    select: {
      role: { select: { id: true, name: true, description: true } },
    },
  },
  authenticators: {
    select: { id: true },
  },
  accounts: {
    select: { provider: true, providerAccountId: true },
  },
};

/**
 * An account with no `Profile` row, shaped exactly like one that has it.
 *
 * Answers the accounts the invitation flow created before it wrote a profile.
 * The account row itself is still required: an id that names no user is a 404,
 * not an empty profile.
 *
 * @param {string} userId
 * @returns {Promise<object>}
 * @throws {NotFoundError} when no such user exists
 */
async function buildEmptyProfile(userId) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: PROFILE_USER_SELECT,
  });

  if (!user) throw new NotFoundError('User not found');

  return {
    id: null,
    userId,
    bio: null,
    avatarUrl: null,
    location: null,
    website: null,
    createdAt: user.createdAt,
    updatedAt: null,
    user,
  };
}

export class UserService {
  /**
   * Gets a user's profile.
   *
   * The profile row is optional. An invited account used to reach
   * `Profile not found`, which sent `fetchUser()` to null and bounced the user
   * back to the sign-in page they had just come from — a closed loop, because
   * that page redirects an authenticated visitor straight back. The invitation
   * flow now creates the row, and this read tolerates accounts that predate it.
   */
  static async getProfile(userId) {
    const profile = await prisma.profile.findUnique({
      where: { userId },
      include: { user: { select: PROFILE_USER_SELECT } },
    });

    const resolved = profile ?? (await buildEmptyProfile(userId));

    // A-1-g: expose the aggregated role set; `role`/`roleId` stay available for
    // legacy single-role consumers.
    const roleContext = roleContextFromUser(resolved.user);

    return {
      ...resolved,
      user: {
        ...resolved.user,
        roleAssignments: undefined,
        role: roleContext.role,
        roleId: roleContext.roleId,
        roles: roleContext.roles,
        userRoles: roleContext.roleDetails,
      },
    };
  }

  /**
   * Updates a user's profile.
   *
   * `upsert`, not `update`. An account created before the provisioning contract
   * (`docs/architecture/account_provisioning_contract.md`) has no `Profile` row,
   * and a plain `update` answers `P2025` — a `500` on saving a bio, for an account
   * that can otherwise sign in and browse. `uploadAvatar` already upserts for the
   * same reason, so this also removes an inconsistency between the two writers.
   *
   * A body that names no profile field still creates the missing row rather than
   * failing. That is deliberate: the row is owed to the account, and "PATCH with
   * nothing to change" is not an error worth inventing a status for.
   */
  static async updateProfile(userId, data) {
    // Built once so the update and create branches can never disagree about which
    // columns this method owns.
    const fields = {
      bio: data.bio,
      avatarUrl: data.avatarUrl,
      location: data.location,
      website: data.website,
    };

    const updatedProfile = await prisma.profile.upsert({
      where: { userId },
      update: fields,
      create: { userId, ...fields },
    });

    await AuditService.log({
      userId,
      action: AuditAction.UPDATE_PROFILE,
      details: { fields: Object.keys(data) },
    });

    await ActivityLogService.log({
      userId,
      action: 'UPDATE_PROFILE',
      description: 'Updated profile details',
    });

    return updatedProfile;
  }

  /**
   * Updates user's display name.
   */
  static async updateName(userId, name) {
    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: { name },
    });

    await AuditService.log({
      userId,
      action: AuditAction.UPDATE_PROFILE,
      details: { field: 'name', newValue: name },
    });

    await ActivityLogService.log({
      userId,
      action: 'UPDATE_NAME',
      description: 'Updated display name',
    });

    return updatedUser;
  }

  /**
   * Uploads and sets a user's avatar image.
   */
  static async uploadAvatar(userId, file) {
    if (!file) throw new BadRequestError('No file uploaded');

    const avatarUrl = `/uploads/${file.filename}`;

    const _profile = await prisma.profile.upsert({
      where: { userId },
      update: { avatarUrl },
      create: { userId, avatarUrl },
    });

    await AuditService.log({
      userId,
      action: AuditAction.UPDATE_PROFILE,
      details: { field: 'avatarUrl' },
    });

    await ActivityLogService.log({
      userId,
      action: 'UPDATE_AVATAR',
      description: 'Updated profile avatar',
    });

    return { avatarUrl };
  }

  static async getEmailPreferences(userId) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { emailPreferences: true },
    });
    if (!user) throw new BadRequestError('User not found');

    const defaults = {
      new_login: true,
      mfa_changes: true,
      mfa_reminder: true,
      account_status: true,
      security_alerts: true,
      team_invitations: true,
    };

    const prefs = user.emailPreferences || {};
    return { ...defaults, ...prefs };
  }

  static async updateEmailPreferences(userId, preferences) {
    const allowed = [
      'new_login',
      'mfa_changes',
      'mfa_reminder',
      'account_status',
      'security_alerts',
      'team_invitations',
    ];
    const sanitized = {};
    for (const key of allowed) {
      if (typeof preferences[key] === 'boolean') {
        sanitized[key] = preferences[key];
      }
    }

    // Merge over stored preferences so a subset update never resets keys the
    // client omitted (email gating treats absent keys as enabled).
    const existing = await prisma.user.findUnique({
      where: { id: userId },
      select: { emailPreferences: true },
    });
    const stored =
      existing?.emailPreferences &&
      typeof existing.emailPreferences === 'object' &&
      !Array.isArray(existing.emailPreferences)
        ? existing.emailPreferences
        : {};
    const merged = { ...stored, ...sanitized };

    await prisma.user.update({
      where: { id: userId },
      data: { emailPreferences: merged },
    });

    await ActivityLogService.log({
      userId,
      action: 'UPDATE_EMAIL_PREFERENCES',
      description: 'Updated email notification preferences',
    });

    return merged;
  }

  /**
   * Links a social account to the user.
   */
  static async linkAccount(userId, provider, providerAccountId) {
    const existing = await prisma.account.findUnique({
      where: {
        provider_providerAccountId: { provider, providerAccountId },
      },
    });

    if (existing && existing.userId !== userId) {
      throw new BadRequestError(
        'This social account is already linked to another user.',
      );
    }

    if (existing && existing.userId === userId) {
      return existing;
    }

    const account = await prisma.account.create({
      data: { userId, provider, providerAccountId, type: 'oauth' },
    });

    await ActivityLogService.log({
      userId,
      action: 'LINK_OAUTH_ACCOUNT',
      description: `Linked ${provider} account`,
    });

    return account;
  }

  /**
   * Unlinks a social account from the user.
   */
  static async unlinkAccount(userId, provider) {
    const account = await prisma.account.findFirst({
      where: { userId, provider },
    });

    if (!account) {
      throw new BadRequestError('Account not found');
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { accounts: true, authenticators: true },
    });

    if (
      !user.password &&
      user.accounts.length <= 1 &&
      user.authenticators.length === 0
    ) {
      throw new BadRequestError(
        'Cannot unlink the only authentication method. Please set a password first.',
      );
    }

    await prisma.account.delete({ where: { id: account.id } });

    await ActivityLogService.log({
      userId,
      action: 'UNLINK_OAUTH_ACCOUNT',
      description: `Unlinked ${provider} account`,
    });
  }

  static async exportUserData(userId) {
    const [
      user,
      profile,
      accounts,
      sessions,
      devices,
      activityLogs,
      auditLogs,
      authenticators,
      notifications,
    ] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          name: true,
          isActive: true,
          emailVerified: true,
          mfaEnabled: true,
          mfaRecoveryPending: true,
          emailPreferences: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.profile.findUnique({
        where: { userId },
        select: { bio: true, avatarUrl: true, location: true, website: true },
      }),
      prisma.account.findMany({
        where: { userId },
        select: { provider: true, providerAccountId: true, type: true },
      }),
      prisma.refreshToken.findMany({
        where: { userId },
        select: {
          id: true,
          createdAt: true,
          expiresAt: true,
          lastUsedAt: true,
          userAgent: true,
          ipAddress: true,
          rememberMe: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.userDevice.findMany({
        where: { userId },
        select: {
          id: true,
          name: true,
          type: true,
          os: true,
          browser: true,
          lastIp: true,
          userAgent: true,
          isTrusted: true,
          lastLoginAt: true,
          createdAt: true,
        },
        orderBy: { lastLoginAt: 'desc' },
      }),
      prisma.activityLog.findMany({
        where: { userId },
        select: {
          id: true,
          action: true,
          description: true,
          metadata: true,
          ipAddress: true,
          userAgent: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 500,
      }),
      prisma.auditLog.findMany({
        where: { userId },
        select: {
          id: true,
          action: true,
          ipAddress: true,
          userAgent: true,
          details: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 500,
      }),
      prisma.authenticator.findMany({
        where: { userId },
        select: {
          id: true,
          name: true,
          provider: true,
          deviceType: true,
          backedUp: true,
          createdAt: true,
          lastUsedAt: true,
        },
      }),
      prisma.notification.findMany({
        where: { userId },
        select: {
          id: true,
          type: true,
          title: true,
          body: true,
          metadata: true,
          read: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
    ]);

    const exportData = {
      exportedAt: new Date().toISOString(),
      user,
      profile,
      connectedAccounts: accounts,
      sessions,
      devices,
      activityLog: activityLogs,
      auditLog: auditLogs,
      passkeys: authenticators,
      notifications,
    };

    await AuditService.log({
      userId,
      action: AuditAction.DATA_EXPORTED,
    });

    await ActivityLogService.log({
      userId,
      action: 'DATA_EXPORTED',
      description: 'Exported account data (GDPR)',
    });

    return exportData;
  }

  static async deleteAccount(userId, password, deviceInfo) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new BadRequestError('User not found');

    if (!user.password) {
      throw new BadRequestError('Cannot delete account. Set a password first.');
    }
    const valid = await comparePassword(password, user.password);
    if (!valid) throw new BadRequestError('Invalid password');

    await prisma.refreshToken.deleteMany({ where: { userId } });

    await prisma.user.update({
      where: { id: userId },
      data: { deletedAt: new Date(), isActive: false },
    });

    await AuditService.log({
      userId,
      action: AuditAction.DELETE_ACCOUNT,
      ipAddress: deviceInfo?.ip,
      userAgent: deviceInfo?.ua,
    });

    await ActivityLogService.log({
      userId,
      action: 'DELETE_ACCOUNT',
      description: 'User deleted their account',
      ipAddress: deviceInfo?.ip,
      userAgent: deviceInfo?.ua,
    });

    // The account is already gone; a provider failure cannot undo it and must
    // not surface to the caller as a failed deletion.
    await EmailService.bestEffort('account-deletion confirmation', () =>
      EmailService.sendAccountDeletionConfirmation(user.email, {
        ipAddress: deviceInfo?.ip,
        userAgent: deviceInfo?.ua,
      }),
    );
  }
}
