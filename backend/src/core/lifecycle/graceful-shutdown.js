/**
 * The shutdown sequence, extracted so its **order** can be tested.
 *
 * ## The bug this exists because of
 *
 * The sequence used to be one `Promise.allSettled` over everything: close the HTTP
 * server, disconnect the database, close Redis, and — in a separate branch — stop the
 * workers. That looked safe because every step is independent, and it was not.
 *
 * A Packet Tracer build reports its result by POSTing to this server. Closing the
 * server first made that POST fail. Measured on a real run interrupted by a real
 * Ctrl+C: the adapter logged `fatal: fetch failed`, the run never reached a verdict,
 * and the worker then waited out its full 600-second `awaitVerdict` timeout. The
 * shutdown took **eleven minutes** and recorded the run as `ADAPTER_NO_REPORT`, when
 * the build had in fact finished its work and was ready to report.
 *
 * With the order below the same interruption took **52 seconds** and the run was
 * recorded `PASSED`.
 *
 * ## Why it is a module and not a closure in `index.js`
 *
 * It was a closure, so the property that broke — *the worker stops before the server*
 * — had no test. `index.js` starts a server on import; a test cannot exercise its
 * shutdown. Here every collaborator is injected, so a test can assert the order by
 * recording calls, and the ordering cannot regress silently again.
 */

/**
 * @typedef {object} ShutdownDependencies
 * @property {() => Promise<unknown>} closeNotificationWorker
 * @property {() => Promise<unknown>} closePacketTracerWorker
 * @property {() => Promise<unknown>} closeServer resolves once the server has closed
 * @property {() => Promise<unknown>} disconnectDatabase
 * @property {() => Promise<unknown>} closeRedisClient
 * @property {() => Promise<unknown>} closeRedisConnection
 * @property {{info:Function, warn:Function, error:Function}} logger
 * @property {(code:number) => void} [exit] defaults to `process.exit`
 */

/**
 * Builds the shutdown function.
 *
 * Idempotent: the first call runs the sequence, later calls return immediately. Two
 * signals arriving together — a Ctrl+C and a crash, say — must not run it twice.
 *
 * Never rejects: a step that throws is recorded and the rest still run, because a
 * process that cannot finish shutting down must still exit.
 *
 * @param {ShutdownDependencies} deps
 * @returns {(reason:string, exitCode?:number) => Promise<void>}
 */
export function createShutdown(deps) {
  const {
    closeNotificationWorker,
    closePacketTracerWorker,
    closeServer,
    disconnectDatabase,
    closeRedisClient,
    closeRedisConnection,
    logger,
    exit = (code) => process.exit(code),
  } = deps;

  let started = false;

  const attempt = async (label, run) => {
    try {
      await run();
    } catch (error) {
      // Recorded, not rethrown: a failing step must not strand the process in a
      // half-shut-down state with no exit.
      logger.error(`[Shutdown] ${label} failed`, { message: error?.message });
    }
  };

  return async function shutdown(reason, exitCode = 0) {
    if (started) return;
    started = true;
    logger.info(`[Shutdown] ${reason}`);

    // ## Order matters, and this is the whole point of the module
    //
    // 1. Stop taking new work.
    // 2. Stop the Packet Tracer worker **while the server is still accepting**. The
    //    in-flight build reports to this server; closing it first is what produced
    //    the eleven-minute shutdown described above. The database is still connected
    //    here too, so the verdict it writes lands.
    // 3. Only then give up the server and the connections.
    await attempt('closeNotificationWorker', () => closeNotificationWorker());
    await attempt('closePacketTracerWorker', () => closePacketTracerWorker());

    await Promise.allSettled([
      attempt('closeServer', () => closeServer()),
      attempt('disconnectDatabase', () => disconnectDatabase()),
      attempt('closeRedisClient', () => closeRedisClient()),
      attempt('closeRedisConnection', () => closeRedisConnection()),
    ]);

    logger.info('[Shutdown] complete');
    exit(exitCode);
  };
}

/**
 * The signals that mean "stop", and which of them this platform actually delivers.
 *
 * Registered everywhere, because the set that works is platform-specific and none of
 * them is harmful where it cannot fire. What each one does **here** was measured with
 * `backend/.windows-signals.mjs`, against a Node process that owns its own console —
 * without one, no console event can be delivered at all:
 *
 * | what is done                    | what Node receives | outcome |
 * |---|---|---|
 * | Ctrl+C                          | `SIGINT`           | handler runs, process exits |
 * | Ctrl+Break                      | `SIGBREAK`         | handler runs, process exits |
 * | the console window is closed    | *nothing*          | **the process keeps running** |
 * | `process.kill(pid, 'SIGTERM')`   | *nothing*          | killed outright, no handler |
 *
 * Two consequences worth stating plainly:
 *
 * - On Windows the usable graceful triggers are **`SIGINT` and `SIGBREAK`**. That is
 *   why both are listed; `SIGINT` is what a person pressing Ctrl+C produces, and it is
 *   the trigger a real shutdown was verified with.
 * - **`SIGTERM` never fires on Windows** and **closing the console does not produce
 *   `SIGHUP`**, contrary to what Node's documentation suggests. `SIGHUP` stays in the
 *   list because it is the terminal-hangup signal on POSIX, where it does fire; here
 *   it is registered and unreachable, which is harmless but should not be relied on.
 *
 * @returns {string[]} signal names to register
 */
export const SHUTDOWN_SIGNALS = Object.freeze([
  // POSIX: what a container runtime or a service manager sends. Dead on Windows.
  'SIGTERM',
  // Ctrl+C. Verified to run the handler and shut down cleanly.
  'SIGINT',
  // POSIX terminal hangup. Not produced by closing a Windows console — measured.
  'SIGHUP',
  // Ctrl+Break. Verified, and the second usable trigger on Windows.
  'SIGBREAK',
]);
