import webpush from 'web-push';
import { config } from '../core/config/index.js';
import { logger } from '../core/utils/logger.js';

if (config.vapid.publicKey && config.vapid.privateKey) {
  webpush.setVapidDetails(
    'mailto:admin@nexus.io',
    config.vapid.publicKey,
    config.vapid.privateKey,
  );
} else {
  logger.warn('VAPID keys are missing, Push MFA will not work');
}

export const PushService = {
  sendNotification: async (subscription, payload) => {
    try {
      if (!config.vapid.publicKey)
        throw new Error('VAPID Keys not configured.');
      await webpush.sendNotification(subscription, JSON.stringify(payload));
      return true;
    } catch (error) {
      logger.error('Error sending notification', { error });
      return false;
    }
  },
};
