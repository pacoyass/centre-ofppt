import { BadRequestError } from '../../../core/errors/errors.js';
import { hashToken } from '../../../core/utils/auth.js';
import { DeviceService } from '../../../core/utils/device.service.js';

export class DeviceController {
  /**
   * GET /api/auth/devices
   */
  static async list(req, res, next) {
    try {
      const userId = req.user?.userId;
      const devices = await DeviceService.listUserDevices(userId);
      const currentUserAgent = req.headers['user-agent'] || 'Unknown';

      // Map devices to add isCurrent flag
      const devicesWithMeta = devices.map((d) => ({
        ...d,
        isCurrent: d.userAgent === currentUserAgent,
      }));

      res.json({ status: 'success', data: devicesWithMeta });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/auth/devices/:id
   */
  static async revoke(req, res, next) {
    try {
      const userId = req.user?.userId;
      const { id } = req.params;
      await DeviceService.deleteDevice(userId, id);
      res.json({ status: 'success', message: 'Device revoked successfully' });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/auth/devices
   */
  static async revokeOthers(req, res, next) {
    try {
      const userId = req.user?.userId;
      const refreshToken = req.cookies?.refreshToken;

      if (!refreshToken) {
        throw new BadRequestError(
          'No active session found',
          'NO_ACTIVE_SESSION',
        );
      }

      const currentTokenHash = hashToken(refreshToken);
      await DeviceService.revokeAllOtherDevices(userId, currentTokenHash);
      res.json({
        status: 'success',
        message: 'All other devices revoked successfully',
      });
    } catch (error) {
      next(error);
    }
  }
}
