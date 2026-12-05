import prisma from '../../../core/config/prisma.js';
import { ForbiddenError } from '../../../core/errors/errors.js';

class SecurityService {
  /**
   * Check if any identifier is blacklisted
   * @param {Object} identifiers - { ip, fingerprint, email }
   */
  async checkBlacklist({ ip, fingerprint, email }) {
    if (!ip && !fingerprint && !email) return;

    // Each identifier is probed as `type = X AND value = Y`; the probes are
    // OR-ed together, then narrowed to entries that are still active.
    const probes = [];
    if (ip) probes.push({ type: 'IP', value: ip });
    if (fingerprint) probes.push({ type: 'FINGERPRINT', value: fingerprint });
    if (email) probes.push({ type: 'EMAIL_PATTERN', value: email });

    const blacklisted = await prisma.securityBlacklist.findFirst({
      where: {
        AND: [
          probes.length === 1 ? probes[0] : { OR: probes },
          { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        ],
      },
    });

    if (blacklisted) {
      throw new ForbiddenError(
        `Access denied: This ${blacklisted.type.toLowerCase()} has been restricted from the platform. Reason: ${blacklisted.reason || 'None provided'}`,
      );
    }
  }

  /**
   * Add an identifier to the blacklist
   * @param {Object} data - { type, value, reason, expiresAt }
   */
  async addToBlacklist({ type, value, reason, expiresAt }) {
    const expires = expiresAt ? new Date(expiresAt) : null;

    // `value` is `@unique` on the model, which is the upsert's conflict target.
    return await prisma.securityBlacklist.upsert({
      where: { value },
      update: { type, reason, expiresAt: expires },
      create: { type, value, reason, expiresAt: expires },
    });
  }

  /**
   * Remove from blacklist
   */
  async removeFromBlacklist(value) {
    return await prisma.securityBlacklist.delete({ where: { value } });
  }

  /**
   * Get all blacklisted items
   */
  async getBlacklist() {
    return await prisma.securityBlacklist.findMany({
      orderBy: { createdAt: 'desc' },
    });
  }
}

export default new SecurityService();
