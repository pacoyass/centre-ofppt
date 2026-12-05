import { UnauthorizedError } from '../../../core/errors/errors.js';
import { ActivityLogService } from '../../../core/utils/activity.service.js';

export class ActivityLogController {
  /**
   * GET /api/activity
   * Returns the authenticated user's activity logs.
   */
  static async getMyActivity(req, res, next) {
    try {
      const userId = req.user?.userId;
      if (!userId) {
        throw new UnauthorizedError('Unauthorized', 'AUTH_MISSING');
      }

      const page = parseInt(req.query.page, 10) || 1;
      const limit = parseInt(req.query.limit, 10) || 20;
      const action = req.query.action;

      const logs = await ActivityLogService.getUserActivity(userId, {
        page,
        limit,
        action,
      });

      res.json({
        status: 'success',
        data: {
          logs: logs.items,
          pagination: logs.pagination,
        },
      });
    } catch (error) {
      next(error);
    }
  }
}
