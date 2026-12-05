import { NotificationService } from '../services/notification.service.js';

export class NotificationController {
  static async list(req, res, next) {
    try {
      const userId = req.user.userId;
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(
        50,
        Math.max(1, parseInt(req.query.limit, 10) || 20),
      );
      const result = await NotificationService.list(userId, { page, limit });
      res.json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  }

  static async getUnreadCount(req, res, next) {
    try {
      const userId = req.user.userId;
      const count = await NotificationService.getUnreadCount(userId);
      res.json({ status: 'success', data: { count } });
    } catch (error) {
      next(error);
    }
  }

  static async markRead(req, res, next) {
    try {
      const userId = req.user.userId;
      const { id } = req.params;
      await NotificationService.markRead(userId, id);
      res.json({ status: 'success', message: 'Notification marked as read' });
    } catch (error) {
      next(error);
    }
  }

  static async markAllRead(req, res, next) {
    try {
      const userId = req.user.userId;
      await NotificationService.markAllRead(userId);
      res.json({
        status: 'success',
        message: 'All notifications marked as read',
      });
    } catch (error) {
      next(error);
    }
  }

  static async remove(req, res, next) {
    try {
      const userId = req.user.userId;
      const { id } = req.params;
      await NotificationService.delete(userId, id);
      res.json({ status: 'success', message: 'Notification deleted' });
    } catch (error) {
      next(error);
    }
  }
}
