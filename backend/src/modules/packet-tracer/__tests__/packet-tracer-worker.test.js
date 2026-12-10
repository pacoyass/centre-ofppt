import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The worker's decision surface.
 *
 * The worker is the one place that can turn "we could not build this" into "this
 * run is broken", so the cases that matter are the ones where it must *not* act:
 * a duplicate delivery, a run that already finished, a run in `watch` mode that
 * belongs to a watcher. Each of those, mishandled, costs a teacher an artifact or
 * races a second Packet Tracer against the first.
 */

const mocks = vi.hoisted(() => ({
  getRunById: vi.fn(),
  markRunning: vi.fn(),
  failRun: vi.fn(),
  readDispatchConfig: vi.fn(),
  dispatchTestRun: vi.fn(),
  // The live-adapter registry, so the shutdown tests can say what is in flight
  // without spawning anything.
  listLiveAdapters: vi.fn(() => []),
  // What the worker asks the service for before opening the exam viewer: the file and
  // the preview duration resolved from the run's own `spec.timer.countDownMs`.
  resolveViewerTarget: vi.fn(),
}));

/**
 * The viewer is mocked at the module boundary, and it has to be.
 *
 * `openExamViewer` spawns a real `PacketTracer.exe`; without this mock a `PASSED` run in
 * this suite would open a Packet Tracer window on the machine running the tests, which
 * is both a side effect the suite must not have and a real process the constraints
 * forbid touching. The mock records the arguments, so the assertion that matters — which
 * duration is handed over — is tested rather than bypassed.
 */
const viewerMocks = vi.hoisted(() => ({
  openExamViewer: vi.fn(),
  closeExamViewer: vi.fn(),
}));

/**
 * The adapter is mocked for the same class of reason, and it is not optional.
 *
 * The worker's shutdown path calls `closePreviousPacketTracer`, which reads a pid file
 * from the temp directory and, if it finds a live Packet Tracer pid there, signals it.
 * Left real, running this suite could kill a Packet Tracer a person has open. The
 * adapter's own behaviour is covered by `adapter-launch.test.js`.
 */
const adapterMocks = vi.hoisted(() => ({
  closePreviousPacketTracer: vi.fn(),
}));

/**
 * The logger is mocked, and it has to be mocked here rather than patched later.
 *
 * `packet-tracer.worker.js:4` imports the logger at module scope, and
 * `core/utils/logger.js:220-231` builds real `winston.transports.File` transports
 * for `logs/error.log` and `logs/combined.log` **at import time**. So the moment
 * this file's `await import(...)` on line 41 runs, those files are open for
 * writing — and every `logger.info`/`logger.error` the worker emits then lands in
 * the real backend log.
 *
 * That is what happened: worker tests appended fixture entries with synthetic ids
 * (`run-1`, `job-1`, "already claimed by another processor") into the production
 * logs, which makes those logs useless for reading an actual incident. Patching
 * `logger.info` in a `beforeEach` would not have helped — the transports are
 * already open, and the module binding is to the real object.
 *
 * This is the same pattern the sibling suites already use
 * (`adapter-dispatch.test.js:35`, `orphan-sweep.test.js:48`), and 36 files across
 * the repo. It replaces only the `logger` export for this module graph; the
 * worker's control flow, errors and return values are untouched, so the tests
 * still assert the behaviour they were written for.
 */
const loggerMock = vi.hoisted(() => ({
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  debug: vi.fn(),
}));

vi.mock('../../../core/utils/logger.js', () => ({ logger: loggerMock }));

vi.mock('../services/packet-tracer.service.js', () => ({
  PacketTracerService: {
    getRunById: mocks.getRunById,
    markRunning: mocks.markRunning,
    failRun: mocks.failRun,
    resolveViewerTarget: mocks.resolveViewerTarget,
  },
}));

vi.mock('../services/exam-viewer.js', () => ({
  openExamViewer: viewerMocks.openExamViewer,
  closeExamViewer: viewerMocks.closeExamViewer,
  VIEWER_LAUNCH_FAILED: 'PACKET_TRACER_VIEWER_LAUNCH_FAILED',
}));

/**
 * The store is mocked for the same reason the adapter is: it imports the Prisma client,
 * and this suite must not open a database connection to assert what the worker passes
 * along. What matters here is that the worker *hands over* a store — the store's own
 * behaviour is covered by `viewer-store.test.js` against a fake client.
 */
vi.mock('../services/viewer-store.js', () => ({
  viewerStore: { marker: 'viewer-store' },
}));

vi.mock('../../../../adapter/index.js', () => ({
  closePreviousPacketTracer: adapterMocks.closePreviousPacketTracer,
}));

vi.mock('../services/adapter-dispatch.js', async () => {
  const actual = await vi.importActual('../services/adapter-dispatch.js');
  return {
    ...actual,
    readDispatchConfig: mocks.readDispatchConfig,
    dispatchTestRun: mocks.dispatchTestRun,
    listLiveAdapters: mocks.listLiveAdapters,
  };
});

const {
  awaitVerdict,
  processTestRun,
  openExamViewerForPassedRun,
  classifyPersistError,
  closePacketTracerWorker,
  TERMINAL_PERSIST_FAILED,
} = await import('../../../queues/workers/packet-tracer.worker.js');

const run = (status) => ({ id: 'run-1', status });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.failRun.mockResolvedValue(true);
  // The normal `QUEUED → RUNNING` compare-and-swap wins, so a test that does not
  // say otherwise exercises the dispatch path. A test that wants the losing case
  // overrides this with 0 — which is what a retry, a stalled-job recovery or a
  // second worker actually observes.
  mocks.markRunning.mockResolvedValue(1);
  // The worker reads `reason` off this result on the run path, so an unstubbed mock
  // would fail with a TypeError rather than saying anything about the viewer.
  viewerMocks.closeExamViewer.mockResolvedValue({
    closed: false,
    reason: 'not-open',
  });
  viewerMocks.openExamViewer.mockResolvedValue({
    opened: true,
    pid: 1234,
    previewDurationMs: 60_000,
  });
  adapterMocks.closePreviousPacketTracer.mockResolvedValue({
    closed: false,
    reason: 'not-recorded',
  });
});

describe('awaitVerdict', () => {
  it('returns a run that is already finished, without polling', async () => {
    const getRun = vi.fn().mockResolvedValue(run('PASSED'));

    const result = await awaitVerdict('run-1', 5000, { getRun, pollMs: 1 });

    expect(result.status).toBe('PASSED');
    expect(getRun).toHaveBeenCalledTimes(1);
  });

  it('keeps polling until the run reaches a terminal status', async () => {
    const getRun = vi
      .fn()
      .mockResolvedValueOnce(run('RUNNING'))
      .mockResolvedValueOnce(run('RUNNING'))
      .mockResolvedValueOnce(run('FAILED'));

    const result = await awaitVerdict('run-1', 5000, { getRun, pollMs: 1 });

    expect(result.status).toBe('FAILED');
    expect(getRun).toHaveBeenCalledTimes(3);
  });

  it('gives up at the deadline rather than waiting forever', async () => {
    const getRun = vi.fn().mockResolvedValue(run('RUNNING'));

    const result = await awaitVerdict('run-1', 20, { getRun, pollMs: 5 });

    expect(result).toBeNull();
  });

  it('treats a vanished row as finished, not as a timeout', async () => {
    // There is nothing left to wait for. Reporting a timeout would invent a
    // failure for a run that no longer exists.
    const getRun = vi.fn().mockResolvedValue(null);

    const result = await awaitVerdict('run-1', 5000, { getRun, pollMs: 1 });

    expect(result.status).toBe('MISSING');
  });

  it('treats every terminal status as terminal', async () => {
    for (const status of ['PASSED', 'FAILED', 'ERROR', 'SUPERSEDED']) {
      const getRun = vi.fn().mockResolvedValue(run(status));
      const result = await awaitVerdict('run-1', 5000, { getRun, pollMs: 1 });
      expect(result.status).toBe(status);
      expect(getRun).toHaveBeenCalledTimes(1);
    }
  });
});

describe('processTestRun', () => {
  it('ignores a job with no run id', async () => {
    await processTestRun({ id: 'job-1', data: {} });

    expect(mocks.getRunById).not.toHaveBeenCalled();
    expect(mocks.dispatchTestRun).not.toHaveBeenCalled();
  });

  it('ignores a job whose run no longer exists', async () => {
    mocks.getRunById.mockResolvedValue(null);

    await processTestRun({ id: 'job-1', data: { runId: 'run-1' } });

    expect(mocks.dispatchTestRun).not.toHaveBeenCalled();
  });

  it('does not rebuild a run that already finished', async () => {
    mocks.getRunById.mockResolvedValue(run('PASSED'));

    await processTestRun({ id: 'job-1', data: { runId: 'run-1' } });

    expect(mocks.markRunning).not.toHaveBeenCalled();
    expect(mocks.dispatchTestRun).not.toHaveBeenCalled();
  });

  it('marks the run running before spawning in local mode', async () => {
    mocks.getRunById.mockResolvedValue(run('QUEUED'));
    mocks.readDispatchConfig.mockReturnValue({
      mode: 'local',
      entry: 'adapter.js',
      timeoutMs: 5000,
    });
    mocks.dispatchTestRun.mockResolvedValue({
      mode: 'local',
      outcome: 'spawned',
      detail: { exitCode: 0 },
    });
    // The adapter reported while it ran, so the next read is terminal.
    mocks.getRunById
      .mockResolvedValueOnce(run('QUEUED'))
      .mockResolvedValueOnce(run('PASSED'));

    await processTestRun({ id: 'job-1', data: { runId: 'run-1' } });

    // The owner identifies the process; the adapter id is the fence this claim
    // mints and the report must return.
    expect(mocks.markRunning).toHaveBeenCalledWith('run-1', {
      leaseOwner: expect.any(String),
      adapterId: expect.any(String),
    });
    expect(mocks.failRun).not.toHaveBeenCalled();
  });

  it('dispatches exactly once when the claim is won', async () => {
    mocks.getRunById.mockResolvedValue(run('QUEUED'));
    mocks.readDispatchConfig.mockReturnValue({
      mode: 'local',
      entry: 'adapter.js',
      timeoutMs: 5000,
    });
    mocks.markRunning.mockResolvedValue(1);
    mocks.dispatchTestRun.mockResolvedValue({
      mode: 'local',
      outcome: 'spawned',
      detail: { exitCode: 0 },
    });
    mocks.getRunById
      .mockResolvedValueOnce(run('QUEUED'))
      .mockResolvedValueOnce(run('PASSED'));

    await processTestRun({ id: 'job-1', data: { runId: 'run-1' } });

    // The count, not the final status: a dispatch that happened and was then
    // forgotten would still leave the same status behind.
    expect(mocks.dispatchTestRun).toHaveBeenCalledTimes(1);
  });

  it('does not dispatch when the run is already RUNNING, because the claim is lost', async () => {
    // A retry arriving while the first attempt is still building. `RUNNING` is
    // claimable on purpose — that is the state a watcher picks up — so reaching
    // the claim is expected; winning it is not.
    mocks.getRunById.mockResolvedValue(run('RUNNING'));
    mocks.readDispatchConfig.mockReturnValue({
      mode: 'local',
      entry: 'adapter.js',
      timeoutMs: 5000,
    });
    mocks.markRunning.mockResolvedValue(0);

    await processTestRun({ id: 'job-1', data: { runId: 'run-1' } });

    expect(mocks.markRunning).toHaveBeenCalledWith('run-1', {
      leaseOwner: expect.any(String),
      adapterId: expect.any(String),
    });
    expect(mocks.dispatchTestRun).not.toHaveBeenCalled();
    expect(mocks.failRun).not.toHaveBeenCalled();
  });

  it('does not dispatch when the compare-and-swap returns 0', async () => {
    // The read said `QUEUED`, and the claim still lost: another processor won the
    // race between the read and the write. That is the case a read-then-write
    // cannot see, and the only thing standing between it and a second adapter is
    // reading this count.
    mocks.getRunById.mockResolvedValue(run('QUEUED'));
    mocks.readDispatchConfig.mockReturnValue({
      mode: 'local',
      entry: 'adapter.js',
      timeoutMs: 5000,
    });
    mocks.markRunning.mockResolvedValue(0);

    await processTestRun({ id: 'job-1', data: { runId: 'run-1' } });

    expect(mocks.dispatchTestRun).not.toHaveBeenCalled();
    expect(mocks.failRun).not.toHaveBeenCalled();
  });

  it('does not dispatch again when a failed failRun leaves the run RUNNING', async () => {
    const { DispatchError } = await vi.importActual(
      '../services/adapter-dispatch.js',
    );
    mocks.readDispatchConfig.mockReturnValue({
      mode: 'local',
      entry: 'adapter.js',
      timeoutMs: 5000,
    });

    // Attempt 1: the dispatch refuses, and recording that failure fails too, so
    // the row is never moved out of `RUNNING`.
    mocks.getRunById.mockResolvedValue(run('QUEUED'));
    mocks.markRunning.mockResolvedValue(1);
    mocks.dispatchTestRun.mockRejectedValue(
      new DispatchError('refused', 'ADAPTER_NOT_CONFIGURED'),
    );
    mocks.failRun.mockRejectedValue(new Error('the database is unavailable'));

    await expect(
      processTestRun({ id: 'job-1', data: { runId: 'run-1' } }),
    ).rejects.toMatchObject({ code: 'ADAPTER_NOT_CONFIGURED' });

    expect(mocks.dispatchTestRun).toHaveBeenCalledTimes(1);

    // Attempt 2 — the BullMQ retry. The row is still `RUNNING`, so this processor
    // loses the claim. Built once, not twice.
    mocks.getRunById.mockResolvedValue(run('RUNNING'));
    mocks.markRunning.mockResolvedValue(0);

    await processTestRun({ id: 'job-1', data: { runId: 'run-1' } });

    expect(mocks.markRunning).toHaveBeenCalledTimes(2);
    expect(mocks.dispatchTestRun).toHaveBeenCalledTimes(1);
  });

  it('leaves the run queued in watch mode, because that is the offer a watcher claims', async () => {
    mocks.getRunById.mockResolvedValue(run('QUEUED'));
    mocks.readDispatchConfig.mockReturnValue({
      mode: 'watch',
      entry: null,
      timeoutMs: 5000,
    });
    mocks.dispatchTestRun.mockResolvedValue({
      mode: 'watch',
      outcome: 'awaiting_watcher',
      detail: null,
    });
    // The watcher claimed and finished it while the worker waited.
    mocks.getRunById
      .mockResolvedValueOnce(run('QUEUED'))
      .mockResolvedValueOnce(run('PASSED'));

    await processTestRun({ id: 'job-1', data: { runId: 'run-1' } });

    // Marking it RUNNING here would hide it from the watcher for good.
    expect(mocks.markRunning).not.toHaveBeenCalled();
    expect(mocks.failRun).not.toHaveBeenCalled();
  });

  it('fails the run and throws when nothing ever reports', async () => {
    mocks.getRunById.mockResolvedValue(run('QUEUED'));
    mocks.readDispatchConfig.mockReturnValue({
      mode: 'local',
      entry: 'adapter.js',
      timeoutMs: 30,
    });
    mocks.dispatchTestRun.mockResolvedValue({
      mode: 'local',
      outcome: 'spawned',
      detail: { exitCode: 0, signal: null, durationMs: 5, stderrTail: '' },
    });

    await expect(
      processTestRun({ id: 'job-1', data: { runId: 'run-1' } }),
    ).rejects.toMatchObject({ code: 'ADAPTER_NO_REPORT' });

    expect(mocks.failRun).toHaveBeenCalledWith('run-1', {
      code: 'ADAPTER_NO_REPORT',
      message: expect.stringContaining('without returning a result'),
    });
  });

  it('still fails the run when the dispatch itself refuses', async () => {
    mocks.getRunById.mockResolvedValue(run('QUEUED'));
    mocks.readDispatchConfig.mockReturnValue({
      mode: 'none',
      entry: null,
      timeoutMs: 30,
    });
    const { DispatchError } = await vi.importActual(
      '../services/adapter-dispatch.js',
    );
    mocks.dispatchTestRun.mockRejectedValue(
      new DispatchError('not configured', 'ADAPTER_NOT_CONFIGURED'),
    );

    await expect(
      processTestRun({ id: 'job-1', data: { runId: 'run-1' } }),
    ).rejects.toMatchObject({ code: 'ADAPTER_NOT_CONFIGURED' });

    // The dispatch path failed before any report could arrive, so the named
    // reason has to be recorded by the worker.
    expect(mocks.failRun).toHaveBeenCalledWith('run-1', {
      code: 'ADAPTER_NOT_CONFIGURED',
      message: 'not configured',
    });
  });
});

describe('a failure that cannot be persisted is visible', () => {
  /**
   * When the database is what is broken, the run cannot be moved out of `RUNNING`.
   * The CAS guard then stops any retry from dispatching again, so the run waits for
   * the orphan sweep — which reports `ADAPTER_ORPHANED`, a different reason.
   *
   * Until this marker existed the only trace was a prose line with no stable
   * identifier, in a log large enough that nobody would grep it. These tests pin the
   * signal, the survival of the original error, and the fact that a broken logger
   * cannot turn a diagnosable failure into a crash.
   */

  const refuseDispatch = async () => {
    mocks.getRunById.mockResolvedValue(run('QUEUED'));
    mocks.readDispatchConfig.mockReturnValue({
      mode: 'local',
      entry: 'adapter.js',
      timeoutMs: 5000,
    });
    const { DispatchError } = await vi.importActual(
      '../services/adapter-dispatch.js',
    );
    mocks.dispatchTestRun.mockRejectedValue(
      new DispatchError('not configured', 'ADAPTER_NOT_CONFIGURED'),
    );
  };

  it('emits a stable marker carrying the run, the original code and the stage', async () => {
    await refuseDispatch();
    const persistenceError = new Error('could not reach the database');
    persistenceError.code = 'P1001';
    mocks.failRun.mockRejectedValue(persistenceError);

    await expect(
      processTestRun({ id: 'job-1', data: { runId: 'run-1' } }),
    ).rejects.toMatchObject({ code: 'ADAPTER_NOT_CONFIGURED' });

    expect(loggerMock.error).toHaveBeenCalledWith(TERMINAL_PERSIST_FAILED, {
      runId: 'run-1',
      failureCode: 'ADAPTER_NOT_CONFIGURED',
      stage: 'dispatch',
      persistenceError: 'PRISMA_P1001',
      outcome: 'RUN_LEFT_RUNNING',
    });
  });

  it('retries a transient refusal before declaring the failure unrecorded', async () => {
    await refuseDispatch();
    const blip = new Error('connection reset');
    blip.code = 'ECONNRESET';
    // A momentary blip, then the database answers.
    mocks.failRun.mockRejectedValueOnce(blip).mockResolvedValue(true);

    await expect(
      processTestRun({ id: 'job-1', data: { runId: 'run-1' } }),
    ).rejects.toMatchObject({ code: 'ADAPTER_NOT_CONFIGURED' });

    // One attempt would have left the run RUNNING for the whole orphan threshold
    // and then reported it under the wrong reason.
    expect(mocks.failRun).toHaveBeenCalledTimes(2);
    expect(loggerMock.error).not.toHaveBeenCalledWith(
      TERMINAL_PERSIST_FAILED,
      expect.anything(),
    );
  });

  it('gives up after a bounded number of attempts, so the worker cannot spin', async () => {
    await refuseDispatch();
    mocks.failRun.mockRejectedValue(new Error('the database is unavailable'));

    await expect(
      processTestRun({ id: 'job-1', data: { runId: 'run-1' } }),
    ).rejects.toMatchObject({ code: 'ADAPTER_NOT_CONFIGURED' });

    expect(mocks.failRun).toHaveBeenCalledTimes(3);
  });

  it('keeps the original failure as the one that propagates', async () => {
    await refuseDispatch();
    mocks.failRun.mockRejectedValue(new Error('the database is unavailable'));

    // If the persistence error replaced this, BullMQ would record a database
    // problem as the job's failure and the real cause would be lost.
    await expect(
      processTestRun({ id: 'job-1', data: { runId: 'run-1' } }),
    ).rejects.toMatchObject({
      code: 'ADAPTER_NOT_CONFIGURED',
      message: 'not configured',
    });
  });

  it('does not dispatch a second adapter when the failure could not be recorded', async () => {
    await refuseDispatch();
    mocks.failRun.mockRejectedValue(new Error('the database is unavailable'));

    await expect(
      processTestRun({ id: 'job-1', data: { runId: 'run-1' } }),
    ).rejects.toBeTruthy();

    // The run is still `RUNNING` in the database; dispatching again would start a
    // second adapter against a run the guard says is already held.
    expect(mocks.dispatchTestRun).toHaveBeenCalledTimes(1);
  });

  it('survives a logger that throws while reporting the persistence failure', async () => {
    await refuseDispatch();
    mocks.failRun.mockRejectedValue(new Error('the database is unavailable'));
    loggerMock.error.mockImplementationOnce(() => {
      throw new Error('the log stream is closed');
    });

    // The original error still comes out, as a rejection rather than an unhandled
    // one — a logging failure must not become the failure.
    await expect(
      processTestRun({ id: 'job-1', data: { runId: 'run-1' } }),
    ).rejects.toMatchObject({ code: 'ADAPTER_NOT_CONFIGURED' });
  });

  it('classifies a persistence error without leaking its message', () => {
    // Stable classifications only: an operator filters on these, and a message can
    // contain a host, a port, or a connection string.
    expect(
      classifyPersistError(Object.assign(new Error('x'), { code: 'P1001' })),
    ).toBe('PRISMA_P1001');
    expect(
      classifyPersistError(Object.assign(new Error('x'), { code: 'P2025' })),
    ).toBe('PRISMA_P2025');
    expect(
      classifyPersistError(
        Object.assign(new Error('x'), { code: 'ECONNREFUSED' }),
      ),
    ).toBe('ECONNREFUSED');
    expect(classifyPersistError(new Error('Connection timed out'))).toBe(
      'TIMEOUT',
    );
    expect(classifyPersistError(new Error('something else'))).toBe('UNKNOWN');
    expect(classifyPersistError(undefined)).toBe('UNKNOWN');
  });

  it('says nothing when the failure was recorded, so the marker means something', async () => {
    await refuseDispatch();
    mocks.failRun.mockResolvedValue(true);

    await expect(
      processTestRun({ id: 'job-1', data: { runId: 'run-1' } }),
    ).rejects.toMatchObject({ code: 'ADAPTER_NOT_CONFIGURED' });

    expect(loggerMock.error).not.toHaveBeenCalledWith(
      TERMINAL_PERSIST_FAILED,
      expect.anything(),
    );
  });
});

describe('shutdown reports what it is waiting for, and keeps waiting', () => {
  /**
   * `worker.close()` waits for the job in flight, so a SIGTERM during a build blocks
   * for as long as a dispatch plus a verdict wait. The chosen policy is to **observe**
   * that wait, not to bound it: force-closing abandons the job, the run sits
   * `RUNNING` until the orphan sweep notices, and a slow deploy is traded for a lost
   * build. These tests pin the observation and, just as importantly, that nothing is
   * killed.
   */

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const fakeWorker = (closeAfterMs) => ({
    close: vi.fn(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, closeAfterMs);
        }),
    ),
  });

  beforeEach(() => {
    mocks.listLiveAdapters.mockReturnValue([]);
    loggerMock.warn.mockClear();
    loggerMock.info.mockClear();
  });

  it('says which run is holding the shutdown, before it starts waiting', async () => {
    mocks.listLiveAdapters.mockReturnValue(['run-wedged']);
    const worker = fakeWorker(1);

    await closePacketTracerWorker({ worker, noticeAfterMs: 10_000 });

    expect(loggerMock.warn).toHaveBeenCalledWith(
      '[WORKER] Shutdown is waiting for an in-flight Packet Tracer build',
      { liveAdapterCount: 1, runIds: ['run-wedged'] },
    );
    expect(worker.close).toHaveBeenCalledTimes(1);
  });

  it('reports at the deadline that it is still blocked on the same run', async () => {
    mocks.listLiveAdapters.mockReturnValue(['run-wedged']);
    const worker = fakeWorker(80);

    await closePacketTracerWorker({ worker, noticeAfterMs: 10 });

    const notice = loggerMock.warn.mock.calls.find(
      (c) => c[0] === '[WORKER] Packet Tracer shutdown is still waiting',
    );
    expect(notice).toBeDefined();
    expect(notice[1]).toMatchObject({
      liveAdapterCount: 1,
      runIds: ['run-wedged'],
      action: 'still-waiting',
      // The whole point of the policy: it noticed, and it did not act.
      forced: false,
    });
    expect(notice[1].waitedMs).toBeGreaterThanOrEqual(10);
  });

  it('does not cut the wait short when the deadline passes', async () => {
    mocks.listLiveAdapters.mockReturnValue(['run-wedged']);
    const worker = fakeWorker(120);

    const startedAt = Date.now();
    await closePacketTracerWorker({ worker, noticeAfterMs: 5 });
    const waited = Date.now() - startedAt;

    // It waited for the worker, not for the deadline.
    expect(waited).toBeGreaterThanOrEqual(100);
    expect(worker.close).toHaveBeenCalledTimes(1);
  });

  it('says nothing extra when the shutdown finishes before the deadline', async () => {
    const worker = fakeWorker(1);

    await closePacketTracerWorker({ worker, noticeAfterMs: 10_000 });
    await sleep(20);

    expect(loggerMock.warn).not.toHaveBeenCalledWith(
      '[WORKER] Packet Tracer shutdown is still waiting',
      expect.anything(),
    );
  });

  it('reports how long the shutdown actually took', async () => {
    const worker = fakeWorker(20);

    await closePacketTracerWorker({ worker, noticeAfterMs: 10_000 });

    const stopped = loggerMock.info.mock.calls.find((c) =>
      String(c[0]).includes('Packet Tracer worker stopped'),
    );
    expect(stopped[1].waitedMs).toBeGreaterThanOrEqual(15);
  });
});

/**
 * The exam viewer at the worker's boundary.
 *
 * Two things are being pinned here, and they are different questions:
 *
 *   - **When** a window opens: only for `PASSED`, only with a resolved artifact.
 *   - **For how long**: the duration handed over is the run's own
 *     `spec.timer.countDownMs`, taken from `resolveViewerTarget` and passed through
 *     unchanged. The worker does not interpret it, default it, or substitute
 *     `durationMinutes`.
 *
 * The verdict-safety rule is asserted the same way throughout: `failRun` is never
 * called, because a viewer that fails to open must not rewrite a `PASSED` run.
 */
describe('openExamViewerForPassedRun — who gets a window, and for how long', () => {
  const PASSED_RUN = { id: 'run-1', status: 'PASSED' };

  it('opens the viewer with the run id and its own countDownMs', async () => {
    // 60_000 is the value the teacher's "Timer (minutes) = 1" produces, and it is the
    // number that must arrive intact — not 30 minutes, which is what the assessment's
    // separate `durationMinutes` holds for the same version.
    mocks.resolveViewerTarget.mockResolvedValue({
      filePath: 'C:\\storage\\ab\\cd\\deadbeef.pka',
      previewDurationMs: 60_000,
      versionId: 'version-1',
      artifactSha256: 'a'.repeat(64),
    });

    await openExamViewerForPassedRun(PASSED_RUN);

    expect(mocks.resolveViewerTarget).toHaveBeenCalledWith('run-1');
    expect(viewerMocks.openExamViewer).toHaveBeenCalledWith({
      filePath: 'C:\\storage\\ab\\cd\\deadbeef.pka',
      runId: 'run-1',
      durationMs: 60_000,
      // What the durable row records about the artifact on screen, plus the store that
      // writes it: without these the expiry dies with this process.
      versionId: 'version-1',
      artifactSha256: 'a'.repeat(64),
      store: expect.anything(),
    });
    expect(mocks.failRun).not.toHaveBeenCalled();
  });

  it('passes an untimed configuration through as null rather than inventing a duration', async () => {
    mocks.resolveViewerTarget.mockResolvedValue({
      filePath: 'C:\\storage\\ab\\cd\\deadbeef.pka',
      previewDurationMs: null,
    });

    await openExamViewerForPassedRun(PASSED_RUN);

    expect(viewerMocks.openExamViewer).toHaveBeenCalledWith(
      expect.objectContaining({ durationMs: null }),
    );
  });

  it('opens nothing for a FAILED run', async () => {
    await openExamViewerForPassedRun({ id: 'run-1', status: 'FAILED' });

    expect(mocks.resolveViewerTarget).not.toHaveBeenCalled();
    expect(viewerMocks.openExamViewer).not.toHaveBeenCalled();
  });

  it('opens nothing for an ERROR run', async () => {
    await openExamViewerForPassedRun({ id: 'run-1', status: 'ERROR' });

    expect(mocks.resolveViewerTarget).not.toHaveBeenCalled();
    expect(viewerMocks.openExamViewer).not.toHaveBeenCalled();
  });

  it('opens nothing when the artifact is gone', async () => {
    // `resolveViewerTarget` answers null when the record or the file is missing.
    mocks.resolveViewerTarget.mockResolvedValue(null);

    await openExamViewerForPassedRun(PASSED_RUN);

    expect(viewerMocks.openExamViewer).not.toHaveBeenCalled();
    expect(mocks.failRun).not.toHaveBeenCalled();
  });

  it('does not touch the verdict when the viewer fails to launch', async () => {
    mocks.resolveViewerTarget.mockResolvedValue({
      filePath: 'C:\\storage\\ab\\cd\\deadbeef.pka',
      previewDurationMs: 60_000,
    });
    viewerMocks.openExamViewer.mockResolvedValue({
      opened: false,
      reason: 'launch-failed',
      code: 'PACKET_TRACER_VIEWER_LAUNCH_FAILED',
    });

    await expect(
      openExamViewerForPassedRun(PASSED_RUN),
    ).resolves.toBeUndefined();

    // The run is already PASSED and must stay that way: this path writes nothing.
    expect(mocks.failRun).not.toHaveBeenCalled();
    expect(mocks.markRunning).not.toHaveBeenCalled();
    expect(loggerMock.warn).toHaveBeenCalledWith(
      '[WORKER] The exam viewer did not open',
      expect.objectContaining({
        runId: 'run-1',
        code: 'PACKET_TRACER_VIEWER_LAUNCH_FAILED',
      }),
    );
  });

  it('does not touch the verdict when the target cannot be resolved', async () => {
    mocks.resolveViewerTarget.mockRejectedValue(
      new Error('storage unavailable'),
    );

    await expect(
      openExamViewerForPassedRun(PASSED_RUN),
    ).resolves.toBeUndefined();

    expect(mocks.failRun).not.toHaveBeenCalled();
    expect(viewerMocks.openExamViewer).not.toHaveBeenCalled();
    expect(loggerMock.warn).toHaveBeenCalledWith(
      '[WORKER] Could not resolve the artifact for the exam viewer',
      expect.objectContaining({ runId: 'run-1' }),
    );
  });

  it('closes the previous viewer when a new test starts', async () => {
    // The replacement half of the lifecycle: the close happens at the top of
    // `processTestRun`, before the run is even read, so an old window cannot overlap
    // the new build.
    mocks.getRunById.mockResolvedValue(run('PASSED'));

    await processTestRun({ id: 'job-1', data: { runId: 'run-1' } });

    expect(viewerMocks.closeExamViewer).toHaveBeenCalledTimes(1);
    // And that early return still means no build and no new window.
    expect(mocks.dispatchTestRun).not.toHaveBeenCalled();
    expect(viewerMocks.openExamViewer).not.toHaveBeenCalled();
  });

  it('closes the viewer and disarms its timer on worker shutdown', async () => {
    const worker = { close: vi.fn(() => Promise.resolve()) };
    viewerMocks.closeExamViewer.mockResolvedValue({
      closed: true,
      reason: 'terminated',
      pid: 4321,
    });
    adapterMocks.closePreviousPacketTracer.mockResolvedValue({
      closed: true,
      reason: 'terminated',
      pid: 1234,
    });

    await closePacketTracerWorker({ worker, noticeAfterMs: 10_000 });

    expect(viewerMocks.closeExamViewer).toHaveBeenCalledTimes(1);
    // Proves the adapter mock resolves to the very module the worker imports — a wrong
    // specifier would leave the real one wired in, and the real one signals a pid it
    // finds recorded in the temp directory.
    expect(adapterMocks.closePreviousPacketTracer).toHaveBeenCalledTimes(1);
    const stopped = loggerMock.info.mock.calls.find((c) =>
      String(c[0]).includes('Packet Tracer worker stopped'),
    );
    // The reason is recorded, so a shutdown that could not close the window is visible
    // rather than silent.
    expect(stopped[1]).toMatchObject({ examViewer: 'terminated' });
  });
});
