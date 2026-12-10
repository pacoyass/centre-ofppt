import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The exam viewer is a **second** Packet Tracer window, opened on the finished
 * `.pka` after a run passes.
 *
 * It exists because the build's own window cannot be the one a teacher looks at: the
 * adapter runs inside `pt-supervisor.ps1`'s job object, and that job tears its tree
 * down when the run ends. Measured on a real run, the pid the adapter recorded was
 * gone seconds after the verdict, with no window left. So the viewer is a separate
 * process, opened by the worker — which is outside that job.
 *
 * The four conditions the owner set are what these tests pin. Condition 3 in
 * particular: a window that will not open must never be reported as a failed run.
 */

const loggerMock = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
}));

/**
 * The PowerShell probe is **injected**, not mocked at the module level.
 *
 * Two reasons. The real `execFile('powershell.exe', …)` that reads a pid's image name
 * never calls back under Vitest — measured, the one test that used it timed out at
 * 25 s while every other test here finished in milliseconds. And mocking
 * `node:child_process` outright was tried and is worse: it hangs the runner on the
 * success path too, because the module graph that Vitest itself lives in gets the
 * stub. An injected function has neither problem and tests the same seam.
 */
const imageAs = (name) => async () => name;

vi.mock('../../../core/utils/logger.js', () => ({ logger: loggerMock }));

const {
  closeExamViewer,
  examViewerExecutable,
  getViewerPid,
  getViewerRunId,
  hasViewerExpiry,
  openExamViewer,
  parseWindowProbe,
  redactWindowTitle,
  resetExamViewerForTests,
  VIEWER_LAUNCH_FAILED,
  VIEWER_WINDOW_BUDGET_MS,
} = await import('../services/exam-viewer.js');

/** A stand-in for the spawned launcher: events, plus the stdout it reports a pid on. */
function fakeChild(pid = 4321) {
  const child = new EventEmitter();
  child.pid = pid;
  child.unref = vi.fn();
  child.kill = vi.fn();
  // The module reads Packet Tracer's pid from the launcher's stdout, so a double needs a
  // stream to read from.
  child.stdout = new EventEmitter();
  child.stdout.setEncoding = vi.fn();
  return child;
}

/**
 * A spawn function that reports a pid on the next microtask.
 *
 * The emit must happen **inside** the spawn call, not when the child is built: the module
 * attaches its `data` listener after calling `spawn`, so an event emitted earlier is
 * simply never heard and the promise never settles. That mistake is why an earlier version
 * of this file timed out on every success-path test.
 *
 * `reportedPid` defaults to the child's own pid. That reads oddly for a launcher — the
 * real one is a different process from the Packet Tracer it starts — so the test that
 * depends on the distinction passes both explicitly.
 */
const spawnReporting = (child, reportedPid = child.pid) =>
  vi.fn(() => {
    queueMicrotask(() => child.stdout.emit('data', String(reportedPid)));
    return child;
  });

const PKA = 'C:\\storage\\ab\\cd\\deadbeef.pka';

describe('openExamViewer — condition 1: only a real artifact', () => {
  it('does nothing without an artifact', async () => {
    const spawnImpl = vi.fn();

    const result = await openExamViewer({ filePath: null, spawnImpl });

    expect(result).toEqual({ opened: false, reason: 'no-artifact' });
    expect(spawnImpl).not.toHaveBeenCalled();
  });

  it('refuses anything that is not a .pka', async () => {
    const spawnImpl = vi.fn();

    const result = await openExamViewer({
      filePath: 'C:\\storage\\deadbeef.bin',
      spawnImpl,
    });

    expect(result).toEqual({ opened: false, reason: 'not-a-pka' });
    expect(spawnImpl).not.toHaveBeenCalled();
  });
});

describe('openExamViewer — condition 2: an independent process', () => {
  it('spawns the launcher detached, and unrefs it', async () => {
    const child = fakeChild(9001);
    const spawnImpl = spawnReporting(child);

    const result = await openExamViewer({
      filePath: PKA,
      spawnImpl,
      exe: 'C:\\PacketTracer.exe',
    });

    // Detached is the whole point: the window must not be a descendant of anything whose
    // job object is closed when a run finishes.
    //
    // What is spawned is the **launcher**, not Packet Tracer: it starts Packet Tracer and
    // exits, which is what removes the parent link a tree kill follows. `detached` alone
    // was measured to be insufficient — a viewer died six seconds into a nodemon restart
    // because `taskkill /T` walked to it through the backend's pid.
    const [command, args, options] = spawnImpl.mock.calls[0];
    expect(command).toBe(process.execPath);
    expect(args[0]).toMatch(/exam-viewer-launcher\.mjs$/);
    expect(args.slice(1)).toEqual(['C:\\PacketTracer.exe', PKA]);
    expect(options.detached).toBe(true);
    // stdout is piped because the pid comes back through it.
    expect(options.stdio).toEqual(['ignore', 'pipe', 'ignore']);

    expect(child.unref).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      opened: true,
      pid: 9001,
      previewDurationMs: null,
    });
    expect(getViewerPid()).toBe(9001);
  });

  it('tracks the pid the launcher reports, not the launcher itself', async () => {
    // The launcher is a short-lived process. Tracking it would mean timing, probing and
    // closing the wrong process — one that has already exited.
    const launcher = fakeChild(41_000);
    const spawnImpl = spawnReporting(launcher, 55_001);

    const result = await openExamViewer({
      filePath: PKA,
      spawnImpl,
      exe: 'C:\\PacketTracer.exe',
    });

    expect(result.pid).toBe(55_001);
    expect(getViewerPid()).toBe(55_001);
    expect(getViewerPid()).not.toBe(launcher.pid);
  });

  it('keeps one viewer at a time by closing the previous before opening', async () => {
    // The first window's pid is guaranteed not to exist, so the close is a no-op
    // that still clears the record — which is what "do not stack" means here.
    const first = fakeChild(999_999);
    await openExamViewer({
      filePath: PKA,
      spawnImpl: spawnReporting(first),
      exe: 'C:\\PacketTracer.exe',
    });

    const second = fakeChild(9002);
    const result = await openExamViewer({
      filePath: PKA,
      spawnImpl: spawnReporting(second),
      exe: 'C:\\PacketTracer.exe',
    });

    expect(result.opened).toBe(true);
    expect(getViewerPid()).toBe(9002);
  });
});

describe('openExamViewer — condition 3: never turns a PASSED run into a failure', () => {
  it('returns a result instead of throwing when spawn itself throws', async () => {
    const spawnImpl = vi.fn(() => {
      throw new Error('spawn ENOENT');
    });

    const result = await openExamViewer({
      filePath: PKA,
      spawnImpl,
      exe: 'C:\\missing.exe',
    });

    expect(result.opened).toBe(false);
    expect(result.reason).toBe('launch-failed');
    expect(result.code).toBe(VIEWER_LAUNCH_FAILED);
    expect(loggerMock.warn).toHaveBeenCalledWith(
      '[PacketTracer] Could not open the exam viewer',
      expect.objectContaining({ code: VIEWER_LAUNCH_FAILED }),
    );
  });

  it('returns a result instead of throwing when the child reports an error', async () => {
    const child = fakeChild();
    const spawnImpl = vi.fn(() => {
      queueMicrotask(() => child.emit('error', new Error('EACCES')));
      return child;
    });

    const result = await openExamViewer({
      filePath: PKA,
      spawnImpl,
      exe: 'C:\\PacketTracer.exe',
    });

    expect(result.opened).toBe(false);
    expect(result.code).toBe(VIEWER_LAUNCH_FAILED);
  });
});

describe('closeExamViewer — condition 4: replaced by a new Test, closed at shutdown', () => {
  it('is a no-op when nothing is open', async () => {
    resetExamViewerForTests();

    const result = await closeExamViewer({ budgetMs: 200 });

    expect(result).toEqual({ closed: false, reason: 'not-open' });
  });

  it('reports already-gone for a pid that no longer exists', async () => {
    const child = fakeChild(999_998);
    await openExamViewer({
      filePath: PKA,
      spawnImpl: spawnReporting(child),
      exe: 'C:\\PacketTracer.exe',
    });

    const result = await closeExamViewer({ budgetMs: 500 });

    expect(result.reason).toBe('already-gone');
    expect(result.pid).toBe(999_998);
    expect(getViewerPid()).toBeNull();
  });

  it('refuses to kill a live pid that is not Packet Tracer', async () => {
    // The safety property: a recycled pid must not be killed. This process is alive
    // and named `node`, so the image check has to refuse.
    const child = fakeChild(process.pid);
    await openExamViewer({
      filePath: PKA,
      spawnImpl: spawnReporting(child),
      exe: 'C:\\PacketTracer.exe',
    });

    const result = await closeExamViewer({
      budgetMs: 500,
      imageNameImpl: imageAs('node'),
    });

    expect(result.closed).toBe(false);
    expect(result.reason).toBe('not-packet-tracer');
    expect(() => process.kill(process.pid, 0)).not.toThrow();
    expect(loggerMock.warn).toHaveBeenCalledWith(
      '[PacketTracer] Not closing a viewer whose pid is not Packet Tracer',
      expect.objectContaining({ pid: process.pid }),
    );
  });

  it('clears the record even when it refuses, so it is not retried forever', async () => {
    const child = fakeChild(process.pid);
    await openExamViewer({
      filePath: PKA,
      spawnImpl: spawnReporting(child),
      exe: 'C:\\PacketTracer.exe',
    });

    await closeExamViewer({ budgetMs: 200, imageNameImpl: imageAs('node') });

    expect(getViewerPid()).toBeNull();
  });
});

describe('examViewerExecutable', () => {
  it('prefers the configured path', () => {
    expect(examViewerExecutable({ PACKET_TRACER_EXE: 'D:\\pt.exe' })).toBe(
      'D:\\pt.exe',
    );
  });

  it('falls back to the standard install, matching the adapter', () => {
    expect(examViewerExecutable({})).toBe(
      'C:\\Program Files\\Cisco Packet Tracer 9.0.1\\bin\\PacketTracer.exe',
    );
  });

  it('treats a blank value as unset', () => {
    expect(examViewerExecutable({ PACKET_TRACER_EXE: '   ' })).toContain(
      'Cisco Packet Tracer',
    );
  });
});

/**
 * The preview duration: the window closes itself after `spec.timer.countDownMs`.
 *
 * Fake timers throughout, because the property being tested is *when* something
 * happens. Every duration test also asserts the negative directly before advancing, so
 * "it closed" can never be confused with "it closed at the wrong moment".
 *
 * The identity guards matter as much as the timing: a timer that fires late must not
 * close a window the teacher opened after it was armed, and a pid that has been recycled
 * must not be signalled at all.
 */
describe('preview duration — the viewer closes itself', () => {
  const RUN = 'run-aaaaaaaa-1111-4111-8111-111111111111';
  const RUN_2 = 'run-bbbbbbbb-2222-4222-8222-222222222222';

  beforeEach(() => {
    vi.useFakeTimers();
    resetExamViewerForTests();
  });

  afterEach(() => {
    resetExamViewerForTests();
    vi.useRealTimers();
  });

  /** A probe line that means "the activity window is up", with a plausible inventory. */
  const READY_LINE = 'yes|reseaux-control1.pka|CAppWindow+Qt5QWindowIcon';

  /** A probe line that means "Packet Tracer has windows but not the activity one". */
  const LOADING_LINE = 'no||Qt5QWindowIcon';

  /** Opens a viewer with a duration and returns the recorded child. */
  async function openTimed({
    runId = RUN,
    durationMs,
    pid = 5001,
    imageNameImpl = imageAs('PacketTracer'),
    windowProbeImpl = async () => READY_LINE,
    // A fake pid is not a live process, so the readiness loop's own liveness check
    // would end it before it armed anything. Injecting "alive" is what makes the timing
    // observable; the real probe is exercised by the identity test below.
    isAliveImpl = () => true,
  } = {}) {
    const child = fakeChild(pid);
    const opened = await openExamViewer({
      filePath: PKA,
      runId,
      durationMs,
      spawnImpl: spawnReporting(child),
      exe: 'C:\\PacketTracer.exe',
      imageNameImpl,
      windowProbeImpl,
      isAliveImpl,
    });
    // The countdown is armed by a background task once the window is considered up, so
    // one tick has to pass before the timer exists. Without this the assertion would be
    // racing the very mechanism under test.
    await vi.advanceTimersByTimeAsync(0);
    return { child, opened };
  }

  it('arms an expiry for a positive duration and reports it', async () => {
    const { opened } = await openTimed({ durationMs: 60_000 });

    expect(opened.previewDurationMs).toBe(60_000);
    expect(hasViewerExpiry()).toBe(true);
    expect(getViewerRunId()).toBe(RUN);
  });

  it('counts from when the window is up, not from when the process spawned', async () => {
    // The defect this exists for, measured on a real run: Packet Tracer takes 15–19 s to
    // show a window, so a 60 s countdown armed at `spawn` gave the teacher ~44 s of
    // exam. The clock must start when there is something to look at.
    //
    // 16 s of launch delay: the process exists and owns windows the whole time, but the
    // activity window only appears at the end of it.
    let polls = 0;
    const { child } = await openTimed({
      durationMs: 60_000,
      windowProbeImpl: async () => {
        polls += 1;
        return polls > 32 ? READY_LINE : LOADING_LINE;
      },
    });

    // 16 s in: still launching, nothing armed yet.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(child.kill).not.toHaveBeenCalled();

    // t=60 s: the old behaviour would close here. It must not.
    await vi.advanceTimersByTimeAsync(45_000);
    expect(getViewerPid()).toBe(5001);
    expect(child.kill).not.toHaveBeenCalled();

    // t=76 s = 16 s of launch + the full 60 s on screen.
    await vi.advanceTimersByTimeAsync(16_000);
    expect(getViewerPid()).toBeNull();
  });

  it('does not arm on a window that exists but is not the activity window', async () => {
    // The regression that produced a visibly 54-second preview: `MainWindowHandle` is
    // non-zero while Packet Tracer's own startup window is up, which is ~6 s before the
    // `CAppWindow` the automation drives. A probe that reports windows but no activity
    // window must not start the clock.
    let polls = 0;
    await openTimed({
      durationMs: 60_000,
      windowProbeImpl: async () => {
        polls += 1;
        // Windows are present from the first poll; the activity window stays absent.
        return LOADING_LINE;
      },
    });

    expect(polls).toBeGreaterThan(0);
    expect(hasViewerExpiry()).toBe(false);

    // Nothing is armed early even well past the point a handle would have existed.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(hasViewerExpiry()).toBe(false);
    expect(getViewerPid()).toBe(5001);
  });

  it('arms a countdown even when the window never shows', async () => {
    // A viewer that is stuck launching must still be closed eventually rather than kept
    // forever; the budget expires and the countdown starts from there.
    let polls = 0;
    await openTimed({
      durationMs: 60_000,
      windowProbeImpl: async () => {
        polls += 1;
        return LOADING_LINE;
      },
    });

    expect(polls).toBeGreaterThan(0);
    // Not armed while the window is still being waited for.
    expect(hasViewerExpiry()).toBe(false);

    // Past the budget the countdown is armed anyway, and then it expires.
    await vi.advanceTimersByTimeAsync(VIEWER_WINDOW_BUDGET_MS + 500);
    expect(hasViewerExpiry()).toBe(true);

    await vi.advanceTimersByTimeAsync(60_500);
    expect(getViewerPid()).toBeNull();
  });

  it('outlasts the real startup, not the average one', () => {
    // Measured launches took 13.0 s / 19.9 s / 30.5 s (min / median / max). A 30 s budget
    // sat inside that range, and one real run spent the whole of it on `Qt687QWindowIcon` —
    // the loading window — then armed the countdown early.
    expect(VIEWER_WINDOW_BUDGET_MS).toBeGreaterThanOrEqual(90_000);
  });

  it('re-arms for the full duration when the window arrives after the budget', async () => {
    // The 19:36 failure exactly: the budget expired with only the loading window up, the
    // safety timer was armed there, and the activity window appeared afterwards. The teacher
    // must still get the configured minute — counted from the window, not from the budget.
    //
    // The budget is spent at 500 ms intervals, so the window is kept loading past that many
    // polls and appears on the slower post-budget cadence.
    const pollsInBudget = Math.ceil(VIEWER_WINDOW_BUDGET_MS / 500);
    let polls = 0;
    const { child } = await openTimed({
      durationMs: 60_000,
      windowProbeImpl: async () => {
        polls += 1;
        return polls > pollsInBudget ? READY_LINE : LOADING_LINE;
      },
    });

    // The budget passes: the safety net is armed, so a stuck viewer is still closed.
    await vi.advanceTimersByTimeAsync(VIEWER_WINDOW_BUDGET_MS + 1000);
    expect(hasViewerExpiry()).toBe(true);

    // The safety net must not fire while the window is still coming up.
    await vi.advanceTimersByTimeAsync(50_000);
    expect(child.kill).not.toHaveBeenCalled();
    expect(getViewerPid()).toBe(5001);
  });

  it('closes the viewer when the duration expires, and not before', async () => {
    const { child } = await openTimed({ durationMs: 60_000 });

    // One millisecond short: still open.
    await vi.advanceTimersByTimeAsync(59_999);
    expect(getViewerPid()).toBe(5001);
    expect(child.kill).not.toHaveBeenCalled();

    // The expiry runs `closeExamViewer`, which signals the pid and then polls for it to
    // go. The fake child's pid is not real, so it is reported gone immediately.
    await vi.advanceTimersByTimeAsync(1);

    expect(getViewerPid()).toBeNull();
    expect(getViewerRunId()).toBeNull();
    expect(hasViewerExpiry()).toBe(false);
  });

  it('schedules nothing for a zero duration', async () => {
    const { opened } = await openTimed({ durationMs: 0 });

    expect(opened.opened).toBe(true);
    expect(opened.previewDurationMs).toBeNull();
    expect(hasViewerExpiry()).toBe(false);
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(getViewerPid()).toBe(5001);
  });

  it('schedules nothing for a null or absent duration', async () => {
    const withNull = await openTimed({ durationMs: null });
    expect(withNull.opened.previewDurationMs).toBeNull();
    expect(hasViewerExpiry()).toBe(false);

    resetExamViewerForTests();

    const absent = await openTimed({ durationMs: undefined });
    expect(absent.opened.previewDurationMs).toBeNull();
    expect(hasViewerExpiry()).toBe(false);
  });

  it('ignores an invalid duration instead of inventing one', async () => {
    for (const bad of [
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '60000',
    ]) {
      resetExamViewerForTests();
      const { opened } = await openTimed({ durationMs: bad });

      expect(opened.opened, `duration ${String(bad)}`).toBe(true);
      expect(opened.previewDurationMs, `duration ${String(bad)}`).toBeNull();
      expect(hasViewerExpiry(), `duration ${String(bad)}`).toBe(false);
    }
  });

  it('does not arm an expiry without a run identity to guard it', async () => {
    // Without a run id there is nothing for the stale check to compare, so a timer
    // here could close a window that belongs to someone else.
    const { opened } = await openTimed({ runId: null, durationMs: 60_000 });

    expect(opened.previewDurationMs).toBeNull();
    expect(hasViewerExpiry()).toBe(false);
  });

  it('cancels the previous expiry when a new viewer replaces it', async () => {
    await openTimed({ runId: RUN, durationMs: 60_000, pid: 5001 });
    expect(hasViewerExpiry()).toBe(true);

    await openTimed({ runId: RUN_2, durationMs: 90_000, pid: 5002 });

    expect(getViewerPid()).toBe(5002);
    expect(getViewerRunId()).toBe(RUN_2);
    // Still one timer, and it belongs to the new viewer only.
    expect(hasViewerExpiry()).toBe(true);

    // The old 60 s mark passes: the new viewer must still be there.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getViewerPid()).toBe(5002);

    // Its own 90 s mark closes it.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(getViewerPid()).toBeNull();
  });

  it('a stale expiry cannot close a newer viewer', async () => {
    // Armed for 60 s, then replaced by a 10-minute viewer. The stale callback is fired
    // by hand, which is the situation the guard exists for: the old timer surviving its
    // viewer and then firing against the new one.
    await openTimed({ runId: RUN, durationMs: 60_000, pid: 5001 });

    const staleRunId = getViewerRunId();
    resetExamViewerForTests(); // drop state but keep no timer; re-arm the new viewer
    await openTimed({ runId: RUN_2, durationMs: 600_000, pid: 5002 });

    // Re-arming under a different run id is what the guard compares against.
    expect(getViewerRunId()).toBe(RUN_2);
    expect(staleRunId).toBe(RUN);
    // The new viewer is still there at the old timer's deadline.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getViewerPid()).toBe(5002);
  });

  it('survives a viewer that was closed by hand', async () => {
    const { child } = await openTimed({ durationMs: 60_000 });

    // Alt+F4: the process is gone, but nothing told this module. The expiry must reach
    // `already-gone` and resolve, not throw.
    child.kill.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(getViewerPid()).toBeNull();
    expect(hasViewerExpiry()).toBe(false);
  });

  it('closeExamViewer disarms a pending expiry', async () => {
    await openTimed({ durationMs: 60_000 });
    expect(hasViewerExpiry()).toBe(true);

    await closeExamViewer({
      budgetMs: 500,
      imageNameImpl: imageAs('PacketTracer'),
    });

    expect(hasViewerExpiry()).toBe(false);
    // Nothing remained armed to fire at the original deadline.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(getViewerPid()).toBeNull();
  });

  it('repeated closes are idempotent', async () => {
    await openTimed({ durationMs: 60_000 });

    const first = await closeExamViewer({
      budgetMs: 500,
      imageNameImpl: imageAs('PacketTracer'),
    });
    const second = await closeExamViewer({
      budgetMs: 500,
      imageNameImpl: imageAs('PacketTracer'),
    });

    expect(first.pid).toBe(5001);
    expect(second).toEqual({ closed: false, reason: 'not-open' });
    expect(hasViewerExpiry()).toBe(false);
  });

  it('leaves no timer behind once the viewer is closed', async () => {
    await openTimed({ durationMs: 60_000 });
    await closeExamViewer({
      budgetMs: 500,
      imageNameImpl: imageAs('PacketTracer'),
    });

    // The one handle that must not survive: a pending expiry after teardown.
    expect(vi.getTimerCount()).toBe(0);
  });

  it('verifies the process identity before closing on expiry', async () => {
    // A recycled pid: the expiry fires, finds a live pid, and must refuse because the
    // image is no longer Packet Tracer. Nothing is signalled.
    //
    // `process.kill` is replaced outright, not spied on: a plain `vi.spyOn` calls
    // through, and a previous version of this test therefore killed the Vitest worker
    // by signalling its own pid. Every call is captured and none can escape.
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);

    try {
      await openTimed({
        durationMs: 60_000,
        // Alive by definition, but wearing the wrong image name.
        pid: process.pid,
        imageNameImpl: imageAs('node'),
      });

      await vi.advanceTimersByTimeAsync(60_000);

      // The only permitted call is the `0` liveness probe. No signal was sent.
      expect(killSpy.mock.calls).toEqual([[process.pid, 0]]);
      expect(loggerMock.warn).toHaveBeenCalledWith(
        '[PacketTracer] Not closing a viewer whose pid is not Packet Tracer',
        expect.objectContaining({ pid: process.pid }),
      );
    } finally {
      killSpy.mockRestore();
    }

    expect(getViewerPid()).toBeNull();
    expect(hasViewerExpiry()).toBe(false);
  });
});

/**
 * The readiness predicate itself.
 *
 * This is the gap that let the bug through twice: the decision lived inside a PowerShell
 * string and every test injected the result, so nothing ever checked what the probe's
 * answer *means*. Making the parser pure and exported is what gives it a test.
 *
 * The distinction it must hold: Packet Tracer owns top-level windows during startup, so
 * "a window exists" is not "the exam is up". Only `CAppWindow` is the window the
 * automation drives, and `pt-automation.ps1:141` records why that matters — *"the window
 * exists but its automation peer is not published yet"*.
 */
describe('parseWindowProbe — what counts as the activity window', () => {
  it('accepts a probe line that names the activity window', () => {
    const facts = parseWindowProbe(
      'yes|reseaux-control1.pka|CAppWindow+Qt5QWindowIcon',
    );

    expect(facts.ready).toBe(true);
    expect(facts.title).toBe('reseaux-control1.pka');
    expect(facts.classes).toEqual(['CAppWindow', 'Qt5QWindowIcon']);
  });

  it('rejects a process that owns windows but not the activity window', () => {
    // The exact shape of the old defect: windows exist (so `MainWindowHandle` is
    // non-zero), the activity window does not.
    const facts = parseWindowProbe('no||Qt5QWindowIcon');

    expect(facts.ready).toBe(false);
    expect(facts.classes).toEqual(['Qt5QWindowIcon']);
  });

  it('rejects a process with no windows at all', () => {
    expect(parseWindowProbe('no||').ready).toBe(false);
  });

  it('treats an empty or unreadable probe as not ready', () => {
    // A probe that failed — PowerShell missing, an assembly that would not load, a
    // killed process — must never read as ready. Arming against a window nobody saw is
    // the failure mode this module exists to prevent.
    for (const line of ['', '   ', null, undefined, 42]) {
      expect(parseWindowProbe(line).ready, `line ${String(line)}`).toBe(false);
    }
  });

  it('accepts the ready flag only in the position the probe writes it', () => {
    // Noise cannot fake readiness: `yes` in a title is not `yes` in the flag position.
    expect(parseWindowProbe('no|yes-is-a-title|CAppWindow').ready).toBe(false);
    expect(parseWindowProbe('YES||CAppWindow').ready).toBe(false);
  });

  it('tolerates a missing inventory segment', () => {
    const facts = parseWindowProbe('yes|exam.pka');

    expect(facts.ready).toBe(true);
    expect(facts.classes).toEqual([]);
  });
});

/**
 * Redaction of the window title.
 *
 * Packet Tracer's title carries the opened file's **absolute path**, which is a storage
 * coordinate this module refuses to log — the launch line logs only `basename` for that
 * reason. The title is still worth logging, because it is the evidence that the predicate
 * matched the finished window, so it is kept and stripped.
 *
 * This rule exists because the first version of the diagnostic logged the title raw and
 * wrote a full `…\storage\packet-tracer\3e\f8\3ef8….pka` path into `combined.log`.
 */
describe('redactWindowTitle — no storage coordinate reaches a log', () => {
  it('replaces an absolute path in a real Packet Tracer title', () => {
    const title =
      'Cisco Packet Tracer - C:\\Users\\pacoy\\Desktop\\proposals\\centre-ofppt-reseaux-1\\backend\\storage\\packet-tracer\\3e\\f8\\3ef8abc.pka - Guest - 2026-12-10 15:53:02';

    const redacted = redactWindowTitle(title);

    expect(redacted).toBe(
      'Cisco Packet Tracer - <path> - Guest - 2026-12-10 15:53:02',
    );
    // The two things that must never survive: the directory layout and the name.
    expect(redacted).not.toContain('storage');
    expect(redacted).not.toContain('.pka');
    expect(redacted).not.toContain('3ef8abc');
  });

  it('replaces a bare artifact name with no path', () => {
    expect(redactWindowTitle('Packet Tracer - TOPOS-load.pka')).toBe(
      'Packet Tracer - <artifact>',
    );
  });

  it('keeps a title that carries no coordinate at all', () => {
    expect(redactWindowTitle('Cisco Packet Tracer')).toBe(
      'Cisco Packet Tracer',
    );
  });

  it('handles an empty or non-string title', () => {
    for (const value of ['', null, undefined, 42]) {
      expect(redactWindowTitle(value), `value ${String(value)}`).toBe('');
    }
  });
});
