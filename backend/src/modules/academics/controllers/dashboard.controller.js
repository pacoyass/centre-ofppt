import { toTeacherDashboardDTO } from '../serializers/dashboard.serializer.js';
import { DashboardService } from '../services/dashboard.service.js';

/**
 * Teacher dashboard — `api_contracts.md` § 9.
 *
 * Thin, like every other controller: the teacher comes from `req.user.userId`
 * (populated by `authenticate`), the service owns ownership and every
 * definition, and the serializer shapes the response. No identifier is read from
 * the request — this endpoint takes no parameters at all, which is what makes
 * "never across teachers" true by construction rather than by a check.
 */
export class DashboardController {
  /** `GET /api/dashboard/teacher` */
  static async getTeacherDashboard(req, res, next) {
    try {
      const dashboard = await DashboardService.getTeacherDashboard({
        teacherId: req.user?.userId,
      });

      return res.json({
        status: 'success',
        data: toTeacherDashboardDTO(dashboard),
      });
    } catch (error) {
      return next(error);
    }
  }
}
