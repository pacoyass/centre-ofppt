import crypto from 'node:crypto';
import { UAParser } from 'ua-parser-js';

import prisma from '../config/prisma.js';
import { ActivityLogService } from './activity.service.js';
import { AuditAction, AuditService } from './audit.service.js';
import { logger } from './logger.js';

export class DeviceService {
  /**
   * Centralized User-Agent parsing with specialized detection for API clients.
   */
  /**
   * Centralized User-Agent parsing with specialized detection for API clients.
   */
  static parseUA(ua) {
    // High-level senior strategy: specialized detection for developer tools
    if (ua.includes('PostmanRuntime')) {
      return { os: 'Postman', browser: 'API Client' };
    }
    if (ua.includes('curl')) {
      return { os: 'curl', browser: 'CLI Client' };
    }
    if (
      ua.includes('axios') ||
      ua.includes('node-fetch') ||
      ua.includes('undici')
    ) {
      return { os: 'Node.js', browser: 'HTTP Library' };
    }

    const parser = new UAParser(ua);
    const result = parser.getResult();
    return {
      os: result.os.name || 'Unknown OS',
      browser: result.browser.name || 'Unknown Browser',
    };
  }

  /**
   * Tracks a device for a user.
   * Upserts based on a hashed device identifier (userAgent proxy).
   */
  static async trackDevice(userId, deviceInfo) {
    const ua = deviceInfo.ua || 'Unknown';
    const fingerprint = deviceInfo.fingerprint || '';

    // Create a unique device ID by hashing BOTH the fingerprint and UA
    // This ensures the same browser on different machines is detected as different devices
    const deviceIdentifier = `${fingerprint}|${ua}`;
    const deviceId = crypto
      .createHash('md5')
      .update(deviceIdentifier)
      .digest('hex');

    logger.info(
      `Tracking Device: User=${userId}, Fingerprint=${fingerprint.substring(0, 8)}..., UA=${ua.substring(0, 30)}..., Hash=${deviceId}`,
    );

    const { os: osName, browser: browserName } = DeviceService.parseUA(ua);

    const existingDevice = await prisma.userDevice.findUnique({
      where: { userId_deviceId: { userId, deviceId } },
    });

    if (!existingDevice) {
      logger.info(`New Device Detected for User=${userId}`);

      await AuditService.log({
        userId,
        action: AuditAction.NEW_DEVICE_DETECTED,
        ipAddress: deviceInfo.ip,
        userAgent: ua,
        details: { os: osName, browser: browserName },
      });

      await ActivityLogService.log({
        userId,
        action: 'NEW_DEVICE_DETECTED',
        description: `Login from a new device: ${osName} / ${browserName}`,
        ipAddress: deviceInfo.ip,
        userAgent: ua,
      });
    }

    const upserted = await prisma.userDevice.upsert({
      where: { userId_deviceId: { userId, deviceId } },
      update: {
        lastIp: deviceInfo.ip,
        userAgent: ua,
        os: osName,
        browser: browserName,
        fingerprint: deviceInfo.fingerprint,
        lastLoginAt: new Date(),
      },
      create: {
        userId,
        deviceId,
        userAgent: ua,
        os: osName,
        browser: browserName,
        lastIp: deviceInfo.ip,
        fingerprint: deviceInfo.fingerprint,
        lastLoginAt: new Date(),
      },
    });
    logger.info(`Device Upserted: ID=${upserted.id}, IsNew=${!existingDevice}`);
    return { device: upserted, isNew: !existingDevice };
  }

  /**
   * Lists all active sessions (refresh tokens) for a user.
   * Each active RefreshToken represents a distinct logged-in session.
   */
  static async listUserDevices(userId) {
    const sessions = await prisma.refreshToken.findMany({
      where: { userId, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });

    // Parse User-Agent for each session to get OS/Browser info
    return sessions.map((session) => {
      const ua = session.userAgent || 'Unknown';
      const { os, browser } = DeviceService.parseUA(ua);

      return {
        id: session.id,
        userAgent: ua,
        os,
        browser,
        lastIp: session.ipAddress || '::1',
        fingerprint: session.fingerprint,
        lastLoginAt: session.createdAt,
      };
    });
  }

  /**
   * Revokes a specific session (refresh token) by ID.
   * @param userId - User ID for authorization
   * @param sessionId - RefreshToken ID to revoke
   */
  static async deleteDevice(userId, sessionId) {
    // Fetch the session to verify ownership and get metadata
    const session = await prisma.refreshToken.findUnique({
      where: { id: sessionId },
    });

    if (!session || session.userId !== userId) {
      return null; // Not found or unauthorized
    }

    // Parse UA for logging
    const ua = session.userAgent || 'Unknown';
    const { os: osName, browser: browserName } = DeviceService.parseUA(ua);
    const fingerprint = session.fingerprint || '';

    // IMPORTANT: Calculate deviceId using the same logic as trackDevice
    const deviceIdentifier = `${fingerprint}|${ua}`;
    const deviceId = crypto
      .createHash('md5')
      .update(deviceIdentifier)
      .digest('hex');

    await Promise.all([
      prisma.refreshToken.delete({ where: { id: sessionId } }),
      // Only delete the UserDevice mapping if this was the LAST session for this UA/Device
      prisma.refreshToken
        .findFirst({
          where: {
            userId,
            userAgent: ua,
            id: { not: sessionId },
            expiresAt: { gt: new Date() },
          },
        })
        .then((otherSession) => {
          if (!otherSession) {
            return prisma.userDevice.deleteMany({
              where: { userId, deviceId },
            });
          }
        })
        .catch(() => {}), // Ignore if not found or errors
      prisma.blacklistedToken
        .create({
          data: {
            tokenHash: session.tokenHash,
            userId,
            expiresAt: session.expiresAt,
            reason: 'Manual device revocation',
          },
        })
        .catch(() => {}), // Ignore duplicate errors
    ]);

    // Log Activity
    await ActivityLogService.log({
      userId,
      action: 'DEVICE_REVOKED',
      description: `Revoked and removed session for ${osName} / ${browserName}`,
      userAgent: session.userAgent || undefined,
    });

    return session;
  }

  /**
   * Revokes all sessions for a user except the current one.
   * @param userId - User ID
   * @param currentTokenHash - Hash of the current refresh token to preserve
   */
  static async revokeAllOtherDevices(userId, currentTokenHash) {
    // Get all other sessions first for blacklisting
    const otherSessions = await prisma.refreshToken.findMany({
      where: { userId, tokenHash: { not: currentTokenHash } },
    });

    // Hard delete and blacklist all other sessions
    await Promise.all([
      prisma.refreshToken.deleteMany({
        where: { userId, tokenHash: { not: currentTokenHash } },
      }),
      ...otherSessions.map((session) =>
        prisma.blacklistedToken
          .create({
            data: {
              tokenHash: session.tokenHash,
              userId,
              expiresAt: session.expiresAt,
              reason: 'Revoked all other sessions',
            },
          })
          .catch(() => {}),
      ),
    ]);

    // Log Activity
    if (otherSessions.length > 0) {
      await ActivityLogService.log({
        userId,
        action: 'ALL_SESSIONS_REVOKED',
        description: `Terminated ${otherSessions.length} other active session(s)`,
      });
    }

    return { count: otherSessions.length };
  }
}
