import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * U-6 — orphaned `RUNNING` runs are recovered.
 *
 * A run is moved to `RUNNING` by the worker before it spawns a local adapter, and
 * by `claimNextRun` when a watcher takes one. It leaves that state only when a
 * verdict arrives or the *dispatching* worker times out — so if that worker dies,
 * nothing is left to notice and the run stays `RUNNING` forever. The sweep is the
 * only thing that recovers it, and it lives in the API process precisely because
 * the component that would have failed the run is the one that is gone.
 *
 * The properties that matter, in the order they can hurt:
 *
 *   1. a stale run is recovered;
 *   2. a **live** run is not touched (this is the one that destroys real work);
 *   3. terminal states stay terminal;
 *   4. two sweeps at once cannot disagree, because the predicate — not a prior
 *      read — decides;
 *   5. the threshold is always longer than a legitimate run can last.
 */

const mocks = vi.hoisted(() => {
  const calls = [];
  const state = { count: 0, neverDispatchedCount: 0, fail: false };

  return {
    calls,
    state,
    /** Run ids the sweep is told are still being built in this process. */
    liveAdapters: [],
    /** Stands in for this process's `PROCESS_ID`. */
    processId: 'test-host:1:testboot',
    prismaMock: {
      packetTracerTestRun: {
        updateMany: (args) => {
          calls.push({ method: 'updateMany', args });
          // A flag rather than swapping the function, so every call is recorded
          // and one test's failure path cannot blind the next test's assertions.
          if (state.fail) return Promise.reject(new Error('connection lost'));
          // The two predicates are distinguished by the code they write, so a test
          // can drive each path independently instead of both at once.
          if (args.data.errorCode === 'ADAPTER_NEVER_DISPATCHED') {
            return Promise.resolve({ count: state.neverDispatchedCount });
          }
          return Promise.resolve({ count: state.count });
        },
      },
    },
  };
});

vi.mock('../../../core/config/prisma.js', () => ({
  default: mocks.prismaMock,
}));

vi.mock('../../../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

// The sweep imports `adapter-dispatch` for the dispatch timeout, the live-adapter
// registry and this process's identity; the module itself is not under test here.
vi.mock('../services/adapter-dispatch.js', () => ({
  DEFAULT_DISPATCH_TIMEOUT_MS: 360_000,
  // Default: nothing is being built, so the sweep sees an empty exclusion list and
  // the predicate keeps exactly two keys.
  listLiveAdapters: () => mocks.liveAdapters,
  PROCESS_ID: mocks.processId,
  readDispatchConfig: () => ({
    mode: 'local',
    entry: null,
    timeoutMs: 360_000,
  }),
}));

const {
  DEFAULT_SWEEP_INTERVAL_MS,
  NEVER_DISPATCHED_GRACE_MS,
  STALE_TIMEOUT_MULTIPLIER,
  STALE_DIAGNOSTIC,
  orphanStaleAfterMs,
  startPacketTracerOrphanSweep,
  sweepOrphanedRuns,
} = await import('../services/orphan-sweep.js');

const { calls, state } = mocks;
/** The long-threshold write, ignoring the never-dispatched one that precedes it. */
const staleUpdate = () =>
  calls.filter((c) => c.args?.data?.errorCode === 'ADAPTER_ORPHANED').at(-1)
    ?.args;

/** The fast-path write, which only ever touches runs this process claimed. */
const neverDispatchedUpdate = () =>
  calls
    .filter((c) => c.args?.data?.errorCode === 'ADAPTER_NEVER_DISPATCHED')
    .at(-1)?.args;

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  state.count = 0;
  state.neverDispatchedCount = 0;
  state.fail = false;
  mocks.liveAdapters = [];
});

describe('the stale threshold', () => {
  it('is a multiple of the dispatch timeout, never shorter than it', () => {
    // A legitimate local run is RUNNING for as long as the adapter takes, bounded
    // by the dispatch timeout. Sweeping at or below that would race the worker.
    const staleAfter = orphanStaleAfterMs({});

    expect(staleAfter).toBe(360_000 * STALE_TIMEOUT_MULTIPLIER);
    expect(staleAfter).toBeGreaterThan(360_000);
  });

  it('honours an explicit override', () => {
    expect(orphanStaleAfterMs({ PACKET_TRACER_ORPHAN_STALE_MS: '60000' })).toBe(
      60_000,
    );
  });

  it('ignores an unusable override rather than disabling the sweep', () => {
    for (const value of ['0', '-1', 'soon', '']) {
      expect(orphanStaleAfterMs({ PACKET_TRACER_ORPHAN_STALE_MS: value })).toBe(
        360_000 * STALE_TIMEOUT_MULTIPLIER,
      );
    }
  });
});

describe('failStaleRuns', () => {
  it('transitions only RUNNING rows older than the cutoff, in one statement', async () => {
    state.count = 2;
    const staleAfterMs = 60_000;
    const before = Date.now();

    const recovered = await sweepOrphanedRuns({ staleAfterMs });

    expect(recovered).toBe(2);
    const { where, data } = staleUpdate();

    // The status is in the predicate, which is what makes this a compare-and-swap
    // over the set: a run that became terminal a moment ago no longer matches.
    expect(where.status).toBe('RUNNING');
    expect(where.startedAt.lt).toBeInstanceOf(Date);

    // The cutoff is in the past by (at least) the threshold.
    const cutoff = where.startedAt.lt.getTime();
    expect(cutoff).toBeLessThanOrEqual(before - staleAfterMs + 50);
    expect(cutoff).toBeGreaterThan(before - staleAfterMs - 5_000);

    expect(data.status).toBe('ERROR');
    expect(data.errorCode).toBe('ADAPTER_ORPHANED');
    expect(data.finishedAt).toBeInstanceOf(Date);
    // The message is a fixed sentence: no path, no host, no adapter text.
    expect(data.errorMessage).not.toMatch(/[\\/]|C:/);
  });

  it('is a single statement per predicate, so two concurrent sweeps cannot both act on one row', async () => {
    await Promise.all([
      sweepOrphanedRuns({ staleAfterMs: 60_000 }),
      sweepOrphanedRuns({ staleAfterMs: 60_000 }),
    ]);

    // Two statements, each carrying its own predicate — no read-then-write. Two
    // sweeps issuing one updateMany each is safe; two sweeps reading a row and
    // then writing it would not be.
    expect(calls).toHaveLength(4);
    // Each predicate appears once per sweep, and they are the two named ones.
    expect(calls.map((c) => c.args.data.errorCode).sort()).toEqual([
      'ADAPTER_NEVER_DISPATCHED',
      'ADAPTER_NEVER_DISPATCHED',
      'ADAPTER_ORPHANED',
      'ADAPTER_ORPHANED',
    ]);
    for (const call of calls) {
      expect(call.args.where.status).toBe('RUNNING');
      expect(call.args.data.status).toBe('ERROR');
    }
  });

  it('is idempotent: a second sweep over the same set changes nothing', async () => {
    state.count = 1;
    expect(await sweepOrphanedRuns({ staleAfterMs: 60_000 })).toBe(1);

    // The row is no longer RUNNING, so the predicate excludes it.
    state.count = 0;
    expect(await sweepOrphanedRuns({ staleAfterMs: 60_000 })).toBe(0);
  });

  it('never filters by anything that could touch a terminal row', async () => {
    await sweepOrphanedRuns({ staleAfterMs: 60_000 });

    const { where } = staleUpdate();
    // Exactly one status, named. A terminal row cannot match it, so "terminal
    // states remain terminal" is a property of the statement, not of a check
    // someone has to remember to write.
    expect(Object.keys(where).sort()).toEqual(['startedAt', 'status']);
  });

  it('reports zero rather than throwing when the database refuses', async () => {
    state.fail = true;

    await expect(sweepOrphanedRuns({ staleAfterMs: 60_000 })).resolves.toBe(0);

    state.fail = false;
  });
});

describe('startPacketTracerOrphanSweep', () => {
  it('sweeps once immediately, so a run orphaned by the previous process is recovered at boot', async () => {
    const timer = startPacketTracerOrphanSweep({ intervalMs: 60_000 });
    timer.unref?.();
    clearInterval(timer);

    // The boot pass is fire-and-forget by design (a boot must not await a
    // database round trip), so it is awaited here rather than observed
    // synchronously.
    await vi.waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(1));
  });

  it('does not hold the process open, and uses a minutes-scale interval', () => {
    const timer = startPacketTracerOrphanSweep({ intervalMs: 60_000 });
    clearInterval(timer);

    // Ten seconds would be a polling loop against an indexed status column for no
    // benefit: nothing is waiting on a sweep.
    expect(DEFAULT_SWEEP_INTERVAL_MS).toBeGreaterThanOrEqual(60_000);
  });
});

describe('sweep diagnostics do not overclaim', () => {
  /**
   * The sweep knows exactly one thing: the run outlived every legitimate duration.
   * It does not know whether an adapter was dispatched, whether one is still alive,
   * or why nothing reported — the schema has no durable dispatch record, `attempts`
   * counts claims (which happen before the spawn), and a workspace directory exists
   * before the driver writes anything.
   *
   * These tests exist so a future change cannot quietly promote that absence of
   * evidence into a cause. A wrong label here is not cosmetic: it decides whether
   * someone goes looking for an orphaned Packet Tracer process.
   */

  it('reports the bucket it can prove and names the evidence it does not have', async () => {
    state.count = 2;

    await sweepOrphanedRuns({ staleAfterMs: 60_000 });

    const { logger } = await import('../../../core/utils/logger.js');
    const diagnostic = logger.warn.mock.calls.at(-1);

    expect(diagnostic[0]).toBe('[PacketTracer] Recovered stale runs');
    expect(diagnostic[1]).toMatchObject({
      recovered: 2,
      staleAfterSeconds: 60,
      classification: 'CLAIMED_DISPATCH_UNVERIFIED',
      dispatchEvidence: 'NOT_DURABLE',
      adapterLiveness: 'NOT_DETERMINABLE_FROM_DATABASE',
      errorCode: 'ADAPTER_ORPHANED',
    });
  });

  it('exports those values, so the log line and the constant cannot drift apart', () => {
    expect(STALE_DIAGNOSTIC.classification).toBe('CLAIMED_DISPATCH_UNVERIFIED');
    expect(STALE_DIAGNOSTIC.dispatchEvidence).toBe('NOT_DURABLE');
    expect(STALE_DIAGNOSTIC.adapterLiveness).toBe(
      'NOT_DETERMINABLE_FROM_DATABASE',
    );
  });

  it('does not tell the teacher a cause the sweep never established', async () => {
    state.count = 1;

    await sweepOrphanedRuns({ staleAfterMs: 60_000 });

    const { where, data } = staleUpdate();
    expect(where.status).toBe('RUNNING');
    // The sweep knows the run outlived every legitimate duration and nothing more.
    // "Packet Tracer stopped responding" claimed a cause on no evidence.
    expect(data.errorMessage).not.toMatch(/stopped responding/i);
    expect(data.errorMessage).toMatch(/stopped before it returned a result/i);
  });

  it('excludes a run this process is still building from the orphan predicate', async () => {
    mocks.liveAdapters = ['run-being-built'];
    state.count = 1;

    await sweepOrphanedRuns({ staleAfterMs: 60_000 });

    const { where } = staleUpdate();
    // A live adapter is not an orphan, whatever the clock says. The exclusion is part
    // of the same single statement, so there is no read-then-write window.
    expect(where.id).toEqual({ notIn: ['run-being-built'] });
    expect(where.status).toBe('RUNNING');
  });

  it('omits the exclusion entirely when nothing is being built', async () => {
    state.count = 1;

    await sweepOrphanedRuns({ staleAfterMs: 60_000 });

    // `NOT IN ()` is not a predicate anyone means to write; the key is absent.
    const { where } = staleUpdate();
    expect(Object.keys(where).sort()).toEqual(['startedAt', 'status']);
  });

  it('recovers a never-dispatched run only for the process that claimed it', async () => {
    state.neverDispatchedCount = 1;

    await sweepOrphanedRuns({ staleAfterMs: 60_000 });

    const { where, data } = neverDispatchedUpdate();
    // The owner check is what makes the short threshold safe: it proves this
    // process's registry of live children is the authoritative answer for the run.
    expect(where.leaseOwner).toBe(mocks.processId);
    expect(where.dispatchStartedAt).toBeNull();
    expect(where.status).toBe('RUNNING');
    expect(data.errorCode).toBe('ADAPTER_NEVER_DISPATCHED');
    // And the never-dispatched predicate must NOT carry the lease check the long
    // one uses, or a run claimed elsewhere would be left forever.
    expect(staleUpdate().where.leaseOwner).toBeUndefined();
  });

  it('returns the sum of both paths, so the caller sees every recovery', async () => {
    state.count = 2;
    state.neverDispatchedCount = 3;

    await expect(sweepOrphanedRuns({ staleAfterMs: 60_000 })).resolves.toBe(5);
  });

  it('uses a short grace for the never-dispatched path and the long threshold beyond it', async () => {
    state.count = 1;
    state.neverDispatchedCount = 1;
    const before = Date.now();

    await sweepOrphanedRuns({ staleAfterMs: 600_000 });

    const fast = neverDispatchedUpdate().where.startedAt.lt.getTime();
    const slow = staleUpdate().where.startedAt.lt.getTime();
    // The fast path must be strictly more aggressive, or it buys nothing...
    expect(fast).toBeGreaterThan(slow);
    // ...while still being far longer than the millisecond gap between the claim and
    // the spawn, which is the only window where a null means nothing.
    expect(before - fast).toBeGreaterThanOrEqual(
      NEVER_DISPATCHED_GRACE_MS - 50,
    );
  });

  it('keeps the classification on a failed sweep, where nothing else is recorded', async () => {
    state.fail = true;

    await expect(sweepOrphanedRuns({ staleAfterMs: 60_000 })).resolves.toBe(0);
    state.fail = false;

    const { logger } = await import('../../../core/utils/logger.js');
    const diagnostic = logger.error.mock.calls.at(-1);
    expect(diagnostic[0]).toBe('[PacketTracer] Orphan sweep failed');
    expect(diagnostic[1]).toMatchObject({
      classification: 'CLAIMED_DISPATCH_UNVERIFIED',
      dispatchEvidence: 'NOT_DURABLE',
    });
  });
});
