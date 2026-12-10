import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../../../core/config/index.js';
import { logger } from '../../../core/utils/logger.js';

/**
 * Dispatch — how a queued test run reaches the machine running Packet Tracer.
 *
 * ## The problem this module exists to solve
 *
 * The API process and Packet Tracer are not necessarily on the same machine, and
 * Packet Tracer only exists on Windows. The queue can hold a job perfectly well
 * while nothing that can build an artifact is listening, and the failure mode of
 * getting this wrong is the one the whole feature is built to avoid: a teacher
 * watching a test sit in `QUEUED` forever.
 *
 * ## Two shapes, chosen explicitly, never guessed
 *
 * | Mode | When it is right | How the run is built |
 * |---|---|---|
 * | `local` | Packet Tracer is on the API's own machine | the worker spawns the adapter directly |
 * | `watch` | Packet Tracer is elsewhere (a lab machine, a container host) | an adapter process on that machine polls for work |
 *
 * `watch` exists because the backend cannot reach an arbitrary machine behind NAT,
 * which is the same constraint architecture §5.3 recorded for the student agent.
 * In that mode this module deliberately does **nothing**: the run stays `RUNNING`
 * and the watcher claims it. Pretending to have dispatched it would be a lie the
 * teacher pays for.
 *
 * ## Why the run id is an argv entry and not a shell string
 *
 * `spawn` is called without `shell`, so the run id is passed as one argument and
 * cannot be split, quoted or interpreted. The run id comes from a database row
 * rather than from a request, but building a command line by concatenation is the
 * habit that turns a future "just add the teacher's label" into a command
 * injection.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * The backend package root: the nearest ancestor holding a `package.json`.
 *
 * Derived by searching rather than by counting `..`. The first version of this
 * constant counted three levels up from `services/`, which lands on `src/`, not
 * on the package root — so the default entry point resolved to
 * `src/adapter/index.js`, a file that does not exist. Nothing failed at boot: the
 * worker only discovered it when it spawned the path and the run timed out with
 * `ADAPTER_NO_REPORT`, which reads like an adapter fault rather than a bad path.
 * Searching for the package root cannot be off by one, and it survives moving
 * this file.
 */
function findPackageRoot(start) {
  let current = start;
  for (;;) {
    if (existsSync(path.join(current, 'package.json'))) return current;
    const parent = path.dirname(current);
    if (parent === current) {
      throw new Error('Could not locate the backend package root');
    }
    current = parent;
  }
}

/**
 * The adapter entry point, resolved against the package root.
 *
 * `null` rather than a throw when the file is absent: `readDispatchConfig` is
 * called from a request path, and a missing adapter file must become a named
 * dispatch failure the teacher can be told about, not an exception in a worker.
 */
export const DEFAULT_ADAPTER_ENTRY = (() => {
  try {
    return path.join(findPackageRoot(HERE), 'adapter', 'index.js');
  } catch {
    return null;
  }
})();

/** The job-object supervisor that can wrap the adapter. See the file's own header. */
export const ADAPTER_SUPERVISOR = (() => {
  try {
    return path.join(findPackageRoot(HERE), 'adapter', 'pt-supervisor.ps1');
  } catch {
    return null;
  }
})();

/**
 * Whether to run the adapter under the job-object supervisor.
 *
 * Off unless `PACKET_TRACER_SUPERVISE_ADAPTER=1`. The reason is measured, not
 * cautious: `backend/.iso-test.mjs` shows that on this host an attached child is
 * already gone within seconds of its parent exiting, so the supervisor adds a
 * process and a failure mode without adding a guarantee *here*. A deployment that
 * launches the backend differently may not have that, which is what makes it worth
 * keeping available — and why turning it on is a decision, not a default.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {boolean}
 */
export function superviseAdapter(env = process.env) {
  const value = String(env.PACKET_TRACER_SUPERVISE_ADAPTER ?? '').trim();
  return value === '1' || value.toLowerCase() === 'true';
}

/**
 * Headroom the backstop keeps over the adapter's worst bounded case.
 *
 * 120 s: enough for the child to be killed, for `close` to fire, for the worker's
 * `failRun` write to commit, and for a delayed verdict from the API to arrive —
 * without being so large that a wedged Packet Tracer holds a worker slot for an
 * unreasonable time.
 */
export const DISPATCH_SAFETY_MARGIN_MS = 120_000;

/**
 * How long the worker waits for a spawned adapter before killing it.
 *
 * ## The arithmetic this must satisfy
 *
 * The adapter's worst **bounded** case (`adapter/index.js`
 * `ADAPTER_WORST_CASE_MS`) is:
 *
 *     Packet Tracer launch budget      120 s
 *   + PowerShell driver hard cap       360 s   (artifact wait 240 s + retries)
 *   =                                  480 s
 *
 * This backstop must sit *above* that, or it kills a healthy-but-slow build before
 * the adapter can report anything. It used to be exactly 360 s — the same number
 * as the driver's own cap — so on any slow or hung Packet Tracer the worker fired
 * first, the adapter died mid-build, and the run failed with `ADAPTER_TIMEOUT`
 * having recorded no diagnostic at all. That is what the second real E2E attempt
 * hit: killed at 360.0 s with the driver still running.
 *
 *     480 s + 120 s margin = 600 s
 *
 * `adapter/index.js` exports the components and a test asserts this relationship,
 * so lowering one side without the other fails the suite.
 *
 * ## Limitation
 *
 * 480 s is a floor, not a ceiling: the UI navigation before the artifact wait and
 * the two fetches have no deadline of their own. No backstop can be a guarantee
 * against an unbounded driver; this one is sized to the bounded parts and leaves
 * the driver's own cap as the real limit.
 */
export const DEFAULT_DISPATCH_TIMEOUT_MS = 600_000;

/** A dispatch that could not be performed at all. */
export class DispatchError extends Error {
  /**
   * @param {string} message teacher-safe description
   * @param {string} code stable machine code, recorded on the run
   */
  constructor(message, code) {
    super(message);
    this.name = 'DispatchError';
    this.code = code;
  }
}

/**
 * The canonical callback origin the adapter must use, as `core/config` resolved it.
 *
 * Read from `config` rather than `process.env` so there is exactly one source:
 * outside production the value can be *derived* from the bound port rather than
 * present in the environment, and a second `process.env` read would then see
 * nothing and report the feature as unconfigured.
 *
 * @returns {string|null}
 */
export const canonicalAdapterApiUrl = () =>
  config?.packetTracer?.apiUrl ?? null;

/**
 * Whether a run can actually be dispatched right now, decided **before** a run
 * row is created.
 *
 * ## Why this exists
 *
 * The first real end-to-end attempt created a run, enqueued it, the worker picked
 * it up, marked it `RUNNING`, and only then discovered that the API origin was
 * unset — the run died with `ADAPTER_NOT_CONFIGURED` after the teacher had waited.
 * A configuration fault that is decidable from the environment must be decided
 * before anything is written, so the request fails immediately with a named,
 * actionable reason and no run is left behind.
 *
 * Mode-aware by design: `watch` needs nothing from this process, because the
 * adapter on the other machine owns its own environment.
 *
 * @param {ReturnType<typeof readDispatchConfig>} [dispatch] injectable for tests
 * @param {{apiUrl?:string|null, token?:string|null}} [sources] injectable for tests
 * @returns {{ready:boolean, mode:string, code:string|null, message:string|null}}
 */
export function describeDispatchReadiness(
  dispatch = readDispatchConfig(),
  sources,
) {
  const apiUrl =
    sources?.apiUrl !== undefined ? sources.apiUrl : canonicalAdapterApiUrl();
  const token =
    sources?.token !== undefined
      ? sources.token
      : (process.env.PACKET_TRACER_ADAPTER_TOKEN ?? null);

  const notConfigured = (code) => ({
    ready: false,
    mode: dispatch.mode,
    code,
    message:
      'Packet Tracer automation is not configured on this server. Please contact an administrator.',
  });

  if (dispatch.mode === 'invalid') {
    return {
      ready: false,
      mode: dispatch.mode,
      code: 'ADAPTER_MODE_INVALID',
      message:
        'Packet Tracer automation is misconfigured on this server. Please contact an administrator.',
    };
  }

  if (dispatch.mode === 'none') return notConfigured('ADAPTER_NOT_CONFIGURED');

  // `watch`: the run is offered to an adapter on another machine, which brings
  // its own configuration. Nothing local can be missing.
  if (dispatch.mode === 'watch') {
    return { ready: true, mode: dispatch.mode, code: null, message: null };
  }

  if (!token) return notConfigured('ADAPTER_NOT_CONFIGURED');
  if (!apiUrl) return notConfigured('ADAPTER_NOT_CONFIGURED');

  return { ready: true, mode: dispatch.mode, code: null, message: null };
}

/**
 * Removes credential-shaped material from adapter diagnostics before they are logged.
 *
 * The application logger redacts by **field name** (`authorization`, `cookie`,
 * `token`, …). That cannot see a secret embedded in a free-text line, and the
 * adapter's stderr is free text. The adapter does not print its credential today —
 * this is what stops a future careless line from turning a timeout into a
 * credential leak the moment someone adds one.
 *
 * Three shapes are scrubbed: the configured credential itself, anything that looks
 * like a `Bearer` value, and a PASETO token (an adapter should never hold one, but
 * a diagnostic that quoted a teacher's session header would be far worse).
 *
 * @param {unknown} text
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string} the same text with credential-shaped substrings replaced
 */
export function redactAdapterDiagnostics(text, env = process.env) {
  if (typeof text !== 'string' || text === '') return '';

  let out = text;

  const token = env.PACKET_TRACER_ADAPTER_TOKEN;
  // A very short configured value would match ordinary words; the real credential
  // is 32+ bytes, so anything shorter is not worth risking a mangled diagnostic.
  if (typeof token === 'string' && token.length >= 8) {
    out = out.split(token).join('[REDACTED]');
  }

  out = out.replace(/\bBearer\s+[^\s"',;]+/gi, 'Bearer [REDACTED]');
  out = out.replace(/\bv4\.(?:local|public)\.[A-Za-z0-9_.-]+/g, '[REDACTED]');

  return out;
}

/**
 * Logs what a timed-out adapter managed to say before it was killed.
 *
 * ## Why this exists
 *
 * The timeout branch used to log only `runId` and `timeoutMs`, and
 * `dispatchTestRun` then threw without touching the `stderrTail` that
 * `spawnAdapter` had carefully collected. So the second real E2E attempt ended
 * with `ADAPTER_TIMEOUT` and **no way to know which driver step it was in** — the
 * single most useful line was thrown away.
 *
 * ## What is logged, and what is not
 *
 * `stderrTail` (bounded to 4,000 characters after redaction), `exitCode`,
 * `signal`, `durationMs` and the configured `timeoutMs`. Never the payload, the
 * environment, the artifact, or the credential.
 *
 * Every field is optional: a child killed before it printed anything, or one that
 * never emitted `close`, still produces a log line instead of a secondary error.
 *
 * @param {object} result what `spawnAdapter` resolved with
 * @param {{runId:string, mode?:string, timeoutMs?:number}} context
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {void}
 */
export function logDispatchTimeout(result, context, env = process.env) {
  const tail = redactAdapterDiagnostics(result?.stderrTail ?? '', env);

  logger.error('[PacketTracer] Adapter timed out; diagnostics follow', {
    runId: context?.runId ?? null,
    mode: context?.mode ?? null,
    timeoutMs: Number.isFinite(context?.timeoutMs) ? context.timeoutMs : null,
    durationMs: Number.isFinite(result?.durationMs) ? result.durationMs : null,
    // `null` and `undefined` are both "not known", and neither may throw.
    exitCode: result?.exitCode ?? null,
    signal: result?.signal ?? null,
    stderrBytes: tail.length,
    stderrTail: tail.slice(-4000),
  });
}

/**
 * Reads the dispatch configuration from the environment.
 *
 * ## The modes, and which topology each one is for
 *
 * | `PACKET_TRACER_DISPATCH_MODE` | Topology | Mechanism |
 * |---|---|---|
 * | `local` | Backend and Packet Tracer on the **same Windows host** | the worker spawns `adapter/index.js` as a child process and waits for it |
 * | `watch` | Backend on a remote server, Packet Tracer on a **separate Windows host**, typically behind NAT | nothing is spawned; the run stays `QUEUED` and `adapter/watch.js` on that host claims it over HTTP |
 * | `none` | deliberately off | every test fails with `ADAPTER_NOT_CONFIGURED` |
 * | `auto` | the default | `local` when a token and an adapter entry are both present, otherwise `none` |
 *
 * `watch` is the answer when the backend cannot reach the Packet Tracer machine:
 * a host behind NAT has no address the backend may dial, so the direction is
 * reversed and the adapter asks for work. `local` is the answer when both are on
 * one machine, where a remote claim would be a pointless round trip.
 *
 * ## Why an unrecognised value is its own mode
 *
 * A typo — `PACKET_TRACER_DISPATCH_MODE=watcch` — used to fall through to `auto`
 * and silently select `local`, so an operator who meant to enable the watcher got
 * a backend that spawned its own adapter and marked the run `RUNNING`, leaving the
 * watcher permanently idle. `invalid` is returned instead, and
 * `dispatchTestRun` turns it into a named failure, so the mistake is visible and
 * the run leaves `QUEUED` rather than waiting forever.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{mode:'local'|'watch'|'none'|'invalid', entry:string|null,
 *   timeoutMs:number, invalidMode?:string}}
 */
export function readDispatchConfig(env = process.env) {
  const requested = (env.PACKET_TRACER_DISPATCH_MODE ?? 'auto').trim();

  const timeoutMs = Number(env.PACKET_TRACER_DISPATCH_TIMEOUT_MS);
  const effectiveTimeout =
    Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : DEFAULT_DISPATCH_TIMEOUT_MS;

  if (requested === 'watch') {
    return { mode: 'watch', entry: null, timeoutMs: effectiveTimeout };
  }

  // An explicit override wins over the discovered default, and an empty
  // environment value counts as absent rather than as "the empty path".
  const entry =
    env.PACKET_TRACER_ADAPTER_ENTRY?.trim() || DEFAULT_ADAPTER_ENTRY;

  if (requested === 'local') {
    // Kept as `local` even with no entry: the operator asked for local dispatch,
    // so the failure must name the missing file rather than silently becoming
    // "nothing is configured".
    return { mode: 'local', entry, timeoutMs: effectiveTimeout };
  }

  if (requested === 'none' || requested === 'off') {
    return { mode: 'none', entry: null, timeoutMs: effectiveTimeout };
  }

  if (requested !== 'auto') {
    // An explicit-but-unusable value. Reported, never guessed at.
    return {
      mode: 'invalid',
      entry: null,
      timeoutMs: effectiveTimeout,
      invalidMode: requested,
    };
  }

  // `auto`: the only setting that has to be present for a local spawn to be
  // meaningful is the credential the adapter must present to the API. Without it
  // the adapter would start and immediately exit, which reads to a teacher as a
  // mysterious failure rather than a configuration gap.
  if (!env.PACKET_TRACER_ADAPTER_TOKEN) {
    return { mode: 'none', entry: null, timeoutMs: effectiveTimeout };
  }

  // A token but no adapter file means the deployment is half-configured. `none`
  // is the honest answer: there is nothing to run.
  if (!entry || !existsSync(entry)) {
    return { mode: 'none', entry: null, timeoutMs: effectiveTimeout };
  }

  return { mode: 'local', entry, timeoutMs: effectiveTimeout };
}

/**
 * Adapters this process has spawned and not yet seen exit, by run id.
 *
 * ## What this is for
 *
 * The orphan sweep decides that a `RUNNING` run is dead and fails it. Its only
 * evidence is elapsed time, and it deliberately does not use a workspace directory
 * (one exists before the driver writes anything and survives a failure). Without a
 * record of live children, the sweep can declare a run orphaned while the adapter
 * that is building it is still holding Packet Tracer.
 *
 * This registry is that record, within one process. In `local` mode the adapter is a
 * child of this process, so the answer is authoritative here.
 *
 * ## What it is not
 *
 * It is **not** a lease, and it does not survive the process. After a crash nothing
 * is registered, so the sweep falls back to elapsed time — which is correct, because
 * a crashed worker's child may well still be running. That gap is why the sweep
 * keeps its long threshold: the registry narrows the window in which a *live* build
 * can be declared dead, and never claims to close it.
 */
const liveAdapters = new Map();

/**
 * This process's identity, for `PacketTracerTestRun.leaseOwner`.
 *
 * `hostname:pid` plus a per-instance random suffix. The suffix is what makes it
 * safe: a pid is reused after a restart, so `host:pid` alone could match a *previous*
 * process and let a run claimed by a dead worker look like one this process owns —
 * which is precisely the confusion the orphan sweep must not make.
 */
export const PROCESS_ID = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;

/**
 * @param {string} runId
 * @returns {boolean} true when this process still has an adapter for the run
 */
export function hasLiveAdapter(runId) {
  const child = liveAdapters.get(runId);
  if (!child) return false;
  // Membership is the primary signal: the entry is removed in both terminal
  // handlers. A recorded exit is authoritative too, so a child that has reported an
  // exit code but whose `close` has not yet fired cannot hold a run hostage.
  if (
    typeof child.exitCode === 'number' ||
    typeof child.signalCode === 'string'
  )
    return false;
  return true;
}

/**
 * @returns {string[]} run ids with a live adapter in this process
 */
export function listLiveAdapters() {
  return [...liveAdapters.keys()].filter((runId) => hasLiveAdapter(runId));
}

function forgetAdapter(runId, child) {
  // Only remove the entry this child owns: a retry could have replaced it.
  if (liveAdapters.get(runId) === child) liveAdapters.delete(runId);
}

/**
 * Spawns the adapter for one run and waits for it to finish.
 *
 * Resolves with what happened rather than throwing for a non-zero exit: the
 * adapter reports its own failures to the API before exiting, so a non-zero code
 * usually means the verdict is already recorded and the caller only needs to read
 * it back. Only a failure to *start* the process throws.
 *
 * @param {{
 *   runId:string,
 *   entry:string,
 *   timeoutMs?:number,
 *   apiUrl?:string|null,
 *   env?:NodeJS.ProcessEnv,
 *   spawnImpl?:typeof spawn,
 * }} input `apiUrl` is written into the child's environment, so the adapter and
 *   the worker that spawned it cannot disagree about where the API is.
 * @returns {Promise<{exitCode:number|null, signal:string|null, timedOut:boolean, durationMs:number, stderrTail:string}>}
 * @throws {DispatchError}
 */
export function spawnAdapter({
  runId,
  entry,
  timeoutMs = DEFAULT_DISPATCH_TIMEOUT_MS,
  apiUrl = null,
  env = process.env,
  spawnImpl = spawn,
  onSpawned = null,
  adapterId = null,
}) {
  return new Promise((resolve, reject) => {
    if (typeof entry !== 'string' || entry.trim() === '') {
      // A null entry means the adapter file was not found where it is expected.
      // Spawning `null` would throw a `TypeError` from `spawn` and surface as an
      // opaque worker crash instead of a nameable configuration fault.
      reject(
        new DispatchError(
          'Packet Tracer automation is not configured on this server. Please contact an administrator.',
          'ADAPTER_ENTRY_MISSING',
        ),
      );
      return;
    }

    const startedAt = Date.now();
    const stderrChunks = [];
    let stderrBytes = 0;
    let timedOut = false;

    // Under supervision the child is the supervisor, not the adapter: it arms a
    // kill-on-close job, joins it, and starts the adapter inside it. `child.kill()`
    // then ends the supervisor, which closes the job and takes the adapter with it —
    // a stricter timeout than killing the adapter alone, because a stray grandchild
    // goes too.
    const supervised = superviseAdapter(env) && Boolean(ADAPTER_SUPERVISOR);
    const command = supervised ? 'powershell.exe' : process.execPath;
    const commandArgs = supervised
      ? [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          ADAPTER_SUPERVISOR,
          '-Executable',
          process.execPath,
          // One string, because Start-Process passes it as the child's command line.
          // Quoted so an entry path containing spaces still arrives as one argument.
          '-Arguments',
          `"${entry}" --run-id ${runId}`,
          '-ParentPid',
          String(process.pid),
        ]
      : [entry, '--run-id', runId];

    let child;
    try {
      child = spawnImpl(command, commandArgs, {
        env: {
          ...env,
          PACKET_TRACER_RUN_ID: runId,
          // The resolved origin is passed explicitly rather than left to
          // inheritance: outside production the canonical value is derived from
          // the port this process binds, so it may exist in `config` and not in
          // `process.env`. Handing the child the same string the parent decided
          // on is what makes "the worker and the adapter agree" structural.
          ...(apiUrl ? { PACKET_TRACER_API_URL: apiUrl } : {}),
          // The fence travels to the adapter as an environment variable, beside the
          // run id, and comes back in its report. Passing it here rather than
          // letting the adapter invent one is the whole point: only the process that
          // claimed the run can say which attempt a report belongs to.
          ...(adapterId ? { PACKET_TRACER_ADAPTER_ID: adapterId } : {}),
        },
        // No shell: the run id is one argument, not a fragment of a command
        // line.
        //
        // `detached` is left at its default (`false`), and what that buys was
        // **measured**, not assumed: on this host an attached child is gone within
        // seconds of its parent exiting, while a detached one survives as an orphan.
        // `backend/.iso-test.mjs` reproduces both in about six seconds.
        //
        // That is an observation, not a platform promise. Node documents no
        // parent-death guarantee, and the behaviour here comes from the process tree
        // being torn down by whatever launched the backend — a host that runs it
        // differently may orphan the adapter. That is what `pt-supervisor.ps1` exists
        // for; it is wired above and enabled with `PACKET_TRACER_SUPERVISE_ADAPTER=1`,
        // off by default because here it would duplicate a guarantee already present.
        //
        // Nothing here kills the child on shutdown either: `closePacketTracerWorker`
        // waits for the job instead, because killing a build leaves Packet Tracer
        // holding a half-written artifact.
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
    } catch (error) {
      // The real reason is logged, never returned: a spawn failure names an
      // absolute path, and a path in an error message is a path in a screenshot.
      logger.error('[PacketTracer] Could not spawn the adapter', {
        runId,
        message: error.message,
      });
      reject(
        new DispatchError(
          'The Packet Tracer adapter could not be started.',
          'ADAPTER_SPAWN_FAILED',
        ),
      );
      return;
    }

    // Registered before any handler so the sweep cannot observe a spawned child as
    // unregistered; forgotten in both terminal handlers.
    liveAdapters.set(runId, child);

    // Durable dispatch evidence. Deliberately not awaited: the record is an
    // observation about a child that is already running, and a database hiccup must
    // not turn into a failed dispatch. A failure here is logged and costs only the
    // fast recovery path, which falls back to the long threshold.
    if (typeof onSpawned === 'function') {
      Promise.resolve()
        .then(() => onSpawned({ runId, pid: child.pid ?? null }))
        .catch((error) => {
          logger.error(
            '[PacketTracer] Could not record that the adapter started',
            {
              runId,
              message: error.message,
            },
          );
        });
    }

    // Enough of stderr to diagnose, bounded so a chatty adapter cannot grow the
    // worker's memory. The tail is kept, not the head: the failure is at the end.
    const STDERR_BYTES_CEILING = 16_384;
    child.stderr?.on('data', (chunk) => {
      stderrBytes += chunk.length;
      stderrChunks.push(chunk);
      while (stderrBytes > STDERR_BYTES_CEILING && stderrChunks.length > 1) {
        stderrBytes -= stderrChunks.shift().length;
      }
    });
    // A read error on the pipe must not become an unhandled 'error' event.
    child.stderr?.on('error', () => {});

    const timer = setTimeout(() => {
      timedOut = true;
      logger.error('[PacketTracer] Adapter exceeded the dispatch timeout', {
        runId,
        timeoutMs,
      });
      child.kill();
    }, timeoutMs);

    child.once('error', (error) => {
      clearTimeout(timer);
      forgetAdapter(runId, child);
      // Same rule as the synchronous spawn failure: the path stays in the log.
      logger.error('[PacketTracer] Adapter process errored', {
        runId,
        message: error.message,
      });
      reject(
        new DispatchError(
          'The Packet Tracer adapter could not be started.',
          'ADAPTER_SPAWN_FAILED',
        ),
      );
    });

    child.once('close', (exitCode, signal) => {
      clearTimeout(timer);
      forgetAdapter(runId, child);
      resolve({
        exitCode,
        signal,
        timedOut,
        durationMs: Date.now() - startedAt,
        stderrTail: Buffer.concat(stderrChunks).toString('utf8').slice(-4000),
      });
    });
  });
}

/**
 * Performs the dispatch step for one run.
 *
 * @param {{
 *   runId:string,
 *   config:ReturnType<typeof readDispatchConfig>,
 *   env?:NodeJS.ProcessEnv,
 *   spawnImpl?:typeof spawn,
 *   apiUrl?:string|null,
 * }} input `apiUrl` defaults to the canonical origin from `core/config`; it is a
 *   parameter only so a test can exercise the refusal without reloading config.
 * @returns {Promise<{mode:string, outcome:'spawned'|'awaiting_watcher', detail:object|null}>}
 * @throws {DispatchError}
 */
export async function dispatchTestRun({
  runId,
  config,
  env = process.env,
  spawnImpl = spawn,
  apiUrl = canonicalAdapterApiUrl(),
  onSpawned = null,
  adapterId = null,
}) {
  if (config.mode === 'invalid') {
    // An operator typed a mode that does not exist. Guessing at their intent
    // would pick a topology they did not ask for, so this refuses and names the
    // value — the message is safe to show: it is configuration, not a path or a
    // credential. The invalid value is logged rather than returned, so the
    // teacher-facing text stays short.
    logger.error('[PacketTracer] Unrecognised dispatch mode', {
      validModes: ['local', 'watch', 'none', 'auto'],
    });
    throw new DispatchError(
      'Packet Tracer automation is misconfigured on this server. Please contact an administrator.',
      'ADAPTER_MODE_INVALID',
    );
  }

  if (config.mode === 'none') {
    // Named, actionable, and safe to show a teacher: it says what is missing
    // without naming a path, a host or a token.
    throw new DispatchError(
      'Packet Tracer automation is not configured on this server. Please contact an administrator.',
      'ADAPTER_NOT_CONFIGURED',
    );
  }

  if (config.mode === 'watch') {
    // Nothing to do, and nothing to fake. The watcher on the Packet Tracer
    // machine claims the run because its status is `RUNNING`.
    return { mode: 'watch', outcome: 'awaiting_watcher', detail: null };
  }

  if (!env.PACKET_TRACER_ADAPTER_TOKEN) {
    throw new DispatchError(
      'Packet Tracer automation is not configured on this server. Please contact an administrator.',
      'ADAPTER_NOT_CONFIGURED',
    );
  }
  if (!apiUrl) {
    // The canonical resolver guarantees a value outside production, so reaching
    // here means the process was configured with an empty origin (a test seam) or
    // the resolver returned nothing. `APP_URL` is deliberately not a fallback: it
    // is the frontend's origin, and an adapter that dialled it would send
    // generated exams to whatever serves the web app.
    throw new DispatchError(
      'Packet Tracer automation is not configured on this server. Please contact an administrator.',
      'ADAPTER_NOT_CONFIGURED',
    );
  }

  const result = await spawnAdapter({
    runId,
    entry: config.entry,
    timeoutMs: config.timeoutMs,
    apiUrl,
    env,
    spawnImpl,
    onSpawned,
    adapterId,
  });

  if (result.timedOut) {
    // Logged *before* the throw, and from the result rather than from the timer,
    // because only here is the picture complete: the child has closed, so its exit
    // code, signal and stderr are all known. The timer's own line records when the
    // kill was issued; this one records what the adapter had said by then.
    logDispatchTimeout(
      result,
      { runId, mode: config.mode, timeoutMs: config.timeoutMs },
      env,
    );
    throw new DispatchError(
      'Packet Tracer did not finish in time. Please try again.',
      'ADAPTER_TIMEOUT',
    );
  }

  return { mode: 'local', outcome: 'spawned', detail: result };
}
