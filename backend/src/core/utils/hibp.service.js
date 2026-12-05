import crypto from 'node:crypto';
import { logger } from './logger.js';

/**
 * HaveIBeenPwned Password Check using k-Anonymity
 *
 * This service checks if a password has been exposed in known data breaches
 * using the HIBP Passwords API. The check is done securely:
 * 1. Hash the password with SHA-1
 * 2. Send only the first 5 characters of the hash to HIBP
 * 3. HIBP returns all matching hashes with that prefix
 * 4. We check locally if our full hash is in the list
 *
 * No plaintext or full hash ever leaves the server.
 */

const HIBP_API_URL = 'https://api.pwnedpasswords.com/range';

/**
 * Check if a password has been exposed in a data breach.
 * @param {string} password - The plaintext password to check
 * @returns {Promise<{isBreached: boolean, breachCount: number|null, error?: string}>}
 */
export async function checkPasswordBreach(password) {
  try {
    // Step 1: Hash the password with SHA-1
    const sha1Hash = crypto
      .createHash('sha1')
      .update(password)
      .digest('hex')
      .toUpperCase();

    // Step 2: Split into prefix (first 5 chars) and suffix (rest)
    const prefix = sha1Hash.substring(0, 5);
    const suffix = sha1Hash.substring(5);

    // Step 3: Query HIBP API with the prefix
    const response = await fetch(`${HIBP_API_URL}/${prefix}`, {
      headers: {
        'User-Agent': 'AdvancedAuthSystem-BreachCheck',
      },
    });

    if (!response.ok) {
      logger.error(`HIBP API returned status ${response.status}`);
      return {
        isBreached: false,
        breachCount: null,
        error: 'HIBP API unavailable',
      };
    }

    const responseText = await response.text();

    // Step 4: Parse the response and check for our suffix
    // Response format: "HASH_SUFFIX:COUNT\r\nHASH_SUFFIX:COUNT\r\n..."
    const lines = responseText.split('\r\n');
    for (const line of lines) {
      const [hashSuffix, countStr] = line.split(':');
      if (hashSuffix === suffix) {
        const count = parseInt(countStr, 10);
        logger.info(`Password found in ${count} breaches`);
        return { isBreached: true, breachCount: count };
      }
    }

    // Password not found in breaches
    return { isBreached: false, breachCount: 0 };
  } catch (error) {
    logger.error('Error checking password', { error: error.message });
    // Fail open: don't block registration if HIBP is unavailable
    return { isBreached: false, breachCount: null, error: error.message };
  }
}
