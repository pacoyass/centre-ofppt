import prisma from '../../../core/config/prisma.js';

export class NotificationService {
  static async create(userId, { type, title, body, metadata }) {
    // `undefined` omits the column, so metadata is spread only when the caller
    // actually supplied it.
    return prisma.notification.create({
      data: {
        userId,
        type,
        title,
        body,
        ...(metadata ? { metadata } : {}),
      },
    });
  }

  static async list(userId, { page = 1, limit = 20 } = {}) {
    const skip = (page - 1) * limit;
    const [notifications, total] = await Promise.all([
      prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.notification.count({ where: { userId } }),
    ]);
    return {
      notifications,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  static async getUnreadCount(userId) {
    return prisma.notification.count({ where: { userId, read: false } });
  }

  static async markRead(userId, notificationId) {
    await prisma.notification.updateMany({
      where: { id: notificationId, userId },
      data: { read: true },
    });
  }

  static async markAllRead(userId) {
    await prisma.notification.updateMany({
      where: { userId, read: false },
      data: { read: true },
    });
  }

  static async delete(userId, notificationId) {
    await prisma.notification.deleteMany({
      where: { id: notificationId, userId },
    });
  }
}
