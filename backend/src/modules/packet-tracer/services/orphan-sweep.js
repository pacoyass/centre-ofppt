import { logger } from '../../../core/utils/logger.js';
import {
  listLiveAdapters,
  PROCESS_ID,
  readDispatchConfig,
} from './adapter-dispatch.js';
import { PacketTracerService } from './packet-tracer.service.js';

/**
 * Recovers Packet Tracer runs that were orphaned mid-flight.
 *
 * ## Why this runs in the API process rather than in the worker
 *
 * The runs it recovers are, by definition, the ones whose dispatching worker is
 * gone. A sweep that lived only in that worker would be unavailable in exactly
 * the situation it exists for — a crashed or redeployed worker — so it is
 * scheduled from `index.js` beside the other periodic tasks, where the API
 * process is the component that is always up.
 *
 * ## Why the interval is minutes, not seconds
 *
 * Nothing is waiting on a sweep: a teacher whose run was orphaned has already
 * waited longer than the dispatch timeout, so a few extra minutes changes nothing,
 * while a tight loop would put a periodic write against an indexed status column
 * for no benefit. The default is five minutes and the threshold is derived from
 * the configured dispatch timeout, so this can only ever act on a run that has
 * already outlived every legitimate duration.
 */

/** How often to look for orphans. Deliberately not tunable to seconds. */
export const DEFAULT_SWEEP_INTERVAL_MS = 5 * 60 * 1000;

/**
 * How much longer than the dispatch timeout a run may stay `RUNNING`.
 *
 * Two times, not one: the worker fails a run itself when its own dispatch timeout
 * expires, and this sweep must never race that decision. Doubling leaves room for
 * the worker's timeout to fire, its transaction to commit, and a slow sweep to
 * observe the result before it considers the same row.
 */
export const STALE_TIMEOUT_MULTIPLIER = 2;

/**
 * How long a run this process claimed may go without any dispatch evidence.
 *
 * Far longer than the gap between the claim and `spawn()` returning, which is
 * milliseconds, and far shorter than the full threshold. The margin is the point:
 * the fast path is only ever taken when `leaseOwner` is this process, so the
 * registry of live children is authoritative — and even then the run has to have
 * been claimed two minutes ago before anything is concluded.
 */
export const NEVER_DISPATCHED_GRACE_MS = 120_000;

/**
 * The age at which a `RUNNING` run is considered orphaned.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {number} milliseconds
 */
export function orphanStaleAfterMs(env = process.env) {
  const override = Number(env.PACKET_TRACER_ORPHAN_STALE_MS);
  if (Number.isFinite(override) && override > 0) return override;

  const { timeoutMs } = readDispatchConfig(env);
  return timeoutMs * STALE_TIMEOUT_MULTIPLIER;
}

/**
 * What the sweep can and cannot say about a stale run.
 *
 * ## Why there is no per-run classification here
 *
 * The evidence needed to separate "claimed but never dispatched" from "dispatched
 * but never reported" is a durable dispatch record, and the schema does not have
 * one: `PacketTracerTestRun` carries `status`, `jobId`, `attempts`, `startedAt` and
 * `finishedAt`, but nothing that is written *after* a child process actually
 * started. `attempts` counts claims, and a claim happens before the spawn, so it
 * cannot stand in for one.
 *
 * A workspace directory is not evidence either: it exists before the driver writes
 * anything and survives a failure, so its presence proves neither that an adapter
 * ran nor that one did not.
 *
 * So the honest report is a single bucket plus an explicit statement of the gap,
 * rather than a per-run label invented from adjacent signals. The classification
 * that *would* be possible is described in the architecture record as a
 * schema-dependent item.
 *
 * A second reading of this: because the sweep cannot tell whether an adapter is
 * still alive, it must not be used to authorize a second build. It runs at twice
 * the dispatch timeout, so under normal operation the first build is already dead
 * — but "probably dead" is exactly the assumption that must not become a rule.
 */
export const STALE_DIAGNOSTIC = {
  /** Every stale row is in this bucket; the distinction is not durably recorded. */
  classification: 'CLAIMED_DISPATCH_UNVERIFIED',
  /** Named so a reader cannot mistake the label for discharge of the question. */
  dispatchEvidence: 'NOT_DURABLE',
  adapterLiveness: 'NOT_DETERMINABLE_FROM_DATABASE',
};

/**
 * One sweep. Returns how many runs were recovered.
 *
 * Never throws: this is a background task, and a transient database error must not
 * become an unhandled rejection that takes the API process down.
 *
 * @param {{staleAfterMs?:number, env?:NodeJS.ProcessEnv}} [options]
 * @returns {Promise<number>}
 */
export async function sweepOrphanedRuns(options = {}) {
  const staleAfterMs = options.staleAfterMs ?? orphanStaleAfterMs(options.env);

  try {
    // An adapter this process is still running is not an orphan, however long the
    // run has been `RUNNING`. Excluding its id keeps the write a single statement
    // and keeps the sweep from declaring a live build dead.
    const liveRunIds = listLiveAdapters();

    // Two passes, because the evidence differs and so does the safe threshold.
    // The first only touches runs this process claimed and never dispatched — the
    // registry above is authoritative for those. The second keeps the long
    // threshold, which is the only threshold that is safe for a run whose owner may
    // be a process that has died with a child still holding Packet Tracer.
    const neverDispatched = await PacketTracerService.failNeverDispatchedRuns({
      graceMs: options.neverDispatchedAfterMs ?? NEVER_DISPATCHED_GRACE_MS,
      leaseOwner: PROCESS_ID,
      excludeRunIds: liveRunIds,
    });

    const recovered = await PacketTracerService.failStaleRuns({
      staleAfterMs,
      excludeRunIds: liveRunIds,
    });

    if (recovered > 0 || neverDispatched > 0 || liveRunIds.length > 0) {
      // Structured, and deliberately explicit about what was *not* established:
      // the count is real, the cause is not classified, and whether an adapter is
      // still running was never checked. A reader who needs a cause must not read
      // one into this line.
      logger.warn('[PacketTracer] Recovered stale runs', {
        recovered,
        neverDispatched,
        skippedLiveAdapters: liveRunIds.length,
        staleAfterSeconds: Math.round(staleAfterMs / 1000),
        neverDispatchedAfterSeconds: Math.round(
          (options.neverDispatchedAfterMs ?? NEVER_DISPATCHED_GRACE_MS) / 1000,
        ),
        classification: STALE_DIAGNOSTIC.classification,
        dispatchEvidence: STALE_DIAGNOSTIC.dispatchEvidence,
        adapterLiveness: STALE_DIAGNOSTIC.adapterLiveness,
        errorCode: 'ADAPTER_ORPHANED',
      });
    }

    return recovered + neverDispatched;
  } catch (error) {
    // The classification is repeated here because a sweep that failed leaves runs
    // stale with no other trace, and this line is what an operator searches for.
    logger.error('[PacketTracer] Orphan sweep failed', {
      classification: STALE_DIAGNOSTIC.classification,
      dispatchEvidence: STALE_DIAGNOSTIC.dispatchEvidence,
      message: error.message,
    });
    return 0;
  }
}

/**
 * Starts the periodic sweep.
 *
 * The interval is `unref`'d so a background maintenance timer never keeps the
 * process alive on its own — the server socket is what should decide that.
 *
 * @param {{intervalMs?:number, env?:NodeJS.ProcessEnv}} [options]
 * @returns {NodeJS.Timeout}
 */
export function startPacketTracerOrphanSweep(options = {}) {
  const intervalMs = options.intervalMs ?? DEFAULT_SWEEP_INTERVAL_MS;
  const staleAfterMs = orphanStaleAfterMs(options.env);

  logger.info(
    `[PacketTracer] Orphan sweep scheduled every ${Math.round(intervalMs / 1000)}s (stale after ${Math.round(staleAfterMs / 1000)}s)`,
  );

  // One immediate pass, so a run orphaned by the previous process is recovered at
  // boot rather than after the first interval.
  void sweepOrphanedRuns({ staleAfterMs, env: options.env });

  const timer = setInterval(
    () => void sweepOrphanedRuns({ staleAfterMs, env: options.env }),
    intervalMs,
  );
  timer.unref?.();

  return timer;
}
