import prisma from '../config/prisma.js';
import { logger } from './logger.js';

/**
 * Purges expired refresh tokens and blacklisted tokens from the database.
 */
export async function cleanupExpiredTokens() {
  try {
    const now = new Date();

    // delete expired refresh tokens (sessions)
    const deletedSessions = await prisma.refreshToken.deleteMany({
      where: {
        expiresAt: {
          lt: now,
        },
      },
    });

    // delete expired blacklisted tokens to keep the table clean
    const deletedBlacklist = await prisma.blacklistedToken.deleteMany({
      where: {
        expiresAt: {
          lt: now,
        },
      },
    });

    if (deletedSessions.count > 0 || deletedBlacklist.count > 0) {
      logger.info(
        `[Cleanup] Purged ${deletedSessions.count} expired sessions and ${deletedBlacklist.count} expired blacklisted tokens.`,
      );
    }
  } catch (error) {
    logger.error('[Cleanup] Failed to purge expired tokens:', error);
  }
}

/**
 * Starts a periodic cleanup job.
 * @param {number} intervalMs - Interval in milliseconds (default: 6 hours)
 */
export function startTokenCleanupTask(intervalMs = 6 * 60 * 60 * 1000) {
  logger.info(
    `[Cleanup] Starting background token cleanup task (Interval: ${intervalMs / (1000 * 60 * 60)}h)`,
  );

  // Initial cleanup
  cleanupExpiredTokens();

  // Schedule periodic cleanup
  return setInterval(cleanupExpiredTokens, intervalMs);
}
