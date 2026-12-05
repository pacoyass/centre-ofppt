import { Router } from 'express';

import {
  authenticate,
  authorize,
  requirePermission,
} from '../../../core/middlewares/auth.middleware.js';
import { DashboardController } from '../controllers/dashboard.controller.js';

/**
 * `/api/dashboard` — `api_contracts.md` § 9.
 *
 * ## The chain
 *
 * `authenticate` + `authorize('TEACHER')` + `requirePermission('assessments:read')`.
 * The dashboard reports on assessments and their results, so it needs the
 * permission that reading an assessment needs; a teacher without it gets `403`
 * before any query runs. Ownership is not a parameter here — `teacherId` comes
 * from the session and every query in `DashboardService` is scoped by it, so
 * there is no id a caller could supply to widen the view (BR-10.1).
 *
 * ## No query parameters
 *
 * § 9 documents none, and BR-10.3's "unless a teacher-only filter says otherwise"
 * names a filter the contract never specifies. The route therefore declares no
 * query schema and the service takes no filter: an invented parameter here would
 * be an invented metric definition.
 *
 * ## Admin and superadmin are different surfaces
 *
 * The platform-wide console lives under `/api/superadmin/*` and reads
 * `platform-stats.service.js`; it is not reachable from here and this router does
 * not touch it. Two audiences, two scopes, two modules — merging them would put a
 * cross-tenant query one permission check away from a teacher.
 */

const router = Router();

const readChain = [
  authenticate,
  authorize('TEACHER'),
  requirePermission('assessments:read'),
];

router.get('/teacher', ...readChain, DashboardController.getTeacherDashboard);

export default router;
