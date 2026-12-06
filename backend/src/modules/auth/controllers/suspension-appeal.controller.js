import { BadRequestError } from '../../../core/errors/errors.js';
import { SuspensionAppealService } from '../services/suspension-appeal.service.js';

function requireToken(value, label) {
  if (typeof value !== 'string' || !value) {
    throw new BadRequestError(`${label} is required.`);
  }
  return value;
}

export class SuspensionAppealController {
  static async inspect(req, res, next) {
    try {
      const token = requireToken(req.body?.token, 'Appeal token');
      const result = await SuspensionAppealService.inspect(token);
      res.set('Cache-Control', 'no-store');
      res.json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  }

  static async exchange(req, res, next) {
    try {
      const token = requireToken(req.body?.token, 'Appeal token');
      const grant = await SuspensionAppealService.exchange(token);
      res.set('Cache-Control', 'no-store');
      if (!grant)
        return res.json({ status: 'success', data: { valid: false } });

      // This one-time credential travels only to the Next server, which stores
      // it in an HttpOnly cookie and never returns it to the browser UI.
      res.json({
        status: 'success',
        data: {
          valid: true,
          grantToken: grant.token,
          expiresAt: grant.expiresAt,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  static async validateGrant(req, res, next) {
    try {
      const grantToken = requireToken(req.body?.grantToken, 'Appeal grant');
      const result = await SuspensionAppealService.validateGrant(grantToken);
      res.set('Cache-Control', 'no-store');
      res.json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  }
}
