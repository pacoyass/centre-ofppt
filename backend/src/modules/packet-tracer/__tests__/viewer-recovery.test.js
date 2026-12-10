import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Recovery of exam viewer expiries across a backend restart.
 *
 * The whole reason `packet_tracer_viewers` exists: a viewer is deliberately outside the
 * adapter supervisor's job so it can outlive the run, which means it also outlives **this
 * process** — nodemon's next file save is enough. The countdown cannot live in memory, so
 * it lives in a row and this pass finishes it.
 *
 * Everything is injected — the store, the liveness probe, the image probe — because the
 * decisions here are the thing under test, and the consequences are processes.
 */

const loggerMock = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
}));

vi.mock('../../../core/utils/logger.js', () => ({ logger: loggerMock }));

const viewerMocks = vi.hoisted(() => ({
  adoptRecoveredViewer: vi.fn(),
  closeExamViewer: vi.fn(),
  trackViewerForClosure: vi.fn(),
}));

vi.mock('../services/exam-viewer.js', () => ({
  adoptRecoveredViewer: viewerMocks.adoptRecoveredViewer,
  closeExamViewer: viewerMocks.closeExamViewer,
  trackViewerForClosure: viewerMocks.trackViewerForClosure,
}));

vi.mock('../services/adapter-dispatch.js', () => ({
  PROCESS_ID: 'host:1234:abcd1234',
}));

const { decideViewerRecovery, recoverViewerExpiries } = await import(
  '../services/viewer-recovery.js'
);

const NOW = Date.parse('2026-12-10T16:00:00.000Z');

/** A row as recovery reads it. */
function row(overrides = {}) {
  return {
    id: 'viewer-1',
    testRunId: 'run-1',
    versionId: 'version-1',
    viewerPid: 4242,
    processImageName: 'PacketTracer',
    processStartedAt: new Date('2026-12-10T15:50:00.000Z'),
    artifactSha256: 'a'.repeat(64),
    visibleAt: new Date('2026-12-10T15:50:30.000Z'),
    expiresAt: new Date('2026-12-10T15:51:30.000Z'),
    durationMs: 60_000,
    status: 'ACTIVE',
    ownerInstance: null,
    ...overrides,
  };
}

/** A store double that records what recovery did to it. */
function fakeStore(rows) {
  const calls = { claim: [], close: [] };
  return {
    calls,
    findActive: vi.fn(async () => rows),
    claim: vi.fn(async (target, owner) => {
      calls.claim.push({ id: target.id, owner });
      return true;
    }),
    close: vi.fn(async (runId, outcome) => {
      calls.close.push({ runId, ...outcome });
      return true;
    }),
  };
}

const runRecovery = (store, extra = {}) =>
  recoverViewerExpiries({
    now: NOW,
    store,
    ownerInstance: 'host:9999:ffff',
    aliveImpl: async () => true,
    imageNameImpl: async () => 'PacketTracer',
    startTimeImpl: async () => new Date('2026-12-10T15:50:00.000Z'),
    ...extra,
  });

beforeEach(() => {
  vi.clearAllMocks();
  viewerMocks.trackViewerForClosure.mockReturnValue(true);
  viewerMocks.closeExamViewer.mockResolvedValue({
    closed: true,
    reason: 'terminated',
  });
  viewerMocks.adoptRecoveredViewer.mockResolvedValue({
    adopted: true,
    reason: 'resumed',
    remainingMs: 1000,
  });
});

describe('decideViewerRecovery — the decision, before anything is touched', () => {
  it('closes a row whose deadline has passed', () => {
    // Noon deadline, one o'clock now.
    expect(
      decideViewerRecovery({
        row: row(),
        now: NOW,
        alive: true,
        imageName: 'PacketTracer',
        liveStartedAt: new Date('2026-12-10T15:50:00.000Z'),
        isSameInstance: false,
      }),
    ).toBe('close');
  });

  it('resumes a row whose deadline is still ahead', () => {
    expect(
      decideViewerRecovery({
        row: row({ expiresAt: new Date(NOW + 30_000) }),
        now: NOW,
        alive: true,
        imageName: 'PacketTracer',
        liveStartedAt: new Date('2026-12-10T15:50:00.000Z'),
        isSameInstance: false,
      }),
    ).toBe('resume');
  });

  it('closes a row whose process is gone', () => {
    expect(
      decideViewerRecovery({
        row: row(),
        now: NOW,
        alive: false,
        imageName: null,
        liveStartedAt: new Date('2026-12-10T15:50:00.000Z'),
        isSameInstance: false,
      }),
    ).toBe('close-gone');
  });

  it('reconciles when the pid now belongs to another program', () => {
    // The safety property: a pid alone is never enough, so a recycled one is recorded for
    // a person rather than terminated.
    expect(
      decideViewerRecovery({
        row: row(),
        now: NOW,
        alive: true,
        imageName: 'chrome',
        liveStartedAt: new Date('2026-12-10T15:50:00.000Z'),
        isSameInstance: false,
      }),
    ).toBe('reconcile');
  });

  it('reconciles when the row carries no start instant', () => {
    // Without it the pid cannot be proven to describe this process — the legacy shape.
    expect(
      decideViewerRecovery({
        row: row({ processStartedAt: null }),
        now: NOW,
        alive: true,
        imageName: 'PacketTracer',
        liveStartedAt: new Date('2026-12-10T15:50:00.000Z'),
        isSameInstance: false,
      }),
    ).toBe('reconcile');
  });

  it('reconciles when the live start instant differs from the recorded one', () => {
    // The reuse case the image name cannot catch: the pid survived, the process did not.
    // Ten minutes apart is far outside the tolerance, so this is a different program.
    expect(
      decideViewerRecovery({
        row: row(),
        now: NOW,
        alive: true,
        imageName: 'PacketTracer',
        liveStartedAt: new Date('2026-12-10T15:59:00.000Z'),
        isSameInstance: false,
      }),
    ).toBe('reconcile');
  });

  it('tolerates the sub-second rounding a timestamp round-trip introduces', () => {
    // PostgreSQL keeps milliseconds and the operating system rounds its own instant, so an
    // exact comparison would refuse valid rows and never close anything.
    expect(
      decideViewerRecovery({
        row: row(),
        now: NOW,
        alive: true,
        imageName: 'PacketTracer',
        liveStartedAt: new Date(
          new Date('2026-12-10T15:50:00.000Z').getTime() + 400,
        ),
        isSameInstance: false,
      }),
    ).toBe('close');
  });

  it('reconciles when the live start instant cannot be read', () => {
    expect(
      decideViewerRecovery({
        row: row(),
        now: NOW,
        alive: true,
        imageName: 'PacketTracer',
        liveStartedAt: null,
        isSameInstance: false,
      }),
    ).toBe('reconcile');
  });

  it('skips a row this same instance already owns', () => {
    // Its own timer is armed; acting again would double up.
    expect(
      decideViewerRecovery({
        row: row(),
        now: NOW,
        alive: true,
        imageName: 'PacketTracer',
        liveStartedAt: new Date('2026-12-10T15:50:00.000Z'),
        isSameInstance: true,
      }),
    ).toBe('skip');
  });
});

describe('recoverViewerExpiries — restart before expiry', () => {
  it('resumes for the remaining time only, never a fresh duration', async () => {
    const expiresAt = new Date(NOW + 20_000);
    const store = fakeStore([row({ expiresAt })]);

    const summary = await runRecovery(store);

    expect(summary.resumed).toBe(1);
    // The exact deadline is handed over; the viewer module computes the remainder, so a
    // window with 20 s left gets 20 s.
    expect(viewerMocks.adoptRecoveredViewer).toHaveBeenCalledWith(
      expect.objectContaining({
        pid: 4242,
        runId: 'run-1',
        expiresAt,
      }),
    );
    expect(viewerMocks.closeExamViewer).not.toHaveBeenCalled();
  });

  it('claims the row before resuming, so two instances cannot both arm it', async () => {
    const store = fakeStore([row({ expiresAt: new Date(NOW + 20_000) })]);

    await runRecovery(store);

    expect(store.calls.claim).toEqual([
      { id: 'viewer-1', owner: 'host:9999:ffff' },
    ]);
  });

  it('releases the claim when the viewer module refuses to resume', async () => {
    // Almost always "a newer window is already tracked" — the row must stay available for
    // a later pass rather than being silently abandoned.
    const store = fakeStore([row({ expiresAt: new Date(NOW + 20_000) })]);
    viewerMocks.adoptRecoveredViewer.mockResolvedValue({
      adopted: false,
      reason: 'already-tracking',
    });

    const summary = await runRecovery(store);

    expect(summary.skipped).toBe(1);
    // The last claim is the release: owner handed back as null.
    expect(store.calls.claim.at(-1)).toEqual({ id: 'viewer-1', owner: null });
  });
});

describe('recoverViewerExpiries — restart after expiry', () => {
  it('closes the overdue window through the same gated path', async () => {
    const store = fakeStore([row()]);

    const summary = await runRecovery(store);

    expect(summary.closed).toBe(1);
    // The pid is handed to the viewer module first: the close path only acts on what it
    // tracks, and every kill there is gated on the image name.
    expect(viewerMocks.trackViewerForClosure).toHaveBeenCalledWith({
      pid: 4242,
      runId: 'run-1',
    });
    expect(viewerMocks.closeExamViewer).toHaveBeenCalledWith(
      expect.objectContaining({ closedReason: 'expired', store }),
    );
  });

  it('reconciles instead of closing when the image does not match', async () => {
    const store = fakeStore([row()]);

    const summary = await runRecovery(store, {
      imageNameImpl: async () => 'chrome',
    });

    expect(summary.reconciled).toBe(1);
    expect(store.calls.close.at(-1)).toMatchObject({
      runId: 'run-1',
      status: 'RECONCILE',
      reason: 'not-packet-tracer',
    });
    // Nothing was handed to the close path, so nothing could be signalled.
    expect(viewerMocks.trackViewerForClosure).not.toHaveBeenCalled();
    expect(viewerMocks.closeExamViewer).not.toHaveBeenCalled();
  });

  it('marks a viewer whose process already exited as gone', async () => {
    const store = fakeStore([row()]);

    const summary = await runRecovery(store, { aliveImpl: async () => false });

    expect(summary.closed).toBe(1);
    expect(store.calls.close.at(-1)).toMatchObject({
      runId: 'run-1',
      reason: 'gone',
    });
    expect(viewerMocks.closeExamViewer).not.toHaveBeenCalled();
  });
});

describe('recoverViewerExpiries — idempotence and concurrency', () => {
  it('does nothing when there are no active rows', async () => {
    const store = fakeStore([]);
    store.findActive.mockResolvedValue([]);

    const summary = await runRecovery(store);

    expect(summary).toEqual({
      scanned: 0,
      closed: 0,
      resumed: 0,
      reconciled: 0,
      skipped: 0,
    });
    expect(store.claim).not.toHaveBeenCalled();
  });

  it('skips a row another instance already claimed', async () => {
    // Two backends, one row: the loser must not arm a second countdown or close twice.
    const store = fakeStore([row()]);
    store.claim.mockResolvedValue(false);

    const summary = await runRecovery(store);

    expect(summary.skipped).toBe(1);
    expect(summary.closed).toBe(0);
    expect(viewerMocks.closeExamViewer).not.toHaveBeenCalled();
    expect(viewerMocks.adoptRecoveredViewer).not.toHaveBeenCalled();
  });

  it('is idempotent: a second pass over the same rows acts the same way, once claimed', async () => {
    const store = fakeStore([row()]);
    await runRecovery(store);
    store.claim.mockResolvedValue(false);
    const second = await runRecovery(store);

    expect(second.closed).toBe(0);
    expect(second.skipped).toBe(1);
  });
});

describe('recoverViewerExpiries — the database is unavailable', () => {
  it('reports nothing and does not throw at startup', async () => {
    // A backend that cannot reach the database still has to boot: the in-memory countdown
    // remains the plan for anything this process opens.
    const store = fakeStore([]);
    store.findActive.mockRejectedValue(new Error('connection refused'));

    const summary = await recoverViewerExpiries({
      now: NOW,
      store,
      ownerInstance: 'host:9999:ffff',
    });

    expect(summary).toEqual({
      scanned: 0,
      closed: 0,
      resumed: 0,
      reconciled: 0,
      skipped: 0,
    });
    expect(loggerMock.warn).toHaveBeenCalledWith(
      '[PacketTracer] Could not read active exam viewers',
      expect.objectContaining({ message: 'connection refused' }),
    );
  });

  it('keeps going when a single claim fails', async () => {
    const store = fakeStore([
      row({ id: 'viewer-1' }),
      row({ id: 'viewer-2', testRunId: 'run-2' }),
    ]);
    store.claim.mockRejectedValueOnce(new Error('deadlock'));

    const summary = await runRecovery(store);

    // The first row is lost for this pass, the second is still handled.
    expect(summary.scanned).toBe(2);
    expect(summary.closed).toBe(1);
  });
});
