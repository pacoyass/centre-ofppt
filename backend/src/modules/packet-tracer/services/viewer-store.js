import prisma from '../../../core/config/prisma.js';
import { logger } from '../../../core/utils/logger.js';

/**
 * Durable half of the exam-viewer lifecycle.
 *
 * ## Why this module exists
 *
 * The viewer is a Packet Tracer process that outlives the run that opened it, on purpose:
 * it is outside the adapter supervisor's job so a teacher can look at the finished exam.
 * Outliving the run means outliving **this process**, and an in-memory `setTimeout` does
 * not survive a restart — nodemon's next file save is enough. The window then stays on
 * screen with nothing left that knows it should close.
 *
 * This module is the only place that knows about `packet_tracer_viewers`. Keeping Prisma
 * out of `exam-viewer.js` is deliberate: that module has no database dependency today and
 * must keep its "never throws, never blocks a verdict" property, so the store is injected
 * into it the same way `spawnImpl` and `imageNameImpl` are.
 *
 * ## What it does not do
 *
 * It never signals a process and never decides a pid is trustworthy — that stays in
 * `exam-viewer.js`, which already gates every close on the image name. This layer records
 * facts and resolves claims.
 */

/** Why a row stopped being `ACTIVE`. Stored verbatim, so keep them short and stable. */
export const CLOSED_REASON = Object.freeze({
  EXPIRED: 'expired',
  REPLACED: 'replaced',
  SHUTDOWN: 'shutdown',
  GONE: 'gone',
  NOT_PACKET_TRACER: 'not-packet-tracer',
});

/**
 * Records the moment a viewer's countdown started, or refreshes an existing row.
 *
 * `expiresAt` is absolute on purpose: recovery compares it against the wall clock instead
 * of recomputing a duration from a timestamp whose meaning it would have to re-derive.
 *
 * @param {{
 *   testRunId:string, versionId:string, viewerPid:number,
 *   processImageName:string, processStartedAt?:Date|null,
 *   artifactSha256:string, visibleAt:Date, durationMs:number,
 * }} viewer
 * @returns {Promise<object|null>} the row, or null when persistence failed
 */
export async function startViewerRecord(viewer) {
  const expiresAt = new Date(viewer.visibleAt.getTime() + viewer.durationMs);

  try {
    return await prisma.packetTracerViewer.upsert({
      where: { testRunId: viewer.testRunId },
      // A re-open for the same run replaces the previous window's record rather than
      // duplicating it: one run's artifact is shown once.
      update: {
        viewerPid: viewer.viewerPid,
        processImageName: viewer.processImageName,
        processStartedAt: viewer.processStartedAt ?? null,
        artifactSha256: viewer.artifactSha256,
        visibleAt: viewer.visibleAt,
        expiresAt,
        durationMs: viewer.durationMs,
        status: 'ACTIVE',
        ownerInstance: null,
        closedAt: null,
        closedReason: null,
      },
      create: {
        testRunId: viewer.testRunId,
        versionId: viewer.versionId,
        viewerPid: viewer.viewerPid,
        processImageName: viewer.processImageName,
        processStartedAt: viewer.processStartedAt ?? null,
        artifactSha256: viewer.artifactSha256,
        visibleAt: viewer.visibleAt,
        expiresAt,
        durationMs: viewer.durationMs,
        status: 'ACTIVE',
      },
    });
  } catch (error) {
    // A viewer that opens is still a success even if its row cannot be written: the
    // in-memory timer remains, which is exactly the behaviour before this table existed.
    // What is lost is survival across a restart, and that is worth a warning, not a throw.
    logger.warn('[PacketTracer] Could not record the exam viewer expiry', {
      runId: viewer.testRunId,
      message: error?.message,
    });
    return null;
  }
}

/**
 * Rows that still need closing.
 *
 * Ordered oldest-expiry-first so a backlog is drained in the order it became due.
 *
 * @param {{limit?:number}} [options]
 * @returns {Promise<object[]>}
 */
export async function findActiveViewerRecords({ limit = 50 } = {}) {
  return prisma.packetTracerViewer.findMany({
    where: { status: 'ACTIVE' },
    orderBy: { expiresAt: 'asc' },
    take: limit,
  });
}

/**
 * Claims one row for one backend instance, atomically.
 *
 * ## Why a compare-and-swap and not a read-then-write
 *
 * Two instances recovering at the same moment would otherwise both see `ACTIVE` and both
 * arm a countdown for the same window — two timers, two closes, and a second one racing a
 * pid that may already have been recycled. The `updateMany` carries the read values as
 * its condition, so exactly one caller's update touches a row; the other sees `0` and
 * leaves it alone. This is the same shape as a run's `markRunning` claim.
 *
 * @param {object} row a row previously read by {@link findActiveViewerRecords}
 * @param {string} ownerInstance this process's identity
 * @returns {Promise<boolean>} true when this caller now owns closure
 */
export async function claimViewerRecord(row, ownerInstance) {
  const { count } = await prisma.packetTracerViewer.updateMany({
    where: {
      id: row.id,
      status: 'ACTIVE',
      ownerInstance: row.ownerInstance ?? null,
      expiresAt: row.expiresAt,
    },
    data: { ownerInstance },
  });

  return count === 1;
}

/**
 * Marks a row terminal. Idempotent: a row that is already `CLOSED` is left untouched.
 *
 * @param {string} testRunId
 * @param {{status?:'CLOSED'|'RECONCILE', reason:string}} outcome
 * @returns {Promise<boolean>} whether this call changed anything
 */
export async function closeViewerRecord(
  testRunId,
  { status = 'CLOSED', reason },
) {
  const { count } = await prisma.packetTracerViewer.updateMany({
    where: { testRunId, status: 'ACTIVE' },
    data: {
      status,
      closedAt: new Date(),
      closedReason: reason,
      // Released, so a later pass can act on the row again if it is ever reopened.
      ownerInstance: null,
    },
  });

  return count === 1;
}

/**
 * The active row for a run, or null.
 *
 * @param {string} testRunId
 * @returns {Promise<object|null>}
 */
export async function findViewerRecord(testRunId) {
  return prisma.packetTracerViewer.findUnique({ where: { testRunId } });
}

/** The store, in the shape `exam-viewer.js` expects to be handed. */
export const viewerStore = Object.freeze({
  start: startViewerRecord,
  close: closeViewerRecord,
  findActive: findActiveViewerRecords,
  find: findViewerRecord,
  claim: claimViewerRecord,
});
