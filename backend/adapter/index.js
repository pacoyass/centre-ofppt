import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
// Sync variants of the three calls that cannot await: the pid record is written from
// the child's `spawn` event, and read from a shutdown path that must not race the
// process it is about to kill. The rest of this file uses `node:fs/promises`.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import {
  buildRuntimeScript,
  decodeResultFilename,
  RESULT_FLAGS,
} from '../src/modules/packet-tracer/domain/runtime-script.js';
import { REPORT_SCHEMA_VERSION } from '../src/modules/packet-tracer/domain/validation-report.js';

/**
 * The Packet Tracer automation adapter.
 *
 * Runs on a Windows machine that has Packet Tracer installed, beside it. Claims
 * one test run, builds the artifact, and reports the result.
 *
 * ## Why this is a separate process
 *
 * Packet Tracer is a desktop application with a GUI that must be driven by UI
 * Automation. It cannot run inside the API process, and the API must not depend
 * on a Windows desktop to serve requests. The queue is the seam: the backend
 * creates a run row and a job, this process consumes it.
 *
 * ## What it does and does not decide
 *
 * It **builds and measures**. It does **not** decide the verdict — the backend
 * recomputes the artifact's digest over the bytes it stored and compares the
 * percentage against the template baseline itself. An adapter that lied could
 * therefore not publish an exam whose artifact fails validation; what it could do
 * is waste a run.
 *
 * ## Why the measurements come from a filename
 *
 * The script engine cannot write files (`SystemFileManager` has read, copy, move,
 * encrypt, decrypt and no write), and `dprint` only exists in a dialog that Packet
 * Tracer has taken down with it. The one channel proven to survive a crash is the
 * artifact's own name — §25.5 read `OUT3_b8-45_a9-46.pka` back after a full
 * restart. Everything the adapter reports is therefore parsed from that name, with
 * the Debug Dialog text carried along as diagnostics rather than as evidence.
 *
 * ## Usage
 *
 *   PACKET_TRACER_API_URL=https://topos.example \
 *   PACKET_TRACER_ADAPTER_TOKEN=… \
 *   node adapter/index.js --run-id <uuid>
 *
 * Exits `0` when a report was delivered, `1` otherwise. A failure is still
 * reported to the backend when possible, so a teacher sees a reason rather than a
 * run stuck in `RUNNING`.
 */

const execFileAsync = promisify(execFile);

/**
 * How long the script module is given to produce an artifact, after Start.
 *
 * This is the `-TimeoutSeconds` value `pt-automation.ps1` uses for its
 * wait-for-`TOPOS-*.pka` loop (`pt-automation.ps1:354`). It bounds **only** that
 * loop: the UI navigation before it (opening the module editor, four attempts at
 * a twelve-step routine) has no internal deadline of its own.
 */
export const ARTIFACT_TIMEOUT_SECONDS = 240;

/** How long Packet Tracer is given to show a window after being launched. */
export const PT_LAUNCH_BUDGET_MS = 120_000;

/**
 * The hard cap on one `pt-automation.ps1` invocation.
 *
 * Room for the artifact wait plus the driver's retries; it is the only bound on
 * the UI navigation, which is why it is larger than the wait itself.
 */
export const DRIVER_TIMEOUT_MS = (ARTIFACT_TIMEOUT_SECONDS + 120) * 1000;

/**
 * The adapter's worst **bounded** case, in milliseconds.
 *
 * Launch budget + driver cap. Everything else in `buildArtifact` — the payload and
 * template fetches, the UI navigation before the artifact wait, the report upload
 * — has no deadline, so this is a floor for the slowest path, not a guarantee.
 * `adapter-dispatch.js` sizes its own backstop above this value, and a test
 * asserts the relationship so the two cannot drift apart.
 */
export const ADAPTER_WORST_CASE_MS = PT_LAUNCH_BUDGET_MS + DRIVER_TIMEOUT_MS;

/** The one-time registration name, matching `pt-automation.ps1`. */
const MODULE_NAME = process.env.PACKET_TRACER_MODULE_NAME || 'TOPOS PA2B';

/** Bumped when the adapter's behaviour changes in a way that affects artifacts. */
const GENERATOR_VERSION = 'topos-pt-adapter/1.0.0';

const log = (message) => process.stderr.write(`[adapter] ${message}\n`);

/**
 * The Packet Tracer this adapter started, when it started one.
 *
 * `null` until a launch of our own succeeds, and reset by
 * `closeLaunchedPacketTracer`. The distinction is the whole point: a run must close
 * the window it opened and must not close a window the teacher already had open.
 */
let launchedPacketTracer = null;

/**
 * The only shape a run id may have.
 *
 * A run id reaches this process from two places: `--run-id` on the command line
 * (the backend's own worker, `local` mode) and the `runId` field of the claim
 * response (`watch` mode). Both are database UUIDs today, and neither is a place
 * to be trusting: the id is interpolated into an HTTP path (`/runs/${runId}/…`)
 * and into a temporary directory name (`topos-pt-${runId.slice(0,8)}-`), so a
 * value containing `../`, `/`, `?` or a NUL would be a path-traversal or
 * request-splitting primitive the moment the source of ids changes — a
 * compromised backend, a future replay tool, or a hand-run CLI.
 *
 * Validating the shape where it enters is cheaper than reasoning about every
 * later use, and it fails loudly instead of building in the wrong directory.
 */
const RUN_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Returns `runId` lower-cased, or throws before any side effect.
 *
 * @param {unknown} runId
 * @returns {string}
 */
function assertRunId(runId) {
  if (typeof runId !== 'string' || !RUN_ID_PATTERN.test(runId)) {
    throw new Error('run id is not a UUID; refusing to build');
  }
  return runId.toLowerCase();
}

/**
 * Parses `--run-id` from argv.
 *
 * @param {string[]} argv
 * @returns {string}
 */
function parseRunId(argv) {
  const index = argv.indexOf('--run-id');
  const value = index === -1 ? null : argv[index + 1];
  if (!value) {
    throw new Error('usage: node adapter/index.js --run-id <uuid>');
  }
  return assertRunId(value);
}

/**
 * Reads the adapter's connection settings, refusing to guess.
 *
 * @returns {{apiUrl:string, token:string}}
 */
function readConfig() {
  const apiUrl = process.env.PACKET_TRACER_API_URL;
  const token = process.env.PACKET_TRACER_ADAPTER_TOKEN;
  if (!apiUrl) throw new Error('PACKET_TRACER_API_URL is required');
  if (!token) throw new Error('PACKET_TRACER_ADAPTER_TOKEN is required');
  return { apiUrl: apiUrl.replace(/\/+$/, ''), token };
}

/**
 * Calls the backend with the adapter's credentials.
 *
 * @param {{apiUrl:string, token:string}} config
 * @param {string} pathname
 * @param {object} [options]
 * @returns {Promise<Response>}
 */
async function callApi(config, pathname, options = {}) {
  const response = await fetch(`${config.apiUrl}${pathname}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${config.token}`,
      ...(options.headers ?? {}),
    },
  });
  return response;
}

/**
 * Creates an empty report with every field the backend's verdict reads.
 *
 * Defaults are the *pessimistic* answer, not a neutral one: a report built from a
 * crashed run must fail, never accidentally pass because a field defaulted to
 * `true`.
 *
 * @returns {object}
 */
function emptyReport() {
  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    adapterError: null,
    packetTracerLaunched: false,
    artifact: { produced: false, sha256: null, sizeBytes: 0 },
    activity: {
      isActivityFile: false,
      assessmentItemCount: null,
      answerNetworkPresent: false,
      initialNetworkPresent: false,
      reopenSucceeded: false,
    },
    assessment: { percentageComplete: null },
    specApplied: {
      devicesAdded: 0,
      linksAdded: 0,
      instructionsApplied: false,
      timerApplied: false,
    },
    diagnostics: { connectivityTestCount: 0, debug: '' },
  };
}

/**
 * Turns the decoded filename into the report the backend expects.
 *
 * The bit flags are unpacked here rather than in the backend so the wire format
 * stays a plain set of booleans — the backend should not have to know how the
 * script encoded its own facts.
 *
 * @param {object} decoded result of `decodeResultFilename`
 * @param {{sha256:string, sizeBytes:number, debug:string}} artifact
 * @param {object} payload the run payload from the backend
 * @returns {object}
 */
function reportFromMeasurements(decoded, artifact, payload) {
  const report = emptyReport();
  const flags = decoded.flags ?? 0;
  const has = (name) => (flags & RESULT_FLAGS[name]) !== 0;

  report.packetTracerLaunched = true;
  report.artifact = {
    produced: true,
    sha256: artifact.sha256,
    sizeBytes: artifact.sizeBytes,
  };
  report.activity = {
    isActivityFile: decoded.isActivityFile === true,
    assessmentItemCount: decoded.assessmentItemCount,
    answerNetworkPresent: has('answerNetworkPresent'),
    initialNetworkPresent: has('initialNetworkPresent'),
    reopenSucceeded: has('reopenSucceeded'),
  };
  report.assessment = { percentageComplete: decoded.percentageComplete };
  report.specApplied = {
    devicesAdded: decoded.devicesAdded ?? 0,
    linksAdded: decoded.linksAdded ?? 0,
    instructionsApplied: has('instructionsApplied'),
    timerApplied: has('timerApplied'),
  };
  report.diagnostics = {
    // Reported so the backend can warn honestly that this template has no
    // connectivity checks — it is 0 on every shipped activity, which is why the
    // percentage and not this is the gate.
    connectivityTestCount: 0,
    debug: (artifact.debug ?? '').slice(0, 4000),
    templateKey: payload.template?.key ?? null,
    expectedItemCount: payload.template?.assessmentItemCount ?? null,
  };
  return report;
}

/** Longest `lastStep` accepted from the driver. */
const MAX_LAST_STEP_CHARS = 64;
/** Most `uiaNotes` accepted from the driver. */
const MAX_UIA_NOTES = 8;
/** Longest single note accepted from the driver. */
const MAX_UIA_NOTE_CHARS = 240;

/**
 * Copies the driver's UI Automation diagnostics into the report, bounded.
 *
 * ## Why these are separate from `debug`
 *
 * `debug` is the Packet Tracer Debug window's text, capped at 4,000 characters and
 * read from the start — so it holds the *earliest* output and a long run can push a
 * late line out of the window entirely. `lastStep` and `uiaNotes` are short,
 * structured, and emitted deliberately: which navigation step was in progress, and
 * which COM failures the search survived.
 *
 * They exist because a bare `ADAPTER_EXCEPTION` could not distinguish "the module
 * is not registered" from "the search for it threw". `uiaNotes` carries that
 * distinction; the verdict code is unchanged by it.
 *
 * ## Bounds
 *
 * Every field is normalised, so a driver that is older (fields absent), newer
 * (fields malformed), or hostile cannot put unbounded data in the report. Both keys
 * are always written, so the report shape does not depend on the driver version.
 * The content is navigation step names and exception type/message only — no
 * credentials, environment, or filesystem paths. The driver's own redaction runs
 * first, on its side.
 *
 * @param {object} report
 * @param {object} automation the driver's parsed JSON result
 * @returns {object} the same report
 */
function attachUiaDiagnostics(report, automation) {
  const lastStep =
    typeof automation?.lastStep === 'string' ? automation.lastStep.trim() : '';

  report.diagnostics.lastStep =
    lastStep === '' ? null : lastStep.slice(0, MAX_LAST_STEP_CHARS);

  report.diagnostics.uiaNotes = (
    Array.isArray(automation?.uiaNotes) ? automation.uiaNotes : []
  )
    .filter((note) => typeof note === 'string' && note.trim() !== '')
    .slice(0, MAX_UIA_NOTES)
    .map((note) => note.trim().slice(0, MAX_UIA_NOTE_CHARS));

  return report;
}

/**
 * Runs the automation for one run id and returns the report to post.
 *
 * @param {string} runId
 * @returns {Promise<{report:object, artifactBase64:string|null}>}
 */
async function buildArtifact(runId) {
  // Re-validated rather than assumed: `buildArtifact` is exported and callable on
  // its own, and this is the function that interpolates `runId` into an HTTP path
  // and into a temporary directory name.
  const safeRunId = assertRunId(runId);
  const config = readConfig();

  const payloadResponse = await callApi(
    config,
    `/api/packet-tracer/runs/${safeRunId}/payload`,
  );
  if (!payloadResponse.ok) {
    const body = await payloadResponse.text().catch(() => '');
    throw new Error(
      `payload request failed: ${payloadResponse.status} ${body.slice(0, 200)}`,
    );
  }
  const { data: payload } = await payloadResponse.json();

  // 1. Fetch the template and verify it against the digest the backend recorded.
  //    A corrupted transfer must fail here, before Packet Tracer is asked to open
  //    anything — otherwise the failure surfaces as a mysterious empty activity.
  const templateResponse = await callApi(
    config,
    `/api/packet-tracer/templates/${payload.template.id}/file`,
  );
  if (!templateResponse.ok) {
    throw new Error(`template download failed: ${templateResponse.status}`);
  }
  const templateBytes = Buffer.from(await templateResponse.arrayBuffer());
  const templateDigest = createHash('sha256')
    .update(templateBytes)
    .digest('hex');
  if (templateDigest !== payload.template.sha256) {
    throw new Error('template digest mismatch; refusing to build');
  }

  // 2. Stage an isolated workspace. Nothing here is reused between runs, so a
  //    stale artifact can never be mistaken for a fresh one.
  const workDir = await fs.mkdtemp(
    path.join(os.tmpdir(), `topos-pt-${safeRunId.slice(0, 8)}-`),
  );
  const templatePath = path.join(workDir, 'template.pka');
  const outputDir = path.join(workDir, 'out');
  const scriptPath = path.join(workDir, 'runtime.js');

  await fs.writeFile(templatePath, templateBytes);
  await fs.mkdir(outputDir, { recursive: true });

  const { script } = buildRuntimeScript({
    templatePath: templatePath.replace(/\\/g, '/'),
    outputDirectory: outputDir.replace(/\\/g, '/'),
    spec: payload.spec,
  });
  await fs.writeFile(scriptPath, script, 'utf8');

  // 3. Launch Packet Tracer when it is not already up. The module lives inside
  //    the running application, so there is nothing to drive without it.
  const launched = await ensurePacketTracerRunning();

  // 4. Drive the module.
  const psScript = path.resolve(
    path.dirname(
      new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
    ),
    'pt-automation.ps1',
  );

  let automation = {
    ok: false,
    code: 'PS_FAILED',
    message: 'Automation did not run.',
    debug: '',
  };
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        psScript,
        '-ScriptSourcePath',
        scriptPath,
        '-OutputDirectory',
        outputDir,
        '-TimeoutSeconds',
        String(ARTIFACT_TIMEOUT_SECONDS),
        '-ModuleName',
        MODULE_NAME,
      ],
      {
        timeout: DRIVER_TIMEOUT_MS,
        maxBuffer: 8 * 1024 * 1024,
      },
    );
    automation = JSON.parse(stdout.trim().split(/\r?\n/).pop());
  } catch (error) {
    // A non-zero exit still leaves whatever the script managed to print. Parsing
    // it is worth the attempt: the report is more useful than a bare failure.
    const raw = String(error.stdout ?? '').trim();
    if (raw) {
      try {
        automation = JSON.parse(raw.split(/\r?\n/).pop());
      } catch {
        automation = {
          ok: false,
          code: 'PS_UNPARSEABLE',
          message: 'Automation output was unreadable.',
          debug: raw.slice(0, 2000),
        };
      }
    } else {
      automation = {
        ok: false,
        code: 'PS_EXITED',
        message: 'Automation exited without output.',
        debug: '',
      };
    }
  }

  // 5. Find what the module wrote and read its measurements out of the name.
  const produced = await findProducedArtifact(outputDir);
  if (!produced) {
    const report = emptyReport();
    report.packetTracerLaunched = launched;
    report.adapterError = automation.code ?? 'NO_ARTIFACT';
    report.diagnostics.debug = String(automation.debug ?? '').slice(0, 4000);
    attachUiaDiagnostics(report, automation);
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    return { report, artifactBase64: null };
  }

  const bytes = await fs.readFile(produced.path);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const decoded = decodeResultFilename(produced.name);

  if (!decoded) {
    const report = emptyReport();
    report.packetTracerLaunched = launched;
    report.artifact = {
      produced: true,
      sha256: digest,
      sizeBytes: bytes.length,
    };
    report.adapterError = 'UNREADABLE_RESULT_NAME';
    report.diagnostics.debug = String(automation.debug ?? '').slice(0, 4000);
    attachUiaDiagnostics(report, automation);
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    return { report, artifactBase64: bytes.toString('base64') };
  }

  const report = reportFromMeasurements(
    decoded,
    { sha256: digest, sizeBytes: bytes.length, debug: automation.debug },
    payload,
  );

  attachUiaDiagnostics(report, automation);

  await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});

  return { report, artifactBase64: bytes.toString('base64') };
}

/**
 * Starts Packet Tracer **without** waiting for it to exit.
 *
 * ## The defect this replaces
 *
 * The launch used to be
 * `await new Promise((resolve) => execFile(executable, [], { detached: true, stdio: 'ignore' }, () => resolve()))`,
 * and `execFile`'s callback fires **when the child terminates**. Packet Tracer is a
 * GUI application that stays open, so that promise never settled. Everything after
 * it was dead code: the readiness loop below was never entered, no `powershell.exe`
 * was ever spawned, no artifact was ever written, and the worker eventually killed
 * the adapter at its backstop.
 *
 * Three end-to-end attempts died there. The third one proved it — the adapter's own
 * last words on stderr were `[adapter] launching Packet Tracer`, followed by 600 s
 * of silence, while its process tree held Packet Tracer and no PowerShell at all.
 *
 * ## Why `spawn`, `detached`, `stdio: 'ignore'` and `unref()`
 *
 * - `spawn` reports the child through events instead of one exit callback, so there
 *   is nothing to wait for.
 * - `detached: true` keeps Packet Tracer **out** of this process's tree. That is what
 *   lets the generated exam stay open after the Test finishes: on this host an
 *   attached child is torn down with its parent (measured, `backend/.iso-test.mjs`),
 *   so without it the exam closes the instant the adapter exits.
 * - `stdio: 'ignore'` avoids holding pipes to a child that outlives us, and keeps it
 *   from writing into a stream nobody will read.
 * - `unref()` removes the child handle from this process's event-loop reference
 *   count, so the adapter can exit without waiting for a GUI application. Without it
 *   the same class of bug returns at shutdown: the adapter would linger until Packet
 *   Tracer closed.
 *
 * ## The cost of `detached`, stated rather than hidden
 *
 * A detached Packet Tracer is outside the job object that `pt-supervisor.ps1` arms,
 * so when the adapter is killed at its backstop — a `TerminateProcess` from the
 * worker, which no handler can catch on Windows — **the window survives**. Nothing
 * structural closes it. What closes it is the recorded pid: the next Test, or the
 * backend's shutdown. That is the same rule as a successful run, which is why it is
 * acceptable, but it does mean a killed adapter leaves a window behind until one of
 * those happens.
 *
 * ## What counts as "launched"
 *
 * The `spawn` **event**, not the return value of `spawn()`. `spawn()` hands back a
 * `ChildProcess` object even for a path that does not exist; the failure arrives
 * later as an `error` event. Resolving on `spawn` is the only signal that the
 * operating system actually created the process.
 *
 * @param {string} executable absolute path to `PacketTracer.exe`
 * @param {typeof spawn} [spawnImpl] injected by tests
 * @returns {Promise<import('node:child_process').ChildProcess>} the launched child
 * @throws {Error} rejected when the process cannot be created — for a throw from
 *   `spawn` itself, or for an `error` event such as `ENOENT`
 */
function launchPacketTracer(executable, spawnImpl = spawn) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      // `detached: true`, and it is load-bearing — not a preference.
      //
      // It was removed on 2026-12-10 on the reasoning that a detached child leaves the
      // adapter's process group, so the job `pt-supervisor.ps1` arms cannot cover
      // Packet Tracer. That is true, and it broke the thing the owner actually wants:
      // this host tears an **attached** child down with its parent (measured in
      // `backend/.iso-test.mjs`), so the exam vanished the moment the adapter exited —
      // "it still closes after the icons appear".
      //
      // The two requirements are in direct conflict: job coverage needs Packet Tracer
      // *inside* the process tree, a surviving exam needs it *outside*. The exam wins,
      // because it is the product. Cleanup is therefore explicit, not structural: the
      // pid is recorded and the **next** Test or the backend's shutdown closes it —
      // which is the same rule whether the run succeeded or was killed at its backstop.
      child = spawnImpl(executable, [], { detached: true, stdio: 'ignore' });
    } catch (error) {
      reject(
        new Error(
          `Packet Tracer could not be started (${error.code ?? error.name})`,
        ),
      );
      return;
    }

    let settled = false;

    // Attached before anything can be emitted: an `error` event on a ChildProcess
    // with no listener is an unhandled 'error', which takes the whole adapter down
    // with a stack trace instead of producing a reportable failure.
    child.once('error', (error) => {
      if (settled) {
        // Fired after a successful spawn: Packet Tracer died on its own. The
        // readiness loop reports that as "not up", so this is recorded, not thrown
        // — throwing here would land in a promise nobody is awaiting.
        log(
          `Packet Tracer reported an error after launch (${error.code ?? error.name})`,
        );
        return;
      }
      settled = true;
      reject(
        new Error(
          `Packet Tracer could not be started (${error.code ?? error.name})`,
        ),
      );
    });

    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      child.unref();
      // Recorded only once the OS confirmed the process exists, and only for a
      // launch this adapter made — a pid the teacher's own session owns must not
      // reach the record, or the next Test would close their window.
      rememberLaunchedPacketTracer(child);
      resolve(child);
    });
  });
}

/**
 * Waits for a pid to disappear.
 *
 * `process.kill(pid, 0)` is the portable probe: it sends no signal and reports
 * whether the process exists.
 *
 * @param {number} pid
 * @returns {boolean}
 */
function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** How long a close waits for the window to actually go before giving up. */
export const PT_CLOSE_BUDGET_MS = 15_000;

/**
 * Where the pid of the Packet Tracer this machine has open is recorded.
 *
 * A file, because the process that opens the window and the process that closes it
 * are **not the same one**: each Test is a fresh adapter, so the next run — and the
 * backend at shutdown — has no in-memory handle to work with. It sits beside the
 * per-run working directories in the temp directory, and it names one process.
 */
const PT_PID_FILE = path.join(os.tmpdir(), 'topos-packet-tracer.pid');

/**
 * Records the pid of the Packet Tracer we just launched.
 *
 * Synchronous on purpose: it runs from the child's `spawn` event, where there is no
 * await point, and one line is cheap. A read-only temp directory must not fail a
 * build, so a write error is logged and ignored — the only consequence is that the
 * window is not cleaned up automatically, which is the state before this existed.
 *
 * @param {number} pid
 */
function recordPacketTracerPid(pid) {
  try {
    writeFileSync(PT_PID_FILE, String(pid), 'utf8');
  } catch (error) {
    log(`could not record the Packet Tracer pid: ${error.message}`);
  }
}

/**
 * Reads the recorded pid, or `null`.
 *
 * Validated as a positive integer: the file lives in a shared temp directory, so its
 * contents are not trusted, and a garbage value must not reach `process.kill`.
 *
 * @returns {number|null}
 */
function readRecordedPacketTracerPid() {
  try {
    const raw = readFileSync(PT_PID_FILE, 'utf8').trim();
    if (!/^\d+$/.test(raw)) return null;
    const pid = Number(raw);
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function clearRecordedPacketTracerPid() {
  try {
    rmSync(PT_PID_FILE, { force: true });
  } catch {
    // Nothing to do: the file is advisory, and a later run retries.
  }
}

/**
 * The image name of a pid, or `null` when it is gone.
 *
 * This exists for one reason: a pid read from a file can be **recycled**, and this
 * process must never kill an unrelated program that inherited the number. A kill is
 * therefore gated on the image actually being Packet Tracer.
 *
 * @param {number} pid
 * @returns {Promise<string|null>}
 */
function processImageName(pid) {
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
 * Closes a Packet Tracer by pid, having checked that it is Packet Tracer.
 *
 * ## Why this exists
 *
 * Nothing used to close Packet Tracer. The launch was `detached`, the reasoning was
 * that a desktop application may be left open across runs, and the consequence was
 * that every Test added a window that stayed behind: the owner reported a build
 * "still going in Packet Tracer" a minute after the run had finished, and a measured
 * session held two Packet Tracer processes (~965 MB) with no adapter and no
 * supervisor alive.
 *
 * ## The lifecycle the owner chose (2026-12-10)
 *
 * The window must **stay open after a Test** — it is the generated exam, and the
 * teacher has to be able to open and try it. Closing it at the end of the run was
 * tried and rejected: it shut the exam the moment the topology appeared. So this is
 * the *next* run's job, and the backend's at shutdown, not the current run's.
 *
 * ## What it refuses to do
 *
 * It will not kill a pid whose image name is not Packet Tracer, because the pid came
 * from a file and may have been recycled. It will not kill by image name either:
 * process-name matching would take the teacher's own session with it.
 *
 * @param {number} pid
 * @param {{budgetMs?:number}} [options]
 * @returns {Promise<{closed:boolean, reason:'not-packet-tracer'|'terminated'|'still-running'|'not-running', pid:number}>}
 */
async function closePacketTracerByPid(
  pid,
  { budgetMs = PT_CLOSE_BUDGET_MS } = {},
) {
  if (!isProcessAlive(pid)) {
    return { closed: false, reason: 'not-running', pid };
  }

  const image = await processImageName(pid);
  if (image !== 'PacketTracer') {
    log(
      `pid ${pid} is ${image ?? 'not a running process'}, not Packet Tracer; leaving it alone`,
    );
    return { closed: false, reason: 'not-packet-tracer', pid };
  }

  log(`closing Packet Tracer (pid ${pid})`);

  try {
    process.kill(pid);
  } catch {
    // The process can exit between the check and the kill. The poll below answers
    // the only question that matters.
  }

  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid))
      return { closed: true, reason: 'terminated', pid };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  // Reported rather than thrown: a caller may be shutting a run down, and a window
  // that will not close must not become an adapter failure.
  log(`Packet Tracer (pid ${pid}) was still running after ${budgetMs} ms`);
  return { closed: false, reason: 'still-running', pid };
}

/**
 * Closes the Packet Tracer recorded by a previous run, if there is one.
 *
 * This is the "close the exam when a new Test starts" half of the lifecycle: the
 * exam a teacher was looking at is replaced by the new one rather than accumulating.
 *
 * @param {{budgetMs?:number}} [options]
 * @returns {Promise<{closed:boolean, reason:string, pid?:number}>}
 */
async function closePreviousPacketTracer(options = {}) {
  const pid = readRecordedPacketTracerPid();

  if (pid === null) {
    // No record, or an unreadable one. Clearing is still right: a broken record
    // cannot be acted on, and leaving it would make every later run retry it.
    clearRecordedPacketTracerPid();
    return { closed: false, reason: 'not-recorded' };
  }

  const result = await closePacketTracerByPid(pid, options);
  clearRecordedPacketTracerPid();
  return result;
}

/**
 * Records the window this adapter just opened, for a later run to close.
 *
 * Deliberately **not** followed by a close: the lifecycle says the window stays until
 * the next Test or a shutdown, and a failed build is exactly when the teacher wants
 * to look at what Packet Tracer actually did.
 *
 * @param {import('node:child_process').ChildProcess} child
 */
function rememberLaunchedPacketTracer(child) {
  launchedPacketTracer = child;
  if (child?.pid) recordPacketTracerPid(child.pid);
}

/**
 * Starts Packet Tracer when it is not running.
 *
 * Returns whether the application was already up or has come up. A launch that
 * fails is not fatal here: the automation reports `PT_NOT_RUNNING` and the run
 * fails with a reason.
 *
 * @returns {Promise<boolean>}
 */
async function ensurePacketTracerRunning() {
  const running = await new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '@(Get-Process -Name PacketTracer -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }).Count',
      ],
      (error, stdout) => resolve(!error && Number(String(stdout).trim()) > 0),
    );
  });

  if (running) return true;

  const executable =
    process.env.PACKET_TRACER_EXE ||
    'C:\\Program Files\\Cisco Packet Tracer 9.0.1\\bin\\PacketTracer.exe';

  log('launching Packet Tracer');
  try {
    await launchPacketTracer(executable);
  } catch (error) {
    // Nothing was created, so there is no window to wait for: the loop below would
    // only spend its whole budget discovering that. Returning false keeps the
    // outcome identical to a launch that never came up — the automation reports
    // `PT_NOT_RUNNING` — and the reason is on stderr, where the worker's bounded
    // diagnostics pick it up.
    log(`could not launch Packet Tracer: ${error.message}`);
    return false;
  }

  // Packet Tracer takes 15–19 s to show a window on the reference machine, and it
  // does not listen on its IPC port until it is up.
  const deadline = Date.now() + PT_LAUNCH_BUDGET_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const up = await new Promise((resolve) => {
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '@(Get-Process -Name PacketTracer -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }).Count',
        ],
        (error, stdout) => resolve(!error && Number(String(stdout).trim()) > 0),
      );
    });
    if (up) return true;
  }

  return false;
}

/**
 * Finds the artifact the module produced.
 *
 * Picks the newest `TOPOS-*.pka`. Newest rather than any: the module may leave a
 * file behind from a previous attempt, and reporting the older one would make a
 * failing build look like a pass.
 *
 * @param {string} directory
 * @returns {Promise<{path:string, name:string}|null>}
 */
async function findProducedArtifact(directory) {
  const entries = await fs.readdir(directory).catch(() => []);
  const candidates = entries.filter(
    (name) => name.startsWith('TOPOS-') && name.endsWith('.pka'),
  );
  if (candidates.length === 0) return null;

  let newest = null;
  for (const name of candidates) {
    const full = path.join(directory, name);
    const stat = await fs.stat(full).catch(() => null);
    if (!stat || !stat.isFile() || stat.size === 0) continue;
    if (!newest || stat.mtimeMs > newest.mtimeMs) {
      newest = { path: full, name, mtimeMs: stat.mtimeMs };
    }
  }
  return newest ? { path: newest.path, name: newest.name } : null;
}

/**
 * Builds one run and reports the result, whatever the result is.
 *
 * Exported because the watcher (`watch.js`) needs exactly this and nothing else.
 * Splitting it out of `main()` is what keeps the one-shot CLI and the polling
 * service from drifting into two implementations of the same report call.
 *
 * A build failure is not thrown: it becomes a report with `adapterError` set, so
 * the teacher gets a named reason instead of a run stuck in `RUNNING`. Only a
 * failure to *deliver* the report is returned as `delivered: false`.
 *
 * @param {string} runId
 * @param {{adapterId?:string|null}} [options] the fence the claim issued; defaults
 *   to the environment, which is how a locally dispatched run receives it
 * @returns {Promise<{delivered:boolean, verdict:string|null}>}
 */
async function runOnce(runId, options = {}) {
  // Validated here, at the single choke point both entry points pass through —
  // the CLI through `parseRunId`, the watcher through its claim response — so no
  // later URL interpolation or temporary-directory name can see a hostile value.
  const safeRunId = assertRunId(runId);
  const config = readConfig();

  const adapterId =
    options.adapterId ?? process.env.PACKET_TRACER_ADAPTER_ID ?? null;

  log(`claiming run ${safeRunId}`);

  // ## The exam from the previous Test is closed here, not at the end of this one
  //
  // The owner's decision on 2026-12-10: the window must **stay open after a Test**,
  // because it is the generated exam and the teacher has to be able to open it and
  // try it. Closing at the end of the run was tried and rejected — it shut the exam
  // the moment the topology appeared, which is exactly what the owner reported.
  //
  // So the cleanup moved to here: the next Test replaces the old exam instead of
  // stacking another window on top of it, and `closePacketTracerWorker` does the same
  // at shutdown. Still only ever a pid this adapter recorded earlier, still gated on
  // the image actually being Packet Tracer — see `closePacketTracerByPid`.
  const previous = await closePreviousPacketTracer();
  if (previous.reason !== 'not-recorded') {
    log(`previous Packet Tracer: ${previous.reason}`);
  }

  let report;
  let artifactBase64 = null;
  try {
    ({ report, artifactBase64 } = await buildArtifact(safeRunId));
  } catch (error) {
    report = emptyReport();
    report.adapterError = 'ADAPTER_FAILURE';
    report.diagnostics.debug = `${error.name}: ${error.message}`.slice(0, 2000);
    log(`failed: ${error.message}`);
  }

  const response = await callApi(
    config,
    `/api/packet-tracer/runs/${safeRunId}/report`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        report,
        artifactBase64,
        generatorVersion: GENERATOR_VERSION,
        // The fence this adapter was dispatched under. The backend refuses a report
        // whose token is not the run's current one, so a late report from an earlier
        // attempt cannot be filed as this run's verdict. Null when nothing issued
        // one (an older backend, or a manual run), which the backend tolerates.
        adapterId,
      }),
    },
  );

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    log(`report rejected: ${response.status} ${body.slice(0, 300)}`);
    return { delivered: false, verdict: null };
  }

  const body = await response.json();
  const verdict = body?.data?.verdict ?? null;
  log(`verdict: ${verdict}`);
  // No close here. The window is the exam; it stays until the next Test or a
  // shutdown. See the note above.
  return { delivered: true, verdict };
}

/**
 * Entry point for the one-shot CLI.
 *
 * The exit code says whether a report reached the backend, not whether the exam
 * passed. "Delivered" is the adapter's own success: the verdict is the backend's
 * decision and is already recorded by the time this returns.
 */
async function main() {
  const runId = parseRunId(process.argv.slice(2));
  const { delivered } = await runOnce(runId);
  process.exitCode = delivered ? 0 : 1;
}

// Only run when executed directly, so the module can be imported by tests
// without side effects. Comparing resolved paths is the reliable test; matching
// on a trailing filename would fire for any same-named file.
const invokedDirectly = (() => {
  if (!process.argv[1]) return false;
  try {
    return (
      path.resolve(process.argv[1]) ===
      path.resolve(
        new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
      )
    );
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  main().catch((error) => {
    log(`fatal: ${error.message}`);
    process.exitCode = 1;
  });
}

export {
  attachUiaDiagnostics,
  buildArtifact,
  closePacketTracerByPid,
  closePreviousPacketTracer,
  emptyReport,
  ensurePacketTracerRunning,
  findProducedArtifact,
  launchPacketTracer,
  readConfig,
  reportFromMeasurements,
  runOnce,
};
