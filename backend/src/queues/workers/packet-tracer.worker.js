import { randomUUID } from 'node:crypto';

import { Worker } from 'bullmq';

// The adapter already imports from `src` (its report schema lives in
// `modules/packet-tracer/domain`), so the reverse direction is consistent rather than
// new: the process-tracking primitives belong beside the code that launches Packet
// Tracer, and both the adapter and this shutdown path must use the same record.
import { closePreviousPacketTracer } from '../../../adapter/index.js';
import { config } from '../../core/config/index.js';
import { logger } from '../../core/utils/logger.js';
import {
  canonicalAdapterApiUrl,
  DispatchError,
  describeDispatchReadiness,
  dispatchTestRun,
  listLiveAdapters,
  PROCESS_ID,
  readDispatchConfig,
  superviseAdapter,
} from '../../modules/packet-tracer/services/adapter-dispatch.js';
import {
  closeExamViewer,
  openExamViewer,
  VIEWER_LAUNCH_FAILED,
} from '../../modules/packet-tracer/services/exam-viewer.js';
import { PacketTracerService } from '../../modules/packet-tracer/services/packet-tracer.service.js';
import { viewerStore } from '../../modules/packet-tracer/services/viewer-store.js';
import { isRedisAvailable, redisConnection } from '../connection.js';

/**
 * Consumes `packetTracerQueue`: one job is one press of Test.
 *
 * ## What the worker does *not* do
 *
 * It does not decide the verdict. The produced artifact is uploaded by the adapter
 * to `POST /api/packet-tracer/runs/:id/report`, and the verdict is decided inside
 * `PacketTracerService.recordTestResult` from the bytes the backend received. The
 * worker's whole job is to get the run in front of something that can build it,
 * and to record honestly when it could not.
 *
 * ## Why a job can legitimately end without a verdict
 *
 * In `watch` mode the dispatch step has nothing to do — the adapter on the Packet
 * Tracer machine claims the run by polling. The job therefore completes while the
 * run is still `RUNNING`, which is correct: the job's unit of work was "make the
 * run available", not "wait for Packet Tracer".
 *
 * In `local` mode the adapter is a child process the worker waited for, so the job
 * can and does check that a verdict arrived. A child that exited without one is a
 * failed job, and BullMQ's retry policy takes over.
 *
 * ## Structure
 *
 * The lifecycle handling — one worker ever, the `ready` listener attached once, the
 * `stopped` latch, and one log line per connection outage rather than one per retry
 * — is the pattern established in `notification.worker.js` after that worker's own
 * incident with a boot-time `isRedisAvailable` read. It is repeated rather than
 * shared because the alternative is editing a working worker to serve this one.
 */

const QUEUE_NAME = 'packetTracerQueue';

let packetTracerWorker = null;
let listeningForReady = false;
let stopped = false;
let connectionFailureReported = false;

/** A failure that means "Redis is unreachable", not "this job went wrong". */
const CONNECTION_FAILURE =
  /ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EPIPE|ECONNABORTED|Socket closed|Connection is closed/i;

/** Run statuses a job may still act on. */
const CLAIMABLE = new Set(['QUEUED', 'RUNNING']);

/** Run statuses that mean the run is finished, however it finished. */
const TERMINAL = new Set(['PASSED', 'FAILED', 'ERROR', 'SUPERSEDED']);

/** How often the worker re-reads a run while waiting for a verdict. */
const VERDICT_POLL_MS = 2000;

/**
 * Waits for a run to reach a terminal status, up to `timeoutMs`.
 *
 * Polling rather than an event or a notification channel, because the verdict
 * arrives over HTTP from a *different process* — often a different machine — and
 * the database is the only thing both sides share. Two seconds is far below the
 * time a build takes, so it adds no meaningful latency to the teacher's poll.
 *
 * @param {string} runId
 * @param {number} timeoutMs
 * @param {{pollMs?:number, getRun?:Function}} [options] injection for tests
 * @returns {Promise<object|null>} the finished run, or null on timeout
 */
export async function awaitVerdict(runId, timeoutMs, options = {}) {
  const pollMs = options.pollMs ?? VERDICT_POLL_MS;
  const getRun = options.getRun ?? PacketTracerService.getRunById;
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const run = await getRun(runId);
    // A vanished row is treated as finished: there is nothing left to wait for,
    // and treating it as a timeout would invent a failure for a deleted run.
    if (!run || TERMINAL.has(run.status)) return run ?? { status: 'MISSING' };

    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;

    await new Promise((resolve) => {
      setTimeout(resolve, Math.min(pollMs, remaining));
    });
  }
}

/**
 * Stable identifier for "the failure was processed but could not be persisted".
 *
 * Deliberately a fixed token rather than prose: it is the one string an operator or
 * a log query can grep for, and it stays stable while the surrounding message
 * changes. It is a **log marker, not an alert** — nothing in this repository ships
 * a metric backend or a paging integration, so treat it as the hook those would be
 * wired to, not as one that already fires.
 */
export const TERMINAL_PERSIST_FAILED = 'PACKET_TRACER_TERMINAL_PERSIST_FAILED';

/**
 * How hard to try before declaring that the failure could not be recorded.
 *
 * Three attempts with a short linear backoff. The alternative — one attempt — turns
 * a momentary connection blip into a run that stays `RUNNING` for the full orphan
 * threshold and is then reported under the wrong reason (`ADAPTER_ORPHANED`). The
 * retries are cheap and bounded, and the total wait is under a second, so this cannot
 * meaningfully delay the worker.
 */
export const PERSIST_ATTEMPTS = 3;
export const PERSIST_RETRY_DELAY_MS = 100;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Records a run failure, retrying a transient refusal.
 *
 * @param {string} runId
 * @param {{code:string, message:string}} failure
 * @returns {Promise<void>}
 * @throws the last persistence error when every attempt fails
 */
async function persistRunFailure(runId, failure) {
  let lastError;

  for (let attempt = 1; attempt <= PERSIST_ATTEMPTS; attempt += 1) {
    try {
      await PacketTracerService.failRun(runId, failure);
      return;
    } catch (error) {
      lastError = error;
      if (attempt < PERSIST_ATTEMPTS) {
        await sleep(PERSIST_RETRY_DELAY_MS * attempt);
      }
    }
  }

  throw lastError;
}

/**
 * Classifies a persistence error without leaking its contents.
 *
 * A Prisma error carries `code`; a connection error carries `code` too but of a
 * different shape, and anything else is unclassified. The point is to tell "the
 * database rejected this" from "the database was unreachable", because those need
 * different responses and the run ends up `RUNNING` in both.
 *
 * @param {Error & {code?:string}} error
 * @returns {string} a stable classification, never a message or a stack
 */
export function classifyPersistError(error) {
  const code = typeof error?.code === 'string' ? error.code : '';

  // Prisma's known-request codes are P1xxx (connection), P2xxx (query) and P3xxx.
  // All three shapes mean "the database answered with a refusal", which is a
  // different recovery than "the database could not be reached".
  if (/^P\d{4}$/.test(code)) return `PRISMA_${code}`;
  if (/^E[A-Z]+$/.test(code)) return code;
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EPIPE/i.test(code))
    return 'CONNECTION';
  if (/timeout|timed out/i.test(error?.message ?? '')) return 'TIMEOUT';

  return 'UNKNOWN';
}

/**
 * Marks a run `ERROR` with a stable code and teacher-safe message.
 *
 * ## Why the failure to record the failure is swallowed
 *
 * If the database is what is broken, throwing here would replace a diagnosable
 * dispatch error with the same unhelpful error that caused it. The caller re-throws
 * the *original* error, which is what BullMQ records and what the log line above
 * describes.
 *
 * ## Why it is not silent any more
 *
 * Swallowing it left a run `RUNNING` with nothing but a prose line buried in a
 * multi-hundred-megabyte log. `PACKET_TRACER_TERMINAL_PERSIST_FAILED` is the
 * searchable signal: it carries the original failure code, a classified
 * persistence error, and the stage, and it is emitted **exactly once** for this
 * path. The original error still propagates unchanged — this marker is additive.
 *
 * @param {string} runId
 * @param {DispatchError|Error} error the original processing failure
 * @param {string} [stage] where in the job the failure happened
 * @returns {Promise<void>}
 */
async function failRun(runId, error, stage = 'dispatch') {
  const code =
    error instanceof DispatchError ? error.code : 'ADAPTER_DISPATCH_FAILED';
  const message =
    error instanceof DispatchError
      ? error.message
      : 'Packet Tracer validation could not be started. Please try again.';

  try {
    await persistRunFailure(runId, { code, message });
  } catch (persistError) {
    // Emitting the marker is best-effort. If the logger itself throws, that must not
    // replace the original failure on its way out — the caller re-throws it, and
    // BullMQ and the operator both need to see the real cause, not a logging error
    // raised while describing it.
    try {
      logger.error(TERMINAL_PERSIST_FAILED, {
        runId,
        failureCode: code,
        stage,
        persistenceError: classifyPersistError(persistError),
        outcome: 'RUN_LEFT_RUNNING',
      });
    } catch {
      // Nothing left to report with. Deliberately empty: swallowing here is what
      // keeps the original error intact.
    }
  }
}

/**
 * Opens the finished exam in its own Packet Tracer window, but only for a run that
 * actually passed.
 *
 * The four conditions the owner set on 2026-12-10, and where each is enforced:
 *
 * 1. **Only `PASSED`, only the stored artifact.** The gate is here: anything that is
 *    not exactly `PASSED` returns immediately, and the file comes from
 *    `resolveViewerTarget`, which answers `null` when the record or the file is gone.
 * 2. **An independent process.** The window is spawned by the worker, which is outside
 *    the supervisor's job object, and it is spawned detached. The adapter cannot do
 *    this: it is a job member, and the job tears its tree down when the run ends —
 *    measured, the recorded pid was gone seconds after the verdict.
 * 3. **A failure here never touches the verdict.** The build and its verification
 *    succeeded, so this only logs: nothing is written to the run, and the error code
 *    is a viewer code, not the run's `errorCode`.
 * 4. **A new Test or a shutdown closes it** — see the call at the top of
 *    `processTestRun` and in `closePacketTracerWorker`.
 *
 * ## The preview duration
 *
 * `resolveViewerTarget` also supplies `previewDurationMs`, taken from the run's
 * versioned `spec.timer.countDownMs` — the timer the teacher configured. Passing it
 * through is all this function does with it; the expiry itself is armed by
 * `openExamViewer` on the viewer's `spawn` event, so a window that never opened never
 * starts counting down.
 *
 * `durationMinutes` is deliberately not read anywhere on this path: it is the student
 * exam duration, and using it would give the preview a lifetime nobody configured.
 *
 * @param {{id:string, status:string}} finished the run row that reached a terminal state
 * @returns {Promise<void>}
 */
async function openExamViewerForPassedRun(finished) {
  if (finished.status !== 'PASSED') return;

  let target = null;
  try {
    target = await PacketTracerService.resolveViewerTarget(finished.id);
  } catch (error) {
    logger.warn('[WORKER] Could not resolve the artifact for the exam viewer', {
      runId: finished.id,
      code: VIEWER_LAUNCH_FAILED,
      message: error?.message,
    });
    return;
  }

  if (!target?.filePath) {
    logger.warn('[WORKER] No stored artifact to show in the exam viewer', {
      runId: finished.id,
      code: VIEWER_LAUNCH_FAILED,
    });
    return;
  }

  const opened = await openExamViewer({
    filePath: target.filePath,
    // The identity the expiry timer is armed against; a stale timer can only ever act
    // on a viewer whose run id still matches this one.
    runId: finished.id,
    durationMs: target.previewDurationMs,
    // What the durable row records about the artifact this window is showing.
    versionId: target.versionId ?? null,
    artifactSha256: target.artifactSha256 ?? null,
    // The durable half of the expiry. The in-memory timer cannot survive a restart, and
    // this row is what lets the next process finish the countdown.
    store: viewerStore,
  });

  if (!opened.opened) {
    // Condition 3: reported, never fatal.
    logger.warn('[WORKER] The exam viewer did not open', {
      runId: finished.id,
      code: opened.code ?? VIEWER_LAUNCH_FAILED,
      reason: opened.reason ?? null,
    });
  }
}

/**
 * One job.
 *
 * @param {import('bullmq').Job} job
 * @returns {Promise<void>}
 */
async function processTestRun(job) {
  const runId = job?.data?.runId;
  if (!runId) {
    // Unretryable by construction: retrying a job with no payload would just
    // repeat this. Returning records it completed, which is the honest outcome.
    logger.error('[WORKER] Packet Tracer job carried no runId', {
      jobId: job?.id,
    });
    return;
  }

  // Lifecycle condition 4: a new Test replaces the exam the teacher was looking at,
  // so windows replace instead of stacking. Done first, so the old window is gone
  // before the new build starts competing for the screen.
  const previousViewer = await closeExamViewer({
    store: viewerStore,
    closedReason: 'replaced',
  });
  if (previousViewer.reason !== 'not-open') {
    logger.info('[WORKER] Closed the previous exam viewer', {
      reason: previousViewer.reason,
    });
  }

  const run = await PacketTracerService.getRunById(runId);
  if (!run) {
    logger.error('[WORKER] Packet Tracer run no longer exists', { runId });
    return;
  }
  if (TERMINAL.has(run.status)) {
    // A duplicate delivery, or the adapter already reported. Either way there is
    // nothing to do, and building a second artifact for one run would contend
    // with the one already stored.
    logger.info(
      `[WORKER] Packet Tracer run ${runId} is already ${run.status}; skipping`,
    );
    return;
  }
  if (!CLAIMABLE.has(run.status)) {
    logger.info(
      `[WORKER] Packet Tracer run ${runId} is ${run.status}; skipping`,
    );
    return;
  }

  const config = readDispatchConfig();

  // The fence for this attempt, declared outside the branch below because the
  // dispatch call needs it too. Null in `watch` mode: the watcher claims the run
  // itself, so the backend mints the token there and sends it with the claim.
  let adapterId = null;

  // In `watch` mode the run must stay `QUEUED`: that status *is* the offer the
  // adapter on the Packet Tracer machine claims. Marking it `RUNNING` here would
  // hide it from the watcher and guarantee it is never built.
  if (config.mode === 'local') {
    // Transitions out of `QUEUED` only, so retrying an already `RUNNING` run does
    // not double-count `attempts`.
    //
    // The transition is also the claim, and its count says whether *this* call
    // took the run. `1`: the run was `QUEUED` and is now ours. `0`: another
    // processor already holds it — a BullMQ retry, a stalled-job recovery after a
    // lost lock, or a second worker — and dispatching anyway would start a second
    // adapter. Two adapters drive one Packet Tracer window, and the queue's job
    // lock protects the job, not the run or the GUI.
    //
    // This is an atomic claim, not exactly-once execution. It closes the window
    // while the row is there to conflict on; a process that dies *after* claiming
    // leaves the run `RUNNING` with no adapter, and that case belongs to the
    // orphan sweep, not to this guard.
    adapterId = randomUUID();
    const claimed = await PacketTracerService.markRunning(runId, {
      leaseOwner: PROCESS_ID,
      adapterId,
    });

    if (claimed !== 1) {
      logger.info(
        `[WORKER] Packet Tracer run ${runId} was already claimed by another processor; not dispatching`,
      );
      return;
    }
  }

  let dispatched;
  try {
    dispatched = await dispatchTestRun({
      runId,
      config,
      // Durable proof that a child started, written from the one place that knows:
      // immediately after `spawn()` returns. Without it a run that was claimed and
      // never dispatched is indistinguishable from one whose adapter is still
      // building, and the sweep has to wait out the full threshold for both.
      onSpawned: () =>
        PacketTracerService.markDispatched(runId, { leaseOwner: PROCESS_ID }),
      // The same token the claim recorded, so the report can be matched to it.
      adapterId,
    });
  } catch (error) {
    // The dispatch refused before anything could report — no credential, no
    // watcher, no Packet Tracer. Without this the run would sit `QUEUED` until
    // the job exhausted its retries and then sit there forever, which is the
    // exact symptom the feature exists to avoid. Recording the named reason is
    // what turns a dead job into something a teacher can read.
    await failRun(runId, error, 'dispatch');
    throw error;
  }

  if (dispatched.outcome === 'awaiting_watcher') {
    logger.info(
      `[WORKER] Packet Tracer run ${runId} is available for the watcher`,
    );
  }

  const finished = await awaitVerdict(runId, config.timeoutMs);
  if (finished) {
    logger.info(
      `[WORKER] Packet Tracer run ${runId} finished as ${finished.status}`,
    );
    await openExamViewerForPassedRun(finished);
    return;
  }

  // Nothing reported. In `local` mode the adapter process has already exited; in
  // `watch` mode the timeout expired with no watcher having finished the run.
  // Either way the stderr tail is logged here and nowhere else: it carries paths
  // and Packet Tracer internals that must never reach a teacher's browser.
  logger.error('[WORKER] Packet Tracer run produced no verdict in time', {
    runId,
    mode: config.mode,
    timeoutMs: config.timeoutMs,
    exitCode: dispatched.detail?.exitCode ?? null,
    signal: dispatched.detail?.signal ?? null,
    durationMs: dispatched.detail?.durationMs ?? null,
    stderr: dispatched.detail?.stderrTail ?? '',
  });

  const error = new DispatchError(
    'Packet Tracer finished without returning a result. Please try again.',
    'ADAPTER_NO_REPORT',
  );
  await failRun(runId, error, 'no-verdict');
  // Thrown so BullMQ records the failure and applies the job's retry policy
  // instead of the run silently disappearing.
  throw error;
}

/** Builds the worker if it can, and returns it; otherwise null. Idempotent. */
const startPacketTracerWorker = () => {
  if (stopped || packetTracerWorker || !isRedisAvailable) return null;

  try {
    const worker = new Worker(QUEUE_NAME, processTestRun, {
      connection: redisConnection,
      // The default lock duration is 30 s, and a single job here can legitimately
      // run for the adapter's full 240 s artifact timeout plus retries. Without a
      // longer lease BullMQ would consider the job stalled and start a second
      // Packet Tracer while the first was still building.
      lockDuration: 600_000,
      stalledInterval: 120_000,
      maxStalledCount: 1,
      concurrency: 1,
    });

    worker.on('completed', (job) => {
      logger.info(`[WORKER] Packet Tracer job ${job.id} has completed!`);
    });

    worker.on('failed', (job, err) => {
      logger.error(
        `[WORKER] Packet Tracer job ${job?.id} has failed with ${err.message}`,
      );
    });

    // One line per outage, not one per retry — see `notification.worker.js`.
    worker.on('error', (error) => {
      if (CONNECTION_FAILURE.test(error.message)) {
        if (connectionFailureReported) return;
        connectionFailureReported = true;
        logger.error(
          `[WORKER] Cannot reach Redis: ${error.message}. Still retrying.`,
        );
        return;
      }

      logger.error(`[WORKER] Packet Tracer worker error: ${error.message}`);
    });

    worker.on('ready', () => {
      connectionFailureReported = false;
    });

    packetTracerWorker = worker;
    logger.info('[WORKER] Packet Tracer worker started');

    // One line at boot, because the dispatch configuration used to be invisible:
    // the first real end-to-end attempt only learned that the API origin was
    // unset when a queued run reached the dispatch step. The origin is not a
    // secret; the adapter token is, and is never printed.
    const dispatch = readDispatchConfig();
    const readiness = describeDispatchReadiness(dispatch);
    logger.info(
      `[WORKER] Packet Tracer dispatch: mode=${dispatch.mode}` +
        ` apiUrl=${canonicalAdapterApiUrl() ?? 'unset'}` +
        ` source=${config.packetTracer.apiUrlSource}` +
        // Whether the adapter runs under the job-object supervisor. Off unless the
        // flag is set, and the difference is invisible otherwise: the only symptom
        // of a wrong assumption is a process tree nobody thought to inspect.
        ` supervised=${superviseAdapter()}` +
        ` ready=${readiness.ready}${readiness.code ? ` code=${readiness.code}` : ''}`,
    );
    return worker;
  } catch (error) {
    logger.error('[WORKER] Could not create the Packet Tracer worker', {
      error,
    });
    return null;
  }
};

/**
 * Starts the worker now if Redis is ready, otherwise as soon as it becomes ready.
 *
 * @returns {import('bullmq').Worker|null}
 */
export const initPacketTracerWorker = () => {
  if (stopped) return null;

  const worker = startPacketTracerWorker();
  if (worker) return worker;

  if (!listeningForReady) {
    listeningForReady = true;
    redisConnection.on('ready', startPacketTracerWorker);
  }

  logger.info(
    '[QUEUES] Redis is not ready yet; the Packet Tracer worker will start when it is.',
  );
  return null;
};

/** How long a shutdown may block before it says so. */
export const DEFAULT_SHUTDOWN_NOTICE_MS = 60_000;

/**
 * The notice deadline, overridable so an operator can tune it to whatever their
 * process manager's own kill timeout is.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {number} milliseconds
 */
export function shutdownNoticeAfterMs(env = process.env) {
  const value = Number(env.PACKET_TRACER_SHUTDOWN_NOTICE_MS);
  return Number.isFinite(value) && value > 0
    ? value
    : DEFAULT_SHUTDOWN_NOTICE_MS;
}

/**
 * Stops the worker, detaching the listener that would otherwise rebuild it.
 *
 * `close()` waits for the job in flight. A job waiting on a Packet Tracer build
 * therefore delays shutdown by up to the dispatch timeout, which is deliberate:
 * killing it mid-build would leave Packet Tracer holding a half-written artifact
 * and the run with no verdict at all.
 *
 * The wait is unbounded but no longer silent: a timer reports how long it has been
 * blocked and what it is blocked on, then the wait continues. See the comment on the
 * timer for why it does not force-close.
 *
 * @param {{worker?:object|null, noticeAfterMs?:number}} [options] injection for tests
 * @returns {Promise<void>}
 */
export const closePacketTracerWorker = async ({
  worker: injectedWorker = null,
  noticeAfterMs = shutdownNoticeAfterMs(),
} = {}) => {
  stopped = true;
  redisConnection.removeListener('ready', startPacketTracerWorker);
  listeningForReady = false;

  // Injectable so the shutdown sequence can be exercised without a live queue.
  const worker = injectedWorker ?? packetTracerWorker;
  if (!injectedWorker) packetTracerWorker = null;
  if (!worker) return;

  const waitStartedAt = Date.now();

  // `close()` waits for the job in flight, which is deliberate: killing a build
  // leaves Packet Tracer holding a half-written artifact. The consequence is that a
  // SIGTERM can block for as long as a dispatch plus a verdict wait.
  const live = listLiveAdapters();
  if (live.length > 0) {
    logger.warn(
      '[WORKER] Shutdown is waiting for an in-flight Packet Tracer build',
      { liveAdapterCount: live.length, runIds: live },
    );
  }

  // A bounded **observation**, not a bounded wait. At the deadline this says how long
  // the shutdown has been blocked and what it is blocked on, then keeps waiting. It
  // deliberately does not force-close: `close(true)` abandons the job, and the run
  // would then sit `RUNNING` until the orphan sweep noticed — trading a slow deploy
  // for a lost build. Whoever operates the deployment can make that trade; this
  // cannot make it for them.
  //
  // `unref` so a pending notice never keeps the process alive on its own; the awaited
  // `close()` is what does that.
  const notice = setTimeout(() => {
    const stillLive = listLiveAdapters();
    logger.warn('[WORKER] Packet Tracer shutdown is still waiting', {
      waitedMs: Date.now() - waitStartedAt,
      liveAdapterCount: stillLive.length,
      runIds: stillLive,
      action: 'still-waiting',
      forced: false,
    });
  }, noticeAfterMs);
  notice.unref?.();

  try {
    await worker.close();
  } finally {
    clearTimeout(notice);
  }

  // The exam a teacher left open is closed with the backend, so a shutdown does not
  // leave a Packet Tracer running with nobody to close it. This is the shutdown half
  // of the lifecycle the owner chose on 2026-12-10: the window stays open after a
  // Test, the **next** Test replaces it, and this closes whatever is left.
  //
  // It closes only a pid the adapter itself recorded, and only after confirming the
  // image really is Packet Tracer — see `closePacketTracerByPid`. In `local` mode the
  // adapter ran on this machine, so the record is here; a remote `watch` adapter keeps
  // its own, and this then finds nothing to close.
  let packetTracer = null;
  try {
    packetTracer = await closePreviousPacketTracer();
  } catch (error) {
    logger.warn('[WORKER] Could not close the recorded Packet Tracer', {
      message: error?.message,
    });
  }

  // Condition 4, the shutdown half: the exam window a teacher left open is closed with
  // the backend rather than surviving it. The durable row is marked `shutdown`, not
  // deleted: it stays as evidence, and it is what tells a future recovery pass that this
  // window is already accounted for.
  let viewer = null;
  try {
    viewer = await closeExamViewer({
      store: viewerStore,
      closedReason: 'shutdown',
    });
  } catch (error) {
    logger.warn('[WORKER] Could not close the exam viewer', {
      message: error?.message,
    });
  }

  logger.info('[WORKER] Packet Tracer worker stopped', {
    waitedMs: Date.now() - waitStartedAt,
    packetTracer: packetTracer?.reason ?? null,
    examViewer: viewer?.reason ?? null,
  });
};

// `openExamViewerForPassedRun` is exported for the same reason `awaitVerdict` is: it is
// the unit whose contract the viewer tests pin (which status opens a window, which
// duration is handed to it, and that a launch failure never touches the verdict), and
// exercising it through a whole job would mock away everything worth asserting.
export { openExamViewerForPassedRun, processTestRun };
