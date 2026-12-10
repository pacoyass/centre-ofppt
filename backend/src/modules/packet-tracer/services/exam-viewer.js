import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { logger } from '../../../core/utils/logger.js';

/**
 * The exam viewer: a Packet Tracer window opened on the finished `.pka`.
 *
 * ## Why this is separate from the build
 *
 * The build and the viewing are two different jobs with two different lifetimes, and
 * conflating them is what went wrong twice:
 *
 *   - **The automation's Packet Tracer** places devices, saves, reopens the file to
 *     prove it parses, and then the run ends. That window is a side effect of the
 *     build; it cannot be the thing the teacher looks at, because the adapter is a
 *     child of `pt-supervisor.ps1` and the supervisor's job object tears its tree down
 *     when the run finishes. Measured: the recorded pid was gone seconds after the
 *     verdict, with no window left.
 *   - **The viewer** is a plain `PacketTracer.exe <file>` with no automation, opened by
 *     the **worker**, which is not inside that job. It is expected to outlive the run.
 *
 * ## The four conditions the owner set (2026-12-10)
 *
 * 1. It opens only for a run that actually reached `PASSED`, and only on the artifact
 *    the backend stored — the caller decides that, and this module refuses to guess.
 * 2. It must be an **independent process**, not a descendant of the supervisor,
 *    otherwise the job object closes it with the build. That is why it is launched
 *    here and not in the adapter, and why it is spawned detached.
 * 3. A launch failure must **never** turn a `PASSED` run into a failure. Every path in
 *    this module returns a result; nothing throws.
 * 4. A new Test or a shutdown closes it, so the windows replace and do not stack.
 *
 * ## The preview duration, and what it is not
 *
 * The window closes itself after the duration in the run's own
 * **`spec.timer.countDownMs`** — the Packet Tracer timer the teacher set in
 * `PacketTracerPanel.jsx`. `0` means "no countdown" and opens an untimed window.
 *
 * It is **not** `AssessmentVersion.durationMinutes`. That is the student exam duration
 * `Attempt.expiresAt` is computed from; it is a separate number with a separate
 * meaning, and the two disagree on the live version (30 minutes against 1). Nothing in
 * here reads it.
 *
 * ## The limitation, stated rather than hidden
 *
 * The expiry lives in this process's memory. If the worker exits or restarts before it
 * fires, the timer is gone and the window stays open until the next Test or a shutdown
 * closes it. Making it survive a restart would need durable state — a persisted expiry,
 * Redis scheduling, or a sweep — and none of that exists for the viewer today. It is
 * not claimed to survive a restart.
 *
 * ## Why the pid is tracked rather than the handle
 *
 * The viewer is spawned `detached` and `unref()`d so it outlives this event loop —
 * which is the point — and that also means the handle cannot be relied on later. The
 * pid is kept instead, and a close is gated on the image actually being Packet Tracer
 * before it is used: a pid can be recycled, and killing an unrelated program is worse
 * than leaving a window open.
 */

/** The default install, matching the adapter's own fallback. */
const DEFAULT_VIEWER_EXE =
  'C:\\Program Files\\Cisco Packet Tracer 9.0.1\\bin\\PacketTracer.exe';

/** Recorded as a warning, never as the run's `errorCode`. */
export const VIEWER_LAUNCH_FAILED = 'PACKET_TRACER_VIEWER_LAUNCH_FAILED';

/** How long a close waits for the window to go. */
export const VIEWER_CLOSE_BUDGET_MS = 15_000;

/**
 * How long the viewer is given to put the **activity** window on screen before the
 * countdown is armed anyway as a safety net.
 *
 * Packet Tracer's startup is not the "15–19 s" this comment used to claim. Measured across
 * eight real launches on this machine, the delay from the process existing to `CAppWindow`
 * being published was **13.0 s / 19.9 s / 30.5 s** (min / median / max). The previous 30 s
 * budget sat *inside* that range, so it was already marginal: one run detected at 30 517 ms
 * and only got away with it because the last poll started just before the deadline.
 *
 * It then failed outright. At 19:36:34 a viewer had spent its whole budget with only
 * `Qt687QWindowIcon` — the loading window — on screen; the countdown was armed at the
 * budget, `CAppWindow` appeared afterwards, and the teacher saw roughly 49 seconds of a
 * one-minute preview. Raising the budget is the fix: 90 s is a little over three times the
 * worst observed startup, and the only cost of being generous is that a viewer which never
 * shows a window is closed late rather than never.
 */
export const VIEWER_WINDOW_BUDGET_MS = 90_000;

/**
 * How long the viewer keeps being watched **after** its budget expired.
 *
 * Arming at the budget is a safety net, not a decision: a slow Packet Tracer would otherwise
 * hand the teacher a shortened preview for reasons they cannot see. So the watch continues
 * at a slower cadence, and when the activity window does appear the countdown is re-armed
 * from that moment for the full duration — the teacher gets what they configured, and a
 * viewer that is genuinely stuck is still closed, five minutes in at the latest.
 */
const VIEWER_WINDOW_HARD_DEADLINE_MS = 5 * 60_000;

/** The slower cadence used after the budget, so a long tail costs few probes. */
const VIEWER_WINDOW_LATE_POLL_MS = 5_000;

/** How often the window is looked for while it is coming up. */
const VIEWER_WINDOW_POLL_MS = 500;

/**
 * How long after detection the window facts are read once more.
 *
 * This is the diagnostic that settles whether detection was early. The `MainWindowHandle`
 * predicate was replaced on the theory that it matched a window before the activity
 * window existed; a title or window-inventory change inside this window of time is what
 * turns that theory into evidence, and silence is what refutes it.
 */
const VIEWER_WINDOW_CONFIRM_MS = 10_000;

/**
 * The pid of the window this process opened, if any.
 *
 * Module state, and that is correct here: the worker is one long-lived process and it
 * both opens and closes the viewer, so the pid needs no file to travel through — unlike
 * the adapter's record, which had to cross process boundaries.
 */
let currentViewerPid = null;

/**
 * The run whose artifact the current viewer is showing.
 *
 * This is the identity guard for the expiry timer. A timer is scheduled with the run
 * id it was created for, and it may only act if that id is still the current one — so
 * a timer that somehow survives its viewer can never close a newer window. Storing the
 * pid alone would not be enough, because a pid can be recycled.
 */
let currentViewerRunId = null;

/**
 * The pending expiry timer, or `null`.
 *
 * One timer at a time, always paired with `currentViewerRunId`. It is `unref()`d so a
 * scheduled expiry never keeps the process alive on its own; the worker's own lifecycle
 * is what decides how long the backend runs.
 */
let expiryTimer = null;

/**
 * The pending post-detection diagnostic, or `null`.
 *
 * Tracked like the expiry, not fired-and-forgotten: a close or a replacement must leave
 * no timer behind that would later read a pid belonging to someone else. Bounded and
 * `unref()`d, so it can neither outlive its viewer nor hold the process open.
 */
let confirmTimer = null;

/** @returns {number|null} the open viewer's pid, for diagnostics and tests */
export function getViewerPid() {
  return currentViewerPid;
}

/** @returns {string|null} the run id the open viewer belongs to, for tests */
export function getViewerRunId() {
  return currentViewerRunId;
}

/** @returns {boolean} whether an expiry is currently scheduled, for tests */
export function hasViewerExpiry() {
  return expiryTimer !== null;
}

/**
 * Cancels a pending expiry, if any. Safe to call repeatedly.
 *
 * Kept separate from the state reset so a caller that only wants to disarm the timer
 * cannot accidentally forget part of the teardown.
 */
function clearExpiryTimer() {
  if (expiryTimer !== null) {
    clearTimeout(expiryTimer);
    expiryTimer = null;
  }
}

/**
 * Cancels every timer this module holds. Safe to call repeatedly.
 *
 * Both timers are cancelled together because both refer to a viewer that may be about to
 * disappear, and a diagnostic that fires after the viewer is gone would be reading a pid
 * that no longer belongs to this module.
 */
function clearViewerTimers() {
  clearExpiryTimer();
  if (confirmTimer !== null) {
    clearTimeout(confirmTimer);
    confirmTimer = null;
  }
}

/** @param {NodeJS.ProcessEnv} [env] @returns {string} */
export function examViewerExecutable(env = process.env) {
  const configured = String(env.PACKET_TRACER_EXE ?? '').trim();
  return configured === '' ? DEFAULT_VIEWER_EXE : configured;
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * The image name of a pid, or `null` when it is gone.
 *
 * Necessary because the pid may have been recycled between the record and the close.
 *
 * @param {number} pid
 * @returns {Promise<string|null>}
 */
async function processImageName(pid) {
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
 * Reads the state of a pid's top-level windows through UI Automation.
 *
 * ## Why not `MainWindowHandle`
 *
 * This used to be `$p.MainWindowHandle -ne 0`, and it is the reason a one-minute preview
 * was visibly shorter. `MainWindowHandle` is non-zero as soon as a top-level window
 * exists; it says nothing about whether that window is usable. `pt-automation.ps1:141`
 * already recorded the phenomenon, while explaining its own retry loop:
 *
 *   > "A single read races the Qt event loop: **the window exists but its automation
 *   > peer is not published yet.**"
 *
 * So the repository already had a settled answer to "when is Packet Tracer up", and it is
 * not the handle: it is the presence of the activity window as an automation element.
 * `Get-PtWindow` (`pt-automation.ps1:145`) looks for an element whose `ProcessId` matches
 * and whose `ClassName` is **`CAppWindow`** — that is the window the automation drives,
 * and its appearance is the point at which the exam is really on screen.
 *
 * Reusing that predicate is the whole fix: the viewer now waits for the same thing the
 * automation waits for, instead of a weaker proxy for it.
 *
 * ## Why one call returns three things
 *
 * A PowerShell process costs ~2.2 s to start on this machine (measured), and the
 * UI-Automation variant ~2.5 s, so a second call for diagnostics would roughly double the
 * cost of every poll. The same enumeration therefore answers whether the window is ready,
 * what it is called, and which top-level windows the pid owns — the last of which is what
 * makes the old predicate's earliness visible in a log rather than a matter of belief.
 *
 * Shape of the output: `ready|title|Class+Class+...` — `no||` when nothing matches.
 *
 * @param {number} pid
 * @returns {Promise<string>} the raw probe line, or `''` when it could not be read
 */
function readViewerWindows(pid) {
  const script = [
    'Add-Type -AssemblyName UIAutomationClient',
    'Add-Type -AssemblyName UIAutomationTypes',
    '$root = [System.Windows.Automation.AutomationElement]::RootElement',
    '$wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)',
    '$ready = "no"',
    '$title = ""',
    '$inv = New-Object System.Collections.ArrayList',
    `foreach ($w in $wins) { if ($w.Current.ProcessId -eq ${pid}) { $cn = $w.Current.ClassName; [void]$inv.Add($cn); if ($cn -eq "CAppWindow" -and $ready -eq "no") { $ready = "yes"; $title = $w.Current.Name } } }`,
    // The process start instant, read in the same call so it costs nothing extra. It is
    // the field that makes a pid trustworthy after a restart: a pid can be reused, a pid
    // with the same start time cannot.
    `$proc = Get-Process -Id ${pid} -ErrorAction SilentlyContinue`,
    '$started = ""',
    "if ($proc) { try { $started = $proc.StartTime.ToUniversalTime().ToString('o') } catch { $started = '' } }",
    'Write-Output ($ready + "|" + $title + "|" + ($inv -join "+") + "|" + $started)',
  ].join('; ');

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8' },
      (error, stdout) => resolve(error ? '' : String(stdout ?? '').trim()),
    );
  });
}

/**
 * Removes storage coordinates from a window title before it is logged.
 *
 * Packet Tracer's title embeds the **full absolute path** of the file it opened:
 *
 *   `Cisco Packet Tracer - C:\…\storage\packet-tracer\3e\f8\3ef8….pka - Guest - 2026-…`
 *
 * That is a storage key and a filesystem path, and this module already refuses to put
 * those in a log — the launch line logs `path.basename(filePath)` for exactly this reason.
 * The title is logged because it is the evidence that the predicate matched the *finished*
 * window, so it is kept but stripped: the shape stays, the coordinate goes.
 *
 * Pure and exported so the redaction has a test — a redaction rule that is trusted but
 * never asserted is how the leak happened in the first place.
 *
 * @param {string} title
 * @returns {string}
 */
export function redactWindowTitle(title) {
  if (typeof title !== 'string' || title === '') return '';

  return (
    title
      // An absolute Windows path, up to the ` - ` separator Packet Tracer puts after it.
      .replace(/[A-Za-z]:[\\/][^\n]*?(?= - |$)/g, '<path>')
      // Any remaining artifact name, including a bare one with no path.
      .replace(/\S*\.pka/gi, '<artifact>')
  );
}

/**
 * Turns a probe line into facts, tolerating anything unexpected.
 *
 * Pure and exported so the parsing has a test: a probe that answers with noise, a partial
 * line or nothing at all must read as "not ready" rather than as ready — arming the
 * countdown against a window that was never seen is the failure this whole module is
 * built to avoid.
 *
 * @param {string} line
 * @returns {{ready:boolean, title:string, classes:string[]}}
 */
export function parseWindowProbe(line) {
  if (typeof line !== 'string' || line.trim() === '') {
    return { ready: false, title: '', classes: [], processStartedAt: null };
  }

  const [ready, title, inventory = '', startedAt = ''] = line.trim().split('|');

  // Parsed defensively: an unreadable instant becomes null, which recovery treats as
  // "identity not established" rather than as a reason to signal a pid.
  const started = startedAt ? new Date(startedAt) : null;

  return {
    ready: ready === 'yes',
    title: typeof title === 'string' ? title : '',
    classes: inventory
      .split('+')
      .map((name) => name.trim())
      .filter(Boolean),
    processStartedAt:
      started && !Number.isNaN(started.getTime()) ? started : null,
  };
}

/** A sleep whose timer cannot hold the process open. */
function unrefSleep(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

/** The image name every close is gated on. */
const VIEWER_IMAGE_NAME = 'PacketTracer';

/**
 * The launcher this module spawns instead of Packet Tracer.
 *
 * It starts Packet Tracer and exits, so Packet Tracer ends up with no live parent and a tree
 * kill rooted at the backend cannot reach it. See the file's own header for why `detached`
 * alone is not enough on Windows.
 */
const VIEWER_LAUNCHER = fileURLToPath(
  new URL('../../../../scripts/exam-viewer-launcher.mjs', import.meta.url),
);

/**
 * A store that records nothing — the default.
 *
 * `exam-viewer.js` deliberately imports no database client: it must stay callable in a
 * unit test and must never acquire a way to fail a run. Durability is therefore injected,
 * exactly like `spawnImpl`, `imageNameImpl` and `windowProbeImpl`, and the worker passes
 * the real `viewerStore`. A caller that passes nothing gets the pre-durability behaviour:
 * an in-memory countdown and no survival across a restart.
 */
const NULL_STORE = Object.freeze({
  start: async () => null,
  close: async () => false,
});

/**
 * Records the moment a viewer's countdown started, or refreshes an existing row.
 *
 * Never throws, and never blocks the countdown: `viewerStore` already swallows its own
 * write errors and answers `null`, and a missing row only costs survival across a
 * restart — the in-memory timer is armed either way.
 *
 * @param {{
 *   store:object, runId:string, versionId:string|null, artifactSha256:string|null,
 *   pid:number, facts:object, visibleAt:Date, durationMs:number,
 * }} options
 * @returns {Promise<boolean>} whether a row was written
 */
async function persistViewerStart({
  store,
  runId,
  versionId,
  artifactSha256,
  pid,
  facts,
  visibleAt,
  durationMs,
}) {
  // Without a version or an artifact digest the row would describe a window nobody can
  // prove belongs to which exam, so it is not written at all.
  if (!versionId || !artifactSha256) return false;

  const row = await store.start({
    testRunId: runId,
    versionId,
    viewerPid: pid,
    processImageName: VIEWER_IMAGE_NAME,
    processStartedAt: facts.processStartedAt ?? null,
    artifactSha256,
    visibleAt,
    durationMs,
  });

  return row !== null && row !== undefined;
}

/**
 * Arms the countdown once the activity window is really up.
 *
 * ## Why this is not armed at spawn, and not at the first window either
 *
 * Two corrections, each measured:
 *
 * 1. Armed at `spawn`, a 60 s preview was visibly ~44 s: Packet Tracer needs 15–19 s
 *    before any window exists at all.
 * 2. Armed at `MainWindowHandle != 0`, it was visibly ~54 s: the handle exists before the
 *    window is usable — the race `pt-automation.ps1:141` describes — so the clock started
 *    roughly six seconds early.
 *
 * The event that means "the exam is on screen" is therefore the one the automation
 * already uses: the `CAppWindow` automation element.
 *
 * ## Diagnostics this emits
 *
 * The poll is too expensive to run twice, so the single call also reports what it saw.
 * That is what turns "the window was probably a splash" into something a log can settle:
 *
 *   - `Exam viewer window is up` carries the window title and **every** top-level class
 *     the pid owns, so a loading window alongside the activity window is visible in the
 *     record rather than inferred.
 *   - `Exam viewer window changed after Nms` re-reads those facts a few seconds later and
 *     logs only if they moved, which is the direct test of "was detection early".
 *   - `scheduleExpiry` logs the moment the timer is armed, so the interval it actually
 *     counts is on record instead of being reconstructed from the close.
 *
 * ## Why it is a background task
 *
 * `openExamViewer` must resolve on `spawn` so the caller is not blocked for the launch.
 * This runs after that, and checks the viewer is still the tracked one at every step, so a
 * close or a replacement during the wait neither arms a timer nor leaks one. If the
 * window never appears within the budget the countdown is armed anyway: a viewer that
 * is stuck launching should still be closed eventually, not kept forever.
 *
 * @param {{
 *   pid:number, runId:string, durationMs:number,
 *   imageNameImpl:Function, windowProbeImpl:Function, isAliveImpl:Function,
 *   versionId?:string|null, artifactSha256?:string|null, store?:object,
 * }} options
 * @returns {Promise<number|null>} how long the window took, or null when it never showed
 */
async function armExpiryWhenVisible({
  pid,
  runId,
  durationMs,
  imageNameImpl,
  windowProbeImpl,
  isAliveImpl,
  versionId = null,
  artifactSha256 = null,
  store = NULL_STORE,
}) {
  const stillCurrent = () =>
    currentViewerPid === pid && currentViewerRunId === runId;

  const startedAt = Date.now();
  const deadline = startedAt + VIEWER_WINDOW_BUDGET_MS;
  let visibleAfterMs = null;
  let facts = { ready: false, title: '', classes: [], processStartedAt: null };

  while (stillCurrent() && Date.now() < deadline) {
    facts = parseWindowProbe(await windowProbeImpl(pid));

    if (facts.ready) {
      visibleAfterMs = Date.now() - startedAt;
      break;
    }
    // Gone before it ever showed: nothing to time, and nothing to close.
    if (!isAliveImpl(pid)) return null;
    await unrefSleep(VIEWER_WINDOW_POLL_MS);
  }

  // The viewer was closed or replaced while waiting: disarm and do nothing.
  if (!stillCurrent()) return null;

  if (visibleAfterMs === null) {
    logger.warn('[PacketTracer] The exam viewer showed no window in time', {
      pid,
      budgetMs: VIEWER_WINDOW_BUDGET_MS,
      // Recorded on the failure path too: it says what *was* there, which is the
      // difference between "Packet Tracer never started" and "it started and this
      // process could not see its window".
      topLevelClasses: facts.classes,
    });

    // A safety net, not a decision. This is what used to hand the teacher roughly 49
    // seconds: the budget ran out while only Packet Tracer's loading window
    // (`Qt687QWindowIcon`) existed, the countdown was armed here, and the activity window
    // arrived afterwards. So the net is armed — a genuinely stuck viewer must still be
    // closed — and the watch then continues below.
    scheduleExpiry({ runId, durationMs, imageNameImpl, pid, store });

    const late = await watchForLateWindow({
      pid,
      runId,
      startedAt,
      isAliveImpl,
      windowProbeImpl,
      stillCurrent,
    });

    if (late === null) return null;

    // The activity window finally appeared: the countdown is re-armed from **this** moment
    // for the full duration, which replaces the safety timer rather than adding to it.
    visibleAfterMs = late.visibleAfterMs;
    facts = late.facts;
  } else {
    logger.info('[PacketTracer] Exam viewer window is up', {
      pid,
      visibleAfterMs,
      // Redacted: Packet Tracer's title embeds the artifact's absolute path.
      title: redactWindowTitle(facts.title),
      topLevelClasses: facts.classes,
    });
  }

  // The countdown's start is committed here, at the visibility moment, not at spawn. That
  // ordering is the point: the row records what the teacher actually got, and a posterior
  // recovery can compute the remaining time without re-deriving anything.
  const visibleAt = new Date(
    startedAt + (visibleAfterMs ?? VIEWER_WINDOW_BUDGET_MS),
  );
  const recorded = await persistViewerStart({
    store,
    runId,
    versionId,
    artifactSha256,
    pid,
    facts,
    visibleAt,
    durationMs,
  });

  if (!recorded) {
    // Not fatal, and not silent: the window is open and the in-memory timer still runs,
    // but this viewer will not survive a restart. Worth a warning, never a throw.
    logger.warn('[PacketTracer] The exam viewer expiry is not durable', {
      pid,
      runId,
    });
  }

  scheduleExpiry({ runId, durationMs, imageNameImpl, pid, store });

  // Tracked so a close can cancel it: this only observes, and the countdown is already
  // armed. If the title or the window inventory moves after detection, the earlier
  // detection was reading a window that was not yet the finished one — which is exactly
  // the claim the `MainWindowHandle` predicate was replaced over.
  scheduleWindowConfirm({ pid, runId, facts, windowProbeImpl });

  return visibleAfterMs;
}

/**
 * Keeps watching for the activity window after the budget expired, at a slower cadence.
 *
 * Returns `null` when the viewer went away, when something else replaced it, or when the
 * hard deadline passed with no activity window — in which case the safety timer armed at the
 * budget is what closes it. Returns the facts when the window finally appeared.
 *
 * @param {{
 *   pid:number, runId:string, startedAt:number,
 *   isAliveImpl:Function, windowProbeImpl:Function, stillCurrent:Function,
 * }} options
 * @returns {Promise<{visibleAfterMs:number, facts:object}|null>}
 */
async function watchForLateWindow({
  pid,
  runId,
  startedAt,
  isAliveImpl,
  windowProbeImpl,
  stillCurrent,
}) {
  const hardDeadline = startedAt + VIEWER_WINDOW_HARD_DEADLINE_MS;

  while (stillCurrent() && Date.now() < hardDeadline) {
    await unrefSleep(VIEWER_WINDOW_LATE_POLL_MS);

    // Re-checked after the sleep: a close during it nulls the identity, and a probe would
    // then be answering about a pid this module no longer owns.
    if (!stillCurrent()) return null;
    if (!isAliveImpl(pid)) return null;

    const facts = parseWindowProbe(await windowProbeImpl(pid));
    if (!facts.ready) continue;

    const visibleAfterMs = Date.now() - startedAt;

    logger.info('[PacketTracer] Exam viewer window came up late', {
      pid,
      runId,
      visibleAfterMs,
      budgetMs: VIEWER_WINDOW_BUDGET_MS,
      // The proof that the budget was spent on a loading window, not on a missing one.
      title: redactWindowTitle(facts.title),
      topLevelClasses: facts.classes,
    });

    return { visibleAfterMs, facts };
  }

  return null;
}

/**
 * Schedules the post-detection diagnostic read.
 *
 * A tracked timer rather than an awaited sleep, so `closeExamViewer` can cancel it: a
 * diagnostic that fires after the viewer is gone would read a pid this module no longer
 * owns.
 *
 * @param {{pid:number, runId:string, facts:object, windowProbeImpl:Function}} options
 */
function scheduleWindowConfirm({ pid, runId, facts, windowProbeImpl }) {
  if (confirmTimer !== null) return;

  confirmTimer = setTimeout(() => {
    confirmTimer = null;
    void confirmWindowStable({ pid, runId, facts, windowProbeImpl });
  }, VIEWER_WINDOW_CONFIRM_MS);

  confirmTimer.unref?.();
}

/**
 * Re-reads the window facts a few seconds after detection and records any change.
 *
 * Silent when nothing moved, which is the expected result: `CAppWindow` is the window the
 * automation drives, so once it is present the exam is on screen and its identity should
 * not change again. A logged change is therefore a finding, not noise.
 *
 * @param {{pid:number, runId:string, facts:object, windowProbeImpl:Function}} options
 * @returns {Promise<void>}
 */
async function confirmWindowStable({ pid, runId, facts, windowProbeImpl }) {
  if (currentViewerPid !== pid || currentViewerRunId !== runId) return;

  const later = parseWindowProbe(await windowProbeImpl(pid));

  const titleMoved = later.title !== facts.title;
  const classesMoved = later.classes.join('+') !== facts.classes.join('+');

  if (!titleMoved && !classesMoved) return;

  logger.warn('[PacketTracer] Exam viewer window changed after detection', {
    pid,
    afterMs: VIEWER_WINDOW_CONFIRM_MS,
    titleBefore: redactWindowTitle(facts.title),
    titleAfter: redactWindowTitle(later.title),
    classesBefore: facts.classes,
    classesAfter: later.classes,
  });
}

/**
 * Arms the expiry timer for the viewer that just spawned.
 *
 * Returns whether a timer was scheduled. Only a positive safe integer schedules one;
 * `0` is the schema's own encoding of "no countdown", and a `null`, negative or
 * non-integer value cannot come from `normaliseSpec` — it is ignored rather than
 * corrected into something the teacher did not ask for.
 *
 * @param {{runId:string|null, durationMs:number|null, imageNameImpl:Function, pid?:number}} options
 * @returns {boolean}
 */
function scheduleExpiry({
  runId,
  durationMs,
  imageNameImpl,
  pid = null,
  store = NULL_STORE,
}) {
  if (typeof runId !== 'string' || runId === '') return false;
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) return false;

  // Cleared first, because this can be called twice for one viewer: a timeout armed at the
  // window budget is replaced by the real one when a late window finally appears. Without
  // this the earlier timer would be orphaned — it would still fire, and it would fire
  // early, which is the exact defect this module exists to prevent.
  clearExpiryTimer();

  const scheduledRunId = runId;
  const armedAt = Date.now();

  expiryTimer = setTimeout(() => {
    void handleExpiry(scheduledRunId, imageNameImpl, store);
  }, durationMs);

  // The timer must never be the reason the process stays alive. Shutdown closes the
  // viewer explicitly, which also clears this.
  expiryTimer.unref?.();

  // The interval this timer will actually count, on record. Without it the only way to
  // check the countdown was to subtract the close from the detection, which is how a
  // 60-second timer was twice read as a 54- and 44-second one.
  logger.info('[PacketTracer] Exam viewer expiry armed', {
    pid,
    runId: scheduledRunId,
    durationMs,
    armedAt: new Date(armedAt).toISOString(),
  });

  return true;
}

/**
 * The expiry callback: closes the viewer **this** timer was created for.
 *
 * Every guard is here rather than in the scheduler, because between arming and firing
 * anything may have happened:
 *
 *   1. **A newer viewer replaced this one.** `currentViewerRunId` no longer matches, so
 *      this timer is stale and must do nothing. This is the guard that stops a late
 *      timer from closing the window a teacher just opened.
 *   2. **The viewer was closed already.** Nothing is tracked, so there is nothing to do.
 *      A manual Alt+F4 lands here on the next tick without throwing.
 *   3. **The pid now belongs to something else.** `closeExamViewer` re-checks the image
 *      name by pid before signalling, so a recycled pid is never killed.
 *
 * @param {string} scheduledRunId
 * @param {Function} imageNameImpl
 * @returns {Promise<void>}
 */
async function handleExpiry(scheduledRunId, imageNameImpl, store = NULL_STORE) {
  // Consumed. The close below may arm nothing, but the field must not be left pointing
  // at a timer that has already fired.
  expiryTimer = null;

  if (currentViewerRunId !== scheduledRunId) return;
  if (currentViewerPid === null) return;

  const result = await closeExamViewer({
    imageNameImpl,
    store,
    closedReason: 'expired',
  });

  logger.info('[PacketTracer] Exam viewer closed on expiry', {
    runId: scheduledRunId,
    reason: result.reason,
  });
}

/**
 * Opens the finished exam in its own Packet Tracer window.
 *
 * Never throws and never rejects: the caller has already recorded a verdict and a
 * window that will not open must not be reported as a failed run (condition 3).
 *
 * ## The preview duration
 *
 * `durationMs` is the run's `spec.timer.countDownMs` — the Packet Tracer timer the
 * teacher configured, resolved by `resolveViewerTarget`. When it is positive, the
 * window closes itself after that long. It is **not** the assessment's
 * `durationMinutes`, which is the student exam duration and a different number.
 *
 * The timer is armed on the `spawn` event, not on the return value of `spawn()`: a
 * `ChildProcess` object exists even for a path that does not, so arming there would
 * start a countdown for a window that never opened.
 *
 * @param {{
 *   filePath?: string|null,
 *   runId?: string|null,
 *   durationMs?: number|null,
 *   spawnImpl?: typeof spawn,
 *   exe?: string,
 *   imageNameImpl?: Function,
 *   windowProbeImpl?: Function,
 * }} [options]
 * @returns {Promise<{opened:boolean, pid?:number, previewDurationMs?:number|null, reason?:string, code?:string}>}
 */
export async function openExamViewer({
  filePath = null,
  runId = null,
  durationMs = null,
  versionId = null,
  artifactSha256 = null,
  spawnImpl = spawn,
  exe = examViewerExecutable(),
  imageNameImpl = processImageName,
  windowProbeImpl = readViewerWindows,
  isAliveImpl = isProcessAlive,
  store = NULL_STORE,
} = {}) {
  if (!filePath) return { opened: false, reason: 'no-artifact' };

  // Only ever `.pka`: opening something else would be a bug in the caller, and this is
  // the module that decides what a viewer is allowed to open.
  if (path.extname(filePath).toLowerCase() !== '.pka') {
    return { opened: false, reason: 'not-a-pka' };
  }

  // Condition 4, defensively: one viewer at a time, so windows cannot stack even if a
  // caller forgets to close the previous one. This also disarms the previous expiry, so
  // a replacement can never inherit an armed timer — and marks the replaced row closed, so
  // a restarted backend cannot try to close a window that is already gone.
  await closeExamViewer({ imageNameImpl, store, closedReason: 'replaced' });

  return new Promise((resolve) => {
    // The launcher is what gets spawned, not Packet Tracer itself. It starts Packet Tracer
    // and exits, which is what removes the parent link a **tree kill** follows: `detached`
    // alone leaves `ParentProcessId` pointing at this process, so `taskkill /T` — nodemon's
    // restart, an IDE's stop button — reached the window anyway. Measured: a viewer died
    // within six seconds of a nodemon restart, and recovery correctly answered `gone`.
    let launcher;
    try {
      launcher = spawnImpl(process.execPath, [VIEWER_LAUNCHER, exe, filePath], {
        detached: true,
        // stdout is piped because it carries the one thing needed back: Packet Tracer's
        // pid. Nothing else about the launcher matters.
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch (error) {
      logger.warn('[PacketTracer] Could not open the exam viewer', {
        code: VIEWER_LAUNCH_FAILED,
        message: error?.message,
      });
      resolve({
        opened: false,
        reason: 'launch-failed',
        code: VIEWER_LAUNCH_FAILED,
      });
      return;
    }

    let settled = false;
    let buffered = '';

    const fail = (message) => {
      if (settled) return;
      settled = true;
      logger.warn('[PacketTracer] The exam viewer could not be started', {
        code: VIEWER_LAUNCH_FAILED,
        message,
      });
      resolve({
        opened: false,
        reason: 'launch-failed',
        code: VIEWER_LAUNCH_FAILED,
      });
    };

    const onPid = (parsed) => {
      if (settled) return;
      settled = true;

      // The launcher has done its job and exits on its own; the handle is released so it
      // cannot hold the event loop.
      launcher.unref?.();

      currentViewerPid = parsed;
      currentViewerRunId = runId;

      const pid = currentViewerPid;
      const armable =
        typeof runId === 'string' &&
        runId !== '' &&
        Number.isSafeInteger(durationMs) &&
        durationMs > 0;

      logger.info('[PacketTracer] Exam viewer opened', {
        pid,
        // The filename only: the full path is a storage coordinate and must not be
        // written into a log that reaches a teacher-facing tool.
        file: path.basename(filePath),
        previewDurationMs: armable ? durationMs : null,
      });

      if (armable && pid !== null) {
        // Deliberately not awaited: the caller must not wait out the launch. The
        // countdown starts when the activity window is on screen, which is what the
        // teacher experiences as "one minute".
        void armExpiryWhenVisible({
          pid,
          runId,
          durationMs,
          imageNameImpl,
          windowProbeImpl,
          isAliveImpl,
          versionId,
          artifactSha256,
          store,
        }).catch((error) => {
          // A probe that throws must not become an unhandled rejection in the worker.
          logger.warn('[PacketTracer] The exam viewer readiness wait failed', {
            pid,
            message: error?.message,
          });
        });
      }

      resolve({
        opened: true,
        pid: pid ?? undefined,
        previewDurationMs: armable ? durationMs : null,
      });
    };

    launcher.once('error', (error) => fail(error?.message ?? 'launcher error'));

    launcher.stdout?.setEncoding?.('utf8');
    launcher.stdout?.on('data', (chunk) => {
      if (settled) return;
      buffered += chunk;

      const parsed = Number(buffered.trim());
      if (Number.isSafeInteger(parsed) && parsed > 0) onPid(parsed);
    });

    // A launcher that exits without printing a pid leaves nothing to track, and saying so
    // is better than waiting for a window that will never appear.
    launcher.once('close', () => {
      if (settled) return;
      fail('the launcher exited without reporting a pid');
    });
  });
}

/**
 * Closes the viewer this process opened, if it still exists.
 *
 * Never throws. Called at the start of a run, at shutdown, and by an expiry timer
 * (condition 4).
 *
 * ## Order matters in this function
 *
 * The expiry is disarmed **first**, and the run identity is invalidated **before** the
 * asynchronous close begins. A timer that fired while the close was in flight would
 * otherwise find a still-current identity and try to close the same pid twice — or,
 * worse, a pid the operating system had already recycled.
 *
 * ## Idempotence
 *
 * Calling it twice is a no-op the second time: there is no pid to act on. A viewer the
 * teacher closed with Alt+F4 answers `already-gone`, which is also a no-op — an expiry
 * firing against a window that is already gone must not throw.
 *
 * @param {{budgetMs?:number, imageNameImpl?:Function, store?:object, closedReason?:string}} [options]
 * @returns {Promise<{closed:boolean, reason:string, pid?:number}>}
 */
export async function closeExamViewer({
  budgetMs = VIEWER_CLOSE_BUDGET_MS,
  imageNameImpl = processImageName,
  store = NULL_STORE,
  closedReason = 'shutdown',
} = {}) {
  // Both timers first, then the identity: a timer firing while the close is in flight
  // would otherwise find a still-current identity and act on the same pid twice.
  clearViewerTimers();

  const pid = currentViewerPid;
  const runId = currentViewerRunId;
  currentViewerPid = null;
  currentViewerRunId = null;

  /**
   * Resolves the durable row on **every** path, including "nothing in memory".
   *
   * After a restart this process never opened the window it is closing, so there is no
   * pid to act on — but there is still a row, and leaving it `ACTIVE` would make every
   * later recovery pass re-arm a countdown for a window that no longer exists. The row is
   * the durable record, so it is what gets resolved.
   */
  const settle = async (reason) => {
    if (!runId) return;
    try {
      await store.close(runId, { reason });
    } catch (error) {
      logger.warn('[PacketTracer] Could not mark the exam viewer record', {
        runId,
        reason,
        message: error?.message,
      });
    }
  };

  if (!pid) {
    await settle(closedReason);
    return { closed: false, reason: 'not-open' };
  }

  if (!isProcessAlive(pid)) {
    await settle(closedReason === 'shutdown' ? 'gone' : closedReason);
    return { closed: false, reason: 'already-gone', pid };
  }

  const image = await imageNameImpl(pid);
  if (image !== VIEWER_IMAGE_NAME) {
    // Recycled pid, or Packet Tracer was replaced. Do not kill it — and say so durably,
    // because this is the one outcome a person has to look at rather than a retry.
    logger.warn(
      '[PacketTracer] Not closing a viewer whose pid is not Packet Tracer',
      {
        pid,
        image: image ?? null,
      },
    );
    if (runId) {
      try {
        await store.close(runId, {
          status: 'RECONCILE',
          reason: 'not-packet-tracer',
        });
      } catch (error) {
        logger.warn('[PacketTracer] Could not mark the viewer for reconcile', {
          runId,
          message: error?.message,
        });
      }
    }
    return { closed: false, reason: 'not-packet-tracer', pid };
  }

  try {
    process.kill(pid);
  } catch {
    // Falls through to the poll, which answers the only question that matters.
  }

  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      await settle(closedReason);
      return { closed: true, reason: 'terminated', pid };
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  logger.warn(
    '[PacketTracer] The exam viewer was still running after its budget',
    {
      pid,
      budgetMs,
    },
  );
  return { closed: false, reason: 'still-running', pid };
}

/**
 * Adopts a viewer that a **previous** process opened, and resumes its countdown.
 *
 * ## Why this exists
 *
 * The expiry row is durable; the countdown is not. After a restart the window is still on
 * screen and the row still says when it must close, so recovery reads the row and hands
 * it to this function, which re-establishes the module state and arms a timer for the
 * **remaining** time — `expiresAt - now`, never the configured duration again. A viewer
 * with 20 s left gets 20 s, not a fresh minute.
 *
 * ## Refusals
 *
 * It refuses rather than guesses. It will not adopt when this process is already tracking
 * a viewer — a newer window must never be replaced by a recovered one — and it will not
 * adopt a row whose deadline has already passed, because the caller's job there is to
 * close, not to arm. Both are answered with a reason so a recovery pass can log what it
 * did instead of "nothing happened".
 *
 * @param {{
 *   pid:number, runId:string, expiresAt:Date, store?:object,
 * }} options
 * @returns {Promise<{adopted:boolean, reason:string, remainingMs?:number}>}
 */
export async function adoptRecoveredViewer({
  pid,
  runId,
  expiresAt,
  store = NULL_STORE,
}) {
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    return { adopted: false, reason: 'invalid-pid' };
  }
  if (typeof runId !== 'string' || runId === '') {
    return { adopted: false, reason: 'invalid-run-id' };
  }
  if (currentViewerPid !== null) {
    // Something is already tracked. Adopting would overwrite it, and the tracked one is
    // the newer window by construction.
    return { adopted: false, reason: 'already-tracking' };
  }

  const deadline = expiresAt instanceof Date ? expiresAt.getTime() : Number.NaN;
  if (!Number.isFinite(deadline)) {
    return { adopted: false, reason: 'invalid-expiry' };
  }

  const remainingMs = deadline - Date.now();
  if (remainingMs <= 0) {
    return { adopted: false, reason: 'already-due', remainingMs };
  }

  currentViewerPid = pid;
  currentViewerRunId = runId;

  // Armed for the remainder, not for a fresh duration: the teacher is owed the rest of the
  // preview they were already given.
  expiryTimer = setTimeout(() => {
    void handleExpiry(runId, processImageName, store);
  }, remainingMs);
  expiryTimer.unref?.();

  logger.info('[PacketTracer] Resumed an exam viewer after a restart', {
    pid,
    runId,
    remainingMs,
  });

  return { adopted: true, reason: 'resumed', remainingMs };
}

/**
 * Points this module's single close path at a viewer it did not open.
 *
 * Recovery needs to terminate a window that a **previous** process opened, and it must do
 * so through the one path that gates every kill on the image name — not through a second,
 * looser implementation. This hands it the pid and nothing else: no timer is armed, because
 * the row's deadline has already passed by the time this is called.
 *
 * Refuses when something is already tracked: the tracked viewer is the newer window by
 * construction, and a recovered row must never displace it.
 *
 * @param {{pid:number, runId:string}} options
 * @returns {boolean} whether the module will act on that pid
 */
export function trackViewerForClosure({ pid, runId }) {
  if (currentViewerPid !== null) return false;
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  if (typeof runId !== 'string' || runId === '') return false;

  currentViewerPid = pid;
  currentViewerRunId = runId;
  return true;
}

/**
 * Test-only: forget the tracked state without touching any process.
 *
 * Clears the timers as well as the identity, so one test cannot leak an armed expiry
 * into the next — module state is shared by the whole file.
 */
export function resetExamViewerForTests() {
  clearViewerTimers();
  currentViewerPid = null;
  currentViewerRunId = null;
}
