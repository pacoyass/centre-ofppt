import { isRedisAvailable, redisConnection } from '../../queues/connection.js';
import { logger } from '../utils/logger.js';

// In-memory fallback for local development without Redis
const localCache = new Map();

export const cache = {
  /**
   * Set value in cache
   */
  set: async (key, value, ttl = 3600) => {
    try {
      if (!isRedisAvailable) {
        localCache.set(key, { value, expires: Date.now() + ttl * 1000 });
        return;
      }
      const stringValue = JSON.stringify(value);
      await redisConnection.set(key, stringValue, 'EX', ttl);
    } catch (err) {
      logger.error(`Cache Set Error [${key}]: ${err.message}`);
    }
  },

  /**
   * Get value from cache
   */
  get: async (key) => {
    try {
      if (!isRedisAvailable) {
        const item = localCache.get(key);
        if (!item) return null;
        if (Date.now() > item.expires) {
          localCache.delete(key);
          return null;
        }
        return item.value;
      }
      const value = await redisConnection.get(key);
      return value ? JSON.parse(value) : null;
    } catch (err) {
      logger.error(`Cache Get Error [${key}]: ${err.message}`);
      return null;
    }
  },

  /**
   * Delete key from cache
   */
  del: async (key) => {
    try {
      if (!isRedisAvailable) {
        localCache.delete(key);
        return;
      }
      await redisConnection.del(key);
    } catch (err) {
      logger.error(`Cache Del Error [${key}]: ${err.message}`);
    }
  },

  /**
   * Clear multiple keys by pattern
   */
  clearPattern: async (pattern) => {
    try {
      if (!isRedisAvailable) {
        const regex = new RegExp(pattern.replace('*', '.*'));
        for (const key of localCache.keys()) {
          if (regex.test(key)) localCache.delete(key);
        }
        return;
      }
      const keys = await redisConnection.keys(pattern);
      if (keys.length > 0) {
        await redisConnection.del(keys);
      }
    } catch (err) {
      logger.error(`Cache Clear Pattern Error [${pattern}]: ${err.message}`);
    }
  },
};
