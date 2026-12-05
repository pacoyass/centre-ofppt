import crypto from 'node:crypto';
import { config } from '../config/index.js';
import { getRedisClient } from '../config/redis.js';
import { AppError } from '../errors/errors.js';
import { logger } from '../utils/logger.js';

const CHALLENGE_TTL_SECONDS = 5 * 60; // 5 minutes, mirrors the previous Map TTL

/** Default failure message; a ceremony with another name supplies its own. */
const UNAVAILABLE_MESSAGE =
  'MFA is temporarily unavailable. Please try again shortly.';

/**
 * Storage for one-time challenges consumed by a second request.
 *
 * Two ceremonies use it, separated by `namespace` so their keys never collide:
 * the MFA challenge minted after a credential check, and the WebAuthn challenge
 * that `@simplewebauthn/server` generates for a passkey ceremony.
 *
 * Two modes:
 * - Redis (config.redis.enabled): challenges survive process restarts and are
 *   shared across all backend instances behind a load balancer. Consumption is
 *   decided by an atomic `DEL`, so exactly one instance can consume a challenge.
 * - Memory (default in non-Redis environments): previous behavior, suitable
 *   only for single-instance deployments.
 *
 * Fail-closed policy: when Redis is enabled it is mandatory. If the client is
 * unavailable, issuing throws (the ceremony cannot proceed) and consuming
 * denies. There is never a silent fallback from Redis to memory.
 */
export class MfaChallengeStore {
  constructor({
    mode,
    client,
    ttlSeconds = CHALLENGE_TTL_SECONDS,
    namespace = 'mfa',
    unavailableMessage = UNAVAILABLE_MESSAGE,
  } = {}) {
    this.mode = mode;
    this.redis = mode === 'redis' ? client : null;
    this.memory = mode === 'memory' ? new Map() : null;
    this.ttlSeconds = ttlSeconds;
    // The memory map needs no prefix — each store owns its own map — so only the
    // Redis key carries the namespace.
    this.namespace = namespace;
    this.unavailableMessage = unavailableMessage;
  }

  /**
   * Builds the store from project configuration. Reuses the shared Redis
   * client (same instance used by rate limiting); never constructs a second
   * Redis connection pool.
   */
  static create({
    namespace = 'mfa',
    unavailableMessage = UNAVAILABLE_MESSAGE,
  } = {}) {
    if (!config.redis.enabled) {
      return new MfaChallengeStore({
        mode: 'memory',
        namespace,
        unavailableMessage,
      });
    }
    const client = getRedisClient();
    if (!client) {
      throw new AppError(unavailableMessage, 503);
    }
    return new MfaChallengeStore({
      mode: 'redis',
      client,
      namespace,
      unavailableMessage,
    });
  }

  #redisKey(scope) {
    return `${this.namespace}:challenge:${scope}`;
  }

  async #store(scope, challenge) {
    if (this.mode === 'memory') {
      this.memory.set(scope, {
        challenge,
        expiresAt: Date.now() + this.ttlSeconds * 1000,
      });
      return;
    }

    try {
      await this.redis.set(
        this.#redisKey(scope),
        challenge,
        'EX',
        this.ttlSeconds,
      );
    } catch (err) {
      logger.error('[ChallengeStore] Failed to store challenge in Redis', {
        message: err.message,
      });
      throw new AppError(this.unavailableMessage, 503);
    }
  }

  /**
   * Issues a fresh single-use challenge for the scope, replacing any prior one.
   * Returns the raw challenge (delivered to the client); only the server-side
   * copy is stored.
   */
  async issue(scope) {
    const challenge = crypto.randomBytes(32).toString('hex');
    await this.#store(scope, challenge);
    return challenge;
  }

  /**
   * Stores a challenge the caller generated elsewhere.
   *
   * WebAuthn challenges come from `@simplewebauthn/server`, so `issue` — which
   * mints its own random value — cannot be used for them. Everything else is
   * identical: one single-use slot per scope, the same TTL, the same fail-closed
   * Redis policy.
   */
  async adopt(scope, challenge) {
    if (!challenge || typeof challenge !== 'string') {
      throw new AppError('adopt requires a challenge string', 500);
    }
    await this.#store(scope, challenge);
    return challenge;
  }

  /**
   * Consumes the scope's pending challenge exactly once. Comparison is
   * timing-safe; the single-use guarantee comes from the atomic `DEL` — only the
   * caller whose `DEL` affects a row has consumed it, so concurrent or
   * cross-instance attempts can never both succeed. The read and the delete are
   * separate round trips, but the outcome is decided by the delete's affected
   * count, not by the read. A failed comparison does NOT delete the challenge,
   * preserving the legitimate retry-again flow while replay of a SUCCESSFUL
   * challenge is impossible.
   */
  async consume(scope, challenge) {
    const provided = Buffer.from(String(challenge || ''));

    if (this.mode === 'memory') {
      const expected = this.memory.get(scope);
      if (!expected) return false;
      if (expected.expiresAt < Date.now()) {
        this.memory.delete(scope);
        return false;
      }
      const stored = Buffer.from(expected.challenge);
      if (provided.length !== stored.length) return false;
      if (!crypto.timingSafeEqual(provided, stored)) return false;
      this.memory.delete(scope);
      return true;
    }

    let stored;
    try {
      stored = await this.redis.get(this.#redisKey(scope));
    } catch (err) {
      logger.error('[MfaChallenge] Redis unavailable during consumption', {
        message: err.message,
      });
      return false; // Fail closed: no consumption without shared storage.
    }
    if (!stored) return false;

    const storedBuf = Buffer.from(stored);
    if (provided.length !== storedBuf.length) return false;
    if (!crypto.timingSafeEqual(provided, storedBuf)) return false;

    try {
      const deleted = await this.redis.del(this.#redisKey(scope));
      return deleted === 1; // Lost the race: another instance consumed it.
    } catch (err) {
      logger.error('[MfaChallenge] Redis delete failed during consumption', {
        message: err.message,
      });
      return false; // Fail closed.
    }
  }

  /**
   * Test/dev helper: removes a pending challenge without consuming it.
   * Never called from request paths.
   */
  async peekTtlSeconds(scope) {
    if (this.mode !== 'redis') return null;
    return this.redis.ttl(this.#redisKey(scope));
  }
}
