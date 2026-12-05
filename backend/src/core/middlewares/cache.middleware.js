import { cache } from '../services/cache.service.js';
import { logger } from '../utils/logger.js';

/**
 * Higher-order middleware for caching response
 * @param {number} ttl seconds
 */
export const cacheMiddleware = (ttl = 3600) => {
  return async (req, res, next) => {
    // Only cache GET requests
    if (req.method !== 'GET') return next();

    const restaurantId = req.tenant?.id;
    if (!restaurantId) return next();

    const cacheKey = `tenant:${restaurantId}:${req.originalUrl}`;

    try {
      const cachedData = await cache.get(cacheKey);
      if (cachedData) {
        return res.json(cachedData);
      }

      // override res.json to store in cache
      const originalJson = res.json.bind(res);
      res.json = (data) => {
        cache.set(cacheKey, data, ttl);
        return originalJson(data);
      };

      next();
    } catch (err) {
      logger.error(`Cache Middleware Error: ${err.message}`);
      next();
    }
  };
};

/**
 * Helper to clear tenant cache
 */
export const clearTenantCache = async (restaurantId) => {
  await cache.clearPattern(`tenant:${restaurantId}:*`);
  logger.info(`Cache Cleared for Tenant: ${restaurantId}`);
};
