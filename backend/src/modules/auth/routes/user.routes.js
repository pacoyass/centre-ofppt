import { Router } from 'express';
import { authenticate } from '../../../core/middlewares/auth.middleware.js';
import { upload } from '../../../core/middlewares/upload.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { UserController } from '../controllers/user.controller.js';
import {
  deleteAccountSchema,
  linkAccountSchema,
  unlinkAccountSchema,
  updateEmailPreferencesSchema,
  updateProfileSchema,
} from '../schemas/user.schemas.js';

const router = Router();

/**
 * @route GET /api/users/profile
 * @access Private
 */
router.get('/profile', authenticate, UserController.getProfile);

/**
 * @route PATCH /api/users/profile
 * @access Private
 */
router.patch(
  '/profile',
  authenticate,
  validate(updateProfileSchema),
  UserController.updateProfile,
);

/**
 * @route POST /api/users/avatar
 * @desc Upload a user avatar
 * @access Private
 */
router.post(
  '/avatar',
  authenticate,
  upload.single('avatar'),
  UserController.uploadAvatar,
);

/**
 * @route POST /api/users/accounts
 * @access Private
 */
router.post(
  '/accounts',
  authenticate,
  validate(linkAccountSchema),
  UserController.linkAccount,
);

/**
 * @route DELETE /api/users/accounts/:provider
 * @access Private
 */
router.delete(
  '/accounts/:provider',
  authenticate,
  validate(unlinkAccountSchema),
  UserController.unlinkAccount,
);

/**
 * @route GET /api/users/email-preferences
 * @access Private
 */
router.get(
  '/email-preferences',
  authenticate,
  UserController.getEmailPreferences,
);

/**
 * @route PUT /api/users/email-preferences
 * @access Private
 */
router.put(
  '/email-preferences',
  authenticate,
  validate(updateEmailPreferencesSchema),
  UserController.updateEmailPreferences,
);

/**
 * @route DELETE /api/users/account
 * @desc Delete user account (self-service, requires password)
 * @access Private
 */
router.delete(
  '/account',
  authenticate,
  validate(deleteAccountSchema),
  UserController.deleteAccount,
);

/**
 * @route GET /api/users/export
 * @desc Export all user data (GDPR)
 * @access Private
 */
router.get('/export', authenticate, UserController.exportData);

export default router;
