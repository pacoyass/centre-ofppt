import { Router } from 'express';
import { authenticate } from '../../../core/middlewares/auth.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { NotificationController } from '../controllers/notification.controller.js';
import {
  markReadSchema,
  removeNotificationSchema,
} from '../schemas/notification.schemas.js';

const router = Router();

router.get('/', authenticate, NotificationController.list);
router.get(
  '/unread-count',
  authenticate,
  NotificationController.getUnreadCount,
);
router.patch(
  '/:id/read',
  authenticate,
  validate(markReadSchema),
  NotificationController.markRead,
);
router.patch('/read-all', authenticate, NotificationController.markAllRead);
router.delete(
  '/:id',
  authenticate,
  validate(removeNotificationSchema),
  NotificationController.remove,
);

export default router;
