import { AppError } from '../../../core/errors/errors.js';
import { validateUploadedFile } from '../../../core/middlewares/upload.middleware.js';
import { logger } from '../../../core/utils/logger.js';
import { OAuthService } from '../services/oauth.service.js';
import { UserService } from '../services/user.service.js';

export class UserController {
  /**
   * GET /api/users/profile
   */
  static async getProfile(req, res, next) {
    try {
      const userId = req.user?.userId;
      const profile = await UserService.getProfile(userId);

      logger.debug('getProfile', { userId });

      // 1. Resolve relevant role and permissions (Global vs Tenant)
      // The authenticate and resolveTenant middlewares already did this work!
      const activeRole = req.user.role;
      const permissions = req.user.permissions || [];
      const roles = req.user.roles || [activeRole];

      logger.debug('getProfile', { userId, activeRole });

      // 2. Flatten the profile for the frontend DTO
      const flattenedUser = {
        ...profile.user,
        role: activeRole,
        roleId: req.user.roleId,
        roles,
        permissions, // NEW: Include the granular permission set
        bio: profile.bio,
        location: profile.location,
        website: profile.website,
        avatarUrl: profile.avatarUrl,
      };

      res.json({ status: 'success', data: { user: flattenedUser } });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/users/profile
   */
  static async updateProfile(req, res, next) {
    try {
      const userId = req.user?.userId;
      const profile = await UserService.updateProfile(userId, req.body);

      if (req.body.name) {
        await UserService.updateName(userId, req.body.name);
      }

      res.json({
        status: 'success',
        data: profile,
        message: 'Profile updated successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/users/avatar
   * Upload a user avatar image.
   */
  static async uploadAvatar(req, res, next) {
    try {
      const userId = req.user?.userId;
      const file = req.file;
      if (!file) throw new AppError('No file uploaded', 400);
      validateUploadedFile(file.path, file.mimetype);
      const result = await UserService.uploadAvatar(userId, file);
      res.json({
        status: 'success',
        data: result,
        message: 'Avatar uploaded successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/users/accounts
   */
  static async linkAccount(req, res, next) {
    try {
      const userId = req.user?.userId;
      const { provider, token, nonce } = req.body;

      if (!provider || !token || !nonce) {
        throw new AppError('Provider, token, and nonce are required', 400);
      }

      if (provider !== 'google') {
        throw new AppError('Invalid provider', 400);
      }
      const profile = await OAuthService.verifyGoogleToken(token, nonce);

      await UserService.linkAccount(
        userId,
        profile.provider,
        profile.providerAccountId,
      );

      res.json({
        status: 'success',
        message: `${provider} account linked successfully`,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/users/email-preferences
   */
  static async getEmailPreferences(req, res, next) {
    try {
      const userId = req.user?.userId;
      const prefs = await UserService.getEmailPreferences(userId);
      res.json({ status: 'success', data: { preferences: prefs } });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PUT /api/users/email-preferences
   */
  static async updateEmailPreferences(req, res, next) {
    try {
      const userId = req.user?.userId;
      const prefs = await UserService.updateEmailPreferences(
        userId,
        req.body.emailPreferences || {},
      );
      res.json({
        status: 'success',
        data: { preferences: prefs },
        message: 'Email preferences updated',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/users/accounts/:provider
   */
  static async unlinkAccount(req, res, next) {
    try {
      const userId = req.user?.userId;
      const { provider } = req.params;

      if (!provider) {
        throw new AppError('Provider is required', 400);
      }

      await UserService.unlinkAccount(userId, provider);

      res.json({
        status: 'success',
        message: `${provider} account unlinked successfully`,
      });
    } catch (error) {
      next(error);
    }
  }

  static async deleteAccount(req, res, next) {
    try {
      const userId = req.user?.userId;
      const { password } = req.body;
      if (!password) throw new AppError('Password is required', 400);

      const deviceInfo = {
        ip: req.ip,
        ua: req.get('User-Agent'),
      };

      await UserService.deleteAccount(userId, password, deviceInfo);

      // C5 / Stage C: the caller clears the cookies (`deleteSession`), so no auth
      // cookie is emitted here.
      res.json({
        status: 'success',
        message: 'Account deleted successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  static async exportData(req, res, next) {
    try {
      const userId = req.user?.userId;
      const data = await UserService.exportUserData(userId);
      res.json({ status: 'success', data });
    } catch (error) {
      next(error);
    }
  }
}
