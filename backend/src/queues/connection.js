import { Redis } from 'ioredis';
import { config } from '../core/config/index.js';
import { logger } from '../core/utils/logger.js';

const redisOptions = config.redis.url
  ? config.redis.url
  : {
      host: config.redis.host,
      port: config.redis.port,
      password: config.redis.password,
    };

const redisConnectionOptions = {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
  lazyConnect: !config.redis.enabled,
  retryStrategy(times) {
    const delay = Math.min(times * 50, 2000);
    return delay;
  },
};

export let isRedisAvailable = false;
export const redisConnection = new Redis(redisOptions, redisConnectionOptions);

redisConnection.on('error', (err) => {
  if (isRedisAvailable) {
    logger.error('Redis Connection Lost:', err.message);
    isRedisAvailable = false;
  }
});

redisConnection.on('connect', () => {
  logger.info('Redis connection established');
});

redisConnection.on('ready', () => {
  isRedisAvailable = true;
  logger.info('Redis is Ready and available');
});

export async function closeRedisConnection() {
  isRedisAvailable = false;
  if (redisConnection.status !== 'end') {
    await redisConnection.quit().catch(() => redisConnection.disconnect());
  }
}
