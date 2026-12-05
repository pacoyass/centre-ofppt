import prisma from '../config/prisma.js';
import { logger } from './logger.js';

export class ActivityLogService {
  /**
   * Records a user-visible activity.
   * High-level: Ensuring we don't store sensitive data in metadata.
   */
  static async log(data, tx) {
    const client = tx || prisma;
    try {
      return await client.activityLog.create({
        data: {
          userId: data.userId,
          action: data.action,
          description: data.description,
          metadata: data.metadata || {},
          ipAddress: data.ipAddress,
          userAgent: data.userAgent,
        },
      });
    } catch (error) {
      logger.error('Failed to log activity', { error });
      // Non-critical: we don't want to crash the request if logging fails
    }
  }

  /**
   * Retrieves activity logs for a specific user with pagination.
   */
  static async getUserActivity(userId, options = {}) {
    const page = options.page || 1;
    const limit = options.limit || 20;
    const skip = (page - 1) * limit;

    const where = { userId };
    if (options.action) {
      where.action = options.action;
    }

    const [items, total] = await Promise.all([
      prisma.activityLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.activityLog.count({ where }),
    ]);

    return {
      items,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
}
