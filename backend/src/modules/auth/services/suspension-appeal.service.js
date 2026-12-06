import prisma from '../../../core/config/prisma.js';
import { TokenService } from '../../../core/utils/token.service.js';

/**
 * Keeps the email-link exchange separate from login. A valid result contains no
 * account fields: the link holder receives only a short-lived page grant.
 */
export class SuspensionAppealService {
  static async inspect(rawToken) {
    const link = await TokenService.findSuspensionAppealToken(rawToken);
    if (!link) return { valid: false };

    const account = await prisma.user.findUnique({
      where: { id: link.userId },
      select: { isActive: true },
    });

    return { valid: account?.isActive === false };
  }

  static async exchange(rawToken) {
    return prisma.$transaction(async (tx) => {
      const consumed = await TokenService.consumeSuspensionAppealToken(
        rawToken,
        tx,
      );
      if (!consumed) return null;

      const account = await tx.user.findUnique({
        where: { id: consumed.userId },
        select: { isActive: true },
      });
      if (account?.isActive !== false) return null;

      return TokenService.createSuspensionAppealGrant(consumed.userId, tx);
    });
  }

  static async validateGrant(rawGrant) {
    const grant = await TokenService.findSuspensionAppealGrant(rawGrant);
    if (!grant) return { valid: false };

    const account = await prisma.user.findUnique({
      where: { id: grant.userId },
      select: { isActive: true },
    });

    return { valid: account?.isActive === false };
  }
}
