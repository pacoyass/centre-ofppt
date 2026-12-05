import { logger } from './logger.js';

export class GeoService {
  /**
   * Fetches the location for a given IP address.
   * Uses ip-api.com (free tier) with a timeout.
   */
  static async getLocation(ip) {
    if (
      ip === '::1' ||
      ip === '127.0.0.1' ||
      ip.startsWith('10.') ||
      ip.startsWith('192.168.') ||
      (ip.startsWith('172.') &&
        (() => {
          const n = Number(ip.split('.')[1]);
          return n >= 16 && n <= 31;
        })())
    ) {
      return 'Local / Private Network';
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1500);

      const res = await fetch(
        `http://ip-api.com/json/${ip}?fields=status,country,city,regionName`,
        { signal: controller.signal },
      );

      clearTimeout(timeout);

      if (!res.ok) return 'Unknown Location';

      const data = await res.json();

      if (data.status !== 'success') return 'Unknown Location';

      return [data.city, data.regionName, data.country]
        .filter(Boolean)
        .join(', ');
    } catch (_err) {
      logger.warn(`[GeoService] Geo lookup failed for ${ip}`);
      return 'Unknown Location';
    }
  }
}
