import { logger } from '../../../core/utils/logger.js';
import { PROCESS_ID } from './adapter-dispatch.js';
import {
  adoptRecoveredViewer,
  closeExamViewer,
  trackViewerForClosure,
} from './exam-viewer.js';
import { viewerStore } from './viewer-store.js';

/**
 * Closes exam viewers that outlived the process which opened them.
 *
 * ## The problem, stated exactly
 *
 * A viewer is a Packet Tracer process outside the adapter's supervisor job, so it survives
 * the run — that is the point of it. Surviving the run also means surviving **the backend**,
 * and nodemon's next file save is enough. Today an in-memory `setTimeout` dies with the
 * process while the window stays on screen with nothing left that knows when to close it.
 *
 * `packet_tracer_viewers` is the durable half: the row records `expiresAt` as an absolute
 * instant, so a later process can finish the job by comparison instead of arithmetic.
 *
 * ## The shape, taken from the sweep that already exists
 *
 * `startPacketTracerOrphanSweep` established the pattern this follows: one immediate pass at
 * boot — so work orphaned by the previous process is recovered before the first interval
 * rather than after it — and then a periodic pass, with the interval `unref`'d so maintenance
 * never keeps the process alive.
 *
 * ## What it refuses to do
 *
 * It never signals a process on a pid alone. `closeExamViewer` gates every close on the image
 * name, and this pass refuses outright when the recorded start instant does not match the
 * live process, marking the row `RECONCILE`: a pid that now belongs to something else is a
 * thing a person has to look at, not a thing to kill.
 */

/** How often the backstop pass runs. The precise timers are what actually fire. */
export const DEFAULT_VIEWER_RECOVERY_INTERVAL_MS = 60_000;

/**
 * How far a live process's start instant may differ from the recorded one.
 *
 * Timestamps round-trip through PostgreSQL at millisecond precision and the probe reads an
 * instant that the operating system itself rounded, so an exact comparison would refuse
 * valid rows. One second is far tighter than any realistic pid reuse and far looser than
 * either rounding.
 */
export const START_TIME_TOLERANCE_MS = 1000;

/**
 * Decides what to do with one active row.
 *
 * Pure, so the decision is testable without a database or a process.
 *
 * @param {{row:object, now:number, alive:boolean, imageName:string|null, isSameInstance:boolean}} input
 * @returns {'close'|'resume'|'close-gone'|'reconcile'|'skip'}
 */
export function decideViewerRecovery({
  row,
  now,
  alive,
  imageName,
  liveStartedAt = null,
  isSameInstance,
}) {
  // Identical instance that still holds the row: its own timer is armed and running, so
  // acting here would double up. Only a *different* process needs to recover a row.
  if (isSameInstance) return 'skip';

  if (!alive) return 'close-gone';

  if (imageName !== 'PacketTracer') return 'reconcile';

  // The start instant is what makes the pid trustworthy, and it is checked on both sides.
  // A row without one cannot be proven to describe this process; a live value that differs
  // means the pid now belongs to a different program. Neither is ever terminated on a pid
  // alone — they are recorded for a person instead.
  const recorded = row.processStartedAt
    ? new Date(row.processStartedAt).getTime()
    : null;
  if (recorded === null || !Number.isFinite(recorded)) return 'reconcile';

  const live = liveStartedAt ? new Date(liveStartedAt).getTime() : null;
  if (live === null || !Number.isFinite(live)) return 'reconcile';
  if (Math.abs(live - recorded) > START_TIME_TOLERANCE_MS) return 'reconcile';

  const expiresAt = new Date(row.expiresAt).getTime();
  return now >= expiresAt ? 'close' : 'resume';
}

/**
 * One recovery pass over every `ACTIVE` row.
 *
 * Idempotent by construction: each row is claimed with a compare-and-swap before anything
 * is done to it, and every outcome is terminal (`CLOSED`/`RECONCILE`) or an adopted timer.
 * Running it twice in a row finds nothing left to do.
 *
 * @param {{
 *   now?:number, store?:object, ownerInstance?:string,
 *   imageNameImpl?:Function, aliveImpl?:Function, startTimeImpl?:Function,
 * }} [options]
 * @returns {Promise<{scanned:number, closed:number, resumed:number, reconciled:number, skipped:number}>}
 */
export async function recoverViewerExpiries({
  now = Date.now(),
  store = viewerStore,
  ownerInstance = PROCESS_ID,
  imageNameImpl = null,
  aliveImpl = null,
  startTimeImpl = null,
} = {}) {
  const summary = {
    scanned: 0,
    closed: 0,
    resumed: 0,
    reconciled: 0,
    skipped: 0,
  };

  let rows;
  try {
    rows = await store.findActive();
  } catch (error) {
    // The database being unreachable must not stop the backend from starting: the
    // in-memory countdown is still the plan for anything this process opens.
    logger.warn('[PacketTracer] Could not read active exam viewers', {
      message: error?.message,
    });
    return summary;
  }

  for (const row of rows) {
    summary.scanned += 1;

    const isSameInstance =
      typeof row.ownerInstance === 'string' &&
      row.ownerInstance === ownerInstance;

    const alive = aliveImpl
      ? await aliveImpl(row.viewerPid)
      : isAlive(row.viewerPid);
    const imageName =
      alive && imageNameImpl
        ? await imageNameImpl(row.viewerPid)
        : alive
          ? await liveImageName(row.viewerPid)
          : null;

    // Only worth asking once the pid is alive and wears the right image: this is the check
    // that turns "a process holds the pid" into "the process this row describes holds it".
    const liveStartedAt =
      alive && imageName === 'PacketTracer'
        ? startTimeImpl
          ? await startTimeImpl(row.viewerPid)
          : await liveStartTime(row.viewerPid)
        : null;

    const action = decideViewerRecovery({
      row,
      now,
      alive,
      imageName,
      liveStartedAt,
      isSameInstance,
    });

    if (action === 'skip') {
      summary.skipped += 1;
      continue;
    }

    // Claimed before acting, so two instances cannot both close or both arm a timer for
    // one window. A lost claim means someone else is already handling this row.
    let claimed;
    try {
      claimed = await store.claim(row, ownerInstance);
    } catch (error) {
      logger.warn('[PacketTracer] Could not claim an exam viewer row', {
        runId: row.testRunId,
        message: error?.message,
      });
      continue;
    }
    if (!claimed) {
      summary.skipped += 1;
      continue;
    }

    if (action === 'close-gone') {
      await store.close(row.testRunId, { reason: 'gone' });
      summary.closed += 1;
      continue;
    }

    if (action === 'reconcile') {
      await store.close(row.testRunId, {
        status: 'RECONCILE',
        reason: 'not-packet-tracer',
      });
      summary.reconciled += 1;
      logger.warn(
        '[PacketTracer] An exam viewer could not be verified as ours',
        {
          runId: row.testRunId,
          pid: row.viewerPid,
          imageName: imageName ?? null,
        },
      );
      continue;
    }

    if (action === 'close') {
      // Routed through the same close path everything else uses, so the image-name gate
      // applies here too — this is not a second, weaker way to terminate a process. The
      // window was opened by a previous process, so its pid has to be handed to the module
      // before the close can act on it.
      if (
        !trackViewerForClosure({ pid: row.viewerPid, runId: row.testRunId })
      ) {
        await releaseClaim(store, row);
        summary.skipped += 1;
        continue;
      }

      const result = await closeExamViewer({
        store,
        closedReason: 'expired',
      });

      if (result.closed) {
        summary.closed += 1;
      } else if (result.reason === 'not-packet-tracer') {
        summary.reconciled += 1;
      } else {
        // `already-gone`, or a window that would not die inside its budget. Either way the
        // close path has already settled the row (`gone` / `expired`), so nothing is left
        // ACTIVE for a later pass to re-arm.
        summary.closed += 1;
      }
      continue;
    }

    // `resume`: the window is alive and its deadline is still ahead.
    const adopted = await adoptRecoveredViewer({
      pid: row.viewerPid,
      runId: row.testRunId,
      expiresAt: new Date(row.expiresAt),
      store,
    });

    if (adopted.adopted) {
      summary.resumed += 1;
    } else {
      // Refused — almost always because this process already tracks a newer window. The
      // row stays `ACTIVE` and unclaimed so the next pass can act on it.
      await releaseClaim(store, row);
      summary.skipped += 1;
      logger.info('[PacketTracer] An exam viewer was not resumed', {
        runId: row.testRunId,
        reason: adopted.reason,
      });
    }
  }

  if (
    summary.scanned > 0 &&
    (summary.closed > 0 || summary.resumed > 0 || summary.reconciled > 0)
  ) {
    logger.info('[PacketTracer] Exam viewer recovery', summary);
  }

  return summary;
}

/** Releases a claim without changing the row's status. */
async function releaseClaim(store, row) {
  try {
    await store.claim(row, null);
  } catch {
    // Best effort: an unreleased claim is corrected by the next pass, because a claim
    // only ever gates one pass and every owner is a process that may since have died.
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function liveImageName(pid) {
  const { execFile } = await import('node:child_process');
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { $p.ProcessName }`,
      ],
      (error, stdout) => resolve(error ? null : String(stdout).trim() || null),
    );
  });
}

/**
 * The live start instant of a pid, or `null`.
 *
 * The half of the identity check that a pid cannot fake: two processes can hold the same
 * pid at different times, but not the same pid **and** the same start instant. A null
 * answer means "not established", and `decideViewerRecovery` reads that as `RECONCILE`
 * rather than as permission to signal.
 *
 * @param {number} pid
 * @returns {Promise<Date|null>}
 */
async function liveStartTime(pid) {
  const { execFile } = await import('node:child_process');
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { try { $p.StartTime.ToUniversalTime().ToString('o') } catch { '' } }`,
      ],
      (error, stdout) => {
        if (error) return resolve(null);
        const raw = String(stdout).trim();
        if (raw === '') return resolve(null);
        const parsed = new Date(raw);
        resolve(Number.isNaN(parsed.getTime()) ? null : parsed);
      },
    );
  });
}

/**
 * Starts the recovery pass, mirroring `startPacketTracerOrphanSweep`.
 *
 * One immediate pass at boot is the important half: a window the previous process opened
 * is recovered when the server comes up, not after a minute of it sitting there past its
 * deadline.
 *
 * @param {{intervalMs?:number, store?:object, ownerInstance?:string}} [options]
 * @returns {NodeJS.Timeout}
 */
export function startPacketTracerViewerRecovery(options = {}) {
  const intervalMs = options.intervalMs ?? DEFAULT_VIEWER_RECOVERY_INTERVAL_MS;
  const run = () =>
    void recoverViewerExpiries({
      store: options.store ?? viewerStore,
      ownerInstance: options.ownerInstance,
    }).catch((error) => {
      logger.warn('[PacketTracer] Exam viewer recovery failed', {
        message: error?.message,
      });
    });

  logger.info(
    `[PacketTracer] Exam viewer recovery scheduled every ${Math.round(intervalMs / 1000)}s`,
  );

  run();

  const timer = setInterval(run, intervalMs);
  timer.unref?.();

  return timer;
}
