import { Router } from 'express';
import { authenticate } from '../../../core/middlewares/auth.middleware.js';
import { ActivityLogController } from '../controllers/activity.controller.js';

const router = Router();

/**
 * @route GET /api/auth/activity
 * @desc Get authenticated user's activity history
 * @access Private
 */
router.get('/', authenticate, ActivityLogController.getMyActivity);

export default router;
