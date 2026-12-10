#!/usr/bin/env node
/**
 * The polling half of the adapter — runs on the machine that has Packet Tracer.
 *
 * ## When to use this instead of the one-shot CLI
 *
 * The backend's worker can only start `index.js` directly when it shares a
 * machine with Packet Tracer. When it does not — a container host, a Linux server,
 * a different VLAN — the backend cannot reach the adapter, because the adapter's
 * machine has no routable address the backend may assume. The direction has to be
 * reversed: this process asks the backend for work.
 *
 * Set `PACKET_TRACER_DISPATCH_MODE=watch` on the backend, run this on the Packet
 * Tracer machine, and the two meet at `POST /api/packet-tracer/runs/claim`.
 *
 * ## What a claim costs
 *
 * Claiming moves a run `QUEUED → RUNNING` atomically on the backend. That is the
 * whole lease: there is no heartbeat and no expiry. A watcher that dies mid-build
 * therefore leaves its run `RUNNING`, and the backend's worker — which is waiting
 * on that run — fails it with `ADAPTER_NO_REPORT` when its dispatch timeout
 * expires. Recovery is the backend's job, not this process's, because the backend
 * is the side that survives.
 *
 * ## One run at a time
 *
 * `index.js`'s driver manipulates a single Packet Tracer window through UI
 * Automation, so concurrency here is a correctness bug, not a tuning knob. Nothing
 * about this process parallelises.
 *
 * ## Usage
 *
 *   PACKET_TRACER_API_URL=https://topos.example \
 *   PACKET_TRACER_ADAPTER_TOKEN=… \
 *   node adapter/watch.js
 */

import { readConfig, runOnce } from './index.js';

/** Idle poll interval. Packet Tracer builds take tens of seconds, so ten is cheap. */
const DEFAULT_INTERVAL_MS = 10_000;

/**
 * Delay after a failed claim request.
 *
 * Longer than the idle interval: the likely cause is the backend or the network,
 * and asking more often does not make either recover. Long enough not to fill a
 * log, short enough that the first teacher after a restart is not kept waiting.
 */
const ERROR_BACKOFF_MS = 30_000;

const log = (message) => process.stderr.write(`[watch] ${message}\n`);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Set by a signal handler; checked between runs, never mid-run. */
let stopping = false;

/**
 * Asks the backend for the next queued run.
 *
 * @param {{apiUrl:string, token:string}} config
 * @returns {Promise<{status:'idle'|'claimed'|'failed', runId:string|null, adapterId?:string|null}>}
 */
async function claim(config) {
  let response;
  try {
    response = await fetch(`${config.apiUrl}/api/packet-tracer/runs/claim`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.token}` },
    });
  } catch (error) {
    log(`claim request failed: ${error.message}`);
    return { status: 'failed', runId: null };
  }

  // `204` is the designed "nothing to do" answer, not an error.
  if (response.status === 204) return { status: 'idle', runId: null };

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    log(`claim rejected: ${response.status} ${body.slice(0, 300)}`);
    return { status: 'failed', runId: null };
  }

  const body = await response.json().catch(() => null);
  const runId = body?.data?.runId;
  if (!runId) {
    log('claim response carried no runId');
    return { status: 'failed', runId: null };
  }

  // Carried through unchanged. The backend minted it with the claim and will only
  // accept a report that returns it, so dropping it here would make every watched
  // run look like a report from a superseded attempt.
  return { status: 'claimed', runId, adapterId: body?.data?.adapterId ?? null };
}

async function main() {
  // Fails before the loop rather than on every iteration: a missing credential is
  // a configuration mistake an operator must fix, and the process exiting with a
  // named error is what makes that visible.
  const config = readConfig();

  const intervalMs =
    Number(process.env.PACKET_TRACER_WATCH_INTERVAL_MS) > 0
      ? Number(process.env.PACKET_TRACER_WATCH_INTERVAL_MS)
      : DEFAULT_INTERVAL_MS;

  log(`watching ${config.apiUrl} every ${intervalMs}ms`);

  for (;;) {
    if (stopping) break;

    const result = await claim(config);

    if (result.status === 'claimed') {
      // `runOnce` never throws for a build failure — it reports one. It can throw
      // only if the report call itself fails, and a single bad run must not take
      // the watcher down with it, so the loop survives either way.
      try {
        const { delivered, verdict } = await runOnce(result.runId, {
          adapterId: result.adapterId,
        });
        log(
          `run ${result.runId}: delivered=${delivered} verdict=${verdict ?? 'none'}`,
        );
      } catch (error) {
        log(`run ${result.runId} threw: ${error.message}`);
      }
      // No sleep after real work: the next teacher should not wait for a tick
      // that only exists to keep an idle process quiet.
      continue;
    }

    await sleep(result.status === 'failed' ? ERROR_BACKOFF_MS : intervalMs);
  }

  log('stopped');
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    // Finish the run in flight. Killing Packet Tracer mid-build would leave the
    // backend with a `RUNNING` run and nothing to attribute it to.
    log(`${signal} received; finishing the current run and exiting`);
    stopping = true;
  });
}

main().catch((error) => {
  log(`fatal: ${error.message}`);
  process.exitCode = 1;
});
