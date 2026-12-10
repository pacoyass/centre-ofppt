import { Queue } from 'bullmq';

import { logger } from '../core/utils/logger.js';
import { isRedisAvailable, redisConnection } from './connection.js';

/**
 * The queue that carries Packet Tracer test jobs to the automation adapter.
 *
 * ## Why a queue at all
 *
 * A test is not a request. Packet Tracer must be launched, a module started, a
 * topology built, an artifact saved and reopened — tens of seconds of work on a
 * *different machine* than the API process. Doing that inside the HTTP request
 * would tie a teacher's browser to a Windows desktop and would lose the job the
 * moment the connection dropped. The job therefore outlives the request, carries
 * its own state row, and is retried by the queue rather than by the teacher
 * pressing Test again.
 *
 * ## Why it can be unavailable
 *
 * The backend runs in Redis and memory modes (see `connection.js`). This module
 * mirrors `notification.queue.js`: `getQueue()` answers `null` rather than
 * throwing, because the caller is a request handler and a throw there becomes a
 * 500 for a teacher who only pressed Test.
 *
 * Unlike notifications there is **no inline fallback**. A notification can be
 * sent from the request when Redis is missing; a Packet Tracer build cannot run
 * in the API process at all. Absent Redis, the correct answer is "the test
 * cannot be queued right now" — stated to the teacher — not a fake success.
 */

export const PACKET_TRACER_QUEUE_NAME = 'packetTracerQueue';

let packetTracerQueue = null;

/**
 * The queue, built on first use and reused afterwards; `null` when it cannot be.
 *
 * Nothing is cached on failure, so the next call tries again.
 *
 * @returns {Queue|null}
 */
const getQueue = () => {
  if (!isRedisAvailable) return null;
  if (packetTracerQueue) return packetTracerQueue;

  try {
    const queue = new Queue(PACKET_TRACER_QUEUE_NAME, {
      connection: redisConnection,
    });

    // Without a listener the process does not crash — `QueueBase.emit` catches
    // the unhandled event — but the error leaves the structured log entirely.
    queue.on('error', (error) => {
      logger.error(`[PacketTracerQueue] Queue error: ${error.message}`);
    });

    packetTracerQueue = queue;
    return packetTracerQueue;
  } catch (error) {
    logger.error('[PacketTracerQueue] Could not create the queue', { error });
    return null;
  }
};

/**
 * Retry policy for a test job.
 *
 * Two attempts, not three: each attempt may launch Packet Tracer and rebuild a
 * topology, so a third try buys little and triples the time a teacher waits for
 * a verdict that a broken adapter will never produce. The backoff is longer than
 * the notification queue's because the failure being retried is usually an
 * adapter that has just exited — Packet Tracer is crash-prone (it exited three
 * times unprompted during the investigation) — and an immediate retry tends to
 * hit the same half-initialised state.
 *
 * Retention is explicit for the same reason it is in `notification.queue.js`:
 * BullMQ keeps finished jobs forever otherwise, and a test job's payload includes
 * a version id and a build specification. One day for failures is enough to debug
 * a bad night; completed jobs are dropped after an hour.
 */
const JOB_OPTIONS = {
  attempts: 2,
  backoff: { type: 'exponential', delay: 15000 },
  removeOnComplete: { age: 3600, count: 500 },
  removeOnFail: { age: 86400, count: 2000 },
};

/**
 * True when `enqueueTestRun` would reach the queue.
 *
 * A preflight check, not a guarantee: Redis can still be lost between this call
 * and the add. Callers use it to decide whether to create a run row at all — a
 * row that can never be picked up would show a teacher a test stuck in `QUEUED`
 * forever.
 *
 * @returns {boolean}
 */
export const isPacketTracerQueueReady = () => getQueue() !== null;

/**
 * Queues one test run and reports what actually happened.
 *
 * Reports an outcome rather than a boolean so the service can mark the row
 * `ERROR` with a reason when the queue refuses, instead of leaving it queued.
 *
 * @param {string} runId the `PacketTracerTestRun` id — the whole payload
 * @returns {Promise<{status:'queued'|'unavailable'|'enqueue_failed', jobId:string|null}>}
 */
export const enqueueTestRun = async (runId) => {
  const queue = getQueue();
  if (!queue) return { status: 'unavailable', jobId: null };

  try {
    // The job name is the run id and the payload is that same id, so a job is
    // self-describing in the BullMQ UI without exposing the specification.
    const job = await queue.add('packet-tracer:test', { runId }, JOB_OPTIONS);
    return { status: 'queued', jobId: job?.id ?? null };
  } catch (err) {
    logger.error('[PacketTracerQueue] Enqueue failed', {
      message: err.message,
    });
    return { status: 'enqueue_failed', jobId: null };
  }
};

/**
 * Closes the queue. Test and shutdown helper.
 *
 * @returns {Promise<void>}
 */
export const closePacketTracerQueue = async () => {
  if (!packetTracerQueue) return;
  const queue = packetTracerQueue;
  packetTracerQueue = null;
  await queue.close().catch(() => {});
};
