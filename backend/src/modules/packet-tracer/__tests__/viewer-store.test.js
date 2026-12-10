import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The durable viewer record.
 *
 * The store is the only place that talks to `packet_tracer_viewers`, so the client is
 * faked here rather than mocked at the module boundary: what is being tested is the shape
 * of the queries — in particular that a claim is a **compare-and-swap** and not a
 * read-then-write, because two instances recovering at once must not both arm a countdown
 * for one window.
 */

const prismaMock = vi.hoisted(() => ({
  upsert: vi.fn(),
  findMany: vi.fn(),
  findUnique: vi.fn(),
  updateMany: vi.fn(),
}));

vi.mock('../../../core/config/prisma.js', () => ({
  default: { packetTracerViewer: prismaMock },
}));

const loggerMock = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
}));

vi.mock('../../../core/utils/logger.js', () => ({ logger: loggerMock }));

const {
  claimViewerRecord,
  closeViewerRecord,
  findActiveViewerRecords,
  findViewerRecord,
  startViewerRecord,
  CLOSED_REASON,
} = await import('../services/viewer-store.js');

const VISIBLE_AT = new Date('2026-12-10T15:50:30.000Z');

const record = (overrides = {}) => ({
  testRunId: 'run-1',
  versionId: 'version-1',
  viewerPid: 4242,
  processImageName: 'PacketTracer',
  processStartedAt: new Date('2026-12-10T15:50:00.000Z'),
  artifactSha256: 'a'.repeat(64),
  visibleAt: VISIBLE_AT,
  durationMs: 60_000,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.upsert.mockResolvedValue({ id: 'viewer-1' });
  prismaMock.updateMany.mockResolvedValue({ count: 1 });
});

describe('startViewerRecord', () => {
  it('derives expiresAt from the visibility moment, and stores it absolutely', async () => {
    await startViewerRecord(record());

    const args = prismaMock.upsert.mock.calls[0][0];

    // Absolute, so recovery compares instead of re-deriving a duration.
    expect(args.create.expiresAt).toEqual(
      new Date(VISIBLE_AT.getTime() + 60_000),
    );
    expect(args.create.visibleAt).toEqual(VISIBLE_AT);
    expect(args.create.durationMs).toBe(60_000);
    expect(args.create.status).toBe('ACTIVE');
  });

  it('upserts on the run, so a re-open replaces rather than duplicates', async () => {
    await startViewerRecord(record({ viewerPid: 5555 }));

    const args = prismaMock.upsert.mock.calls[0][0];

    expect(args.where).toEqual({ testRunId: 'run-1' });
    // The update branch clears any previous closure: this is a new window for the run.
    expect(args.update).toMatchObject({
      viewerPid: 5555,
      status: 'ACTIVE',
      ownerInstance: null,
      closedAt: null,
      closedReason: null,
    });
  });

  it('returns null instead of throwing when the write fails', async () => {
    // A viewer that opens must still be a success; durability is best-effort.
    prismaMock.upsert.mockRejectedValue(new Error('connection refused'));

    const result = await startViewerRecord(record());

    expect(result).toBeNull();
    expect(loggerMock.warn).toHaveBeenCalledWith(
      '[PacketTracer] Could not record the exam viewer expiry',
      expect.objectContaining({
        runId: 'run-1',
        message: 'connection refused',
      }),
    );
  });

  it('stores a null start instant rather than refusing the row', async () => {
    await startViewerRecord(record({ processStartedAt: null }));

    expect(
      prismaMock.upsert.mock.calls[0][0].create.processStartedAt,
    ).toBeNull();
  });
});

describe('claimViewerRecord', () => {
  it('is a compare-and-swap on the values it read', async () => {
    const target = {
      id: 'viewer-1',
      status: 'ACTIVE',
      ownerInstance: null,
      expiresAt: new Date('2026-12-10T15:51:30.000Z'),
    };

    const claimed = await claimViewerRecord(target, 'host:1:aaaa');

    const args = prismaMock.updateMany.mock.calls[0][0];

    // The read values travel as conditions, which is what makes exactly one caller win.
    expect(args.where).toMatchObject({
      id: 'viewer-1',
      status: 'ACTIVE',
      ownerInstance: null,
      expiresAt: target.expiresAt,
    });
    expect(args.data).toEqual({ ownerInstance: 'host:1:aaaa' });
    expect(claimed).toBe(true);
  });

  it('reports a lost claim', async () => {
    prismaMock.updateMany.mockResolvedValue({ count: 0 });

    const claimed = await claimViewerRecord(
      { id: 'viewer-1', status: 'ACTIVE', ownerInstance: 'other' },
      'host:1:aaaa',
    );

    expect(claimed).toBe(false);
  });
});

describe('closeViewerRecord', () => {
  it('only moves an ACTIVE row, so a close cannot reopen a terminal one', async () => {
    await closeViewerRecord('run-1', { reason: CLOSED_REASON.EXPIRED });

    const args = prismaMock.updateMany.mock.calls[0][0];

    expect(args.where).toEqual({ testRunId: 'run-1', status: 'ACTIVE' });
    expect(args.data).toMatchObject({
      status: 'CLOSED',
      closedReason: 'expired',
      // Released, so a later pass can act if the run is ever reopened.
      ownerInstance: null,
    });
    expect(args.data.closedAt).toBeInstanceOf(Date);
  });

  it('can mark a row for reconciliation instead', async () => {
    await closeViewerRecord('run-1', {
      status: 'RECONCILE',
      reason: CLOSED_REASON.NOT_PACKET_TRACER,
    });

    expect(prismaMock.updateMany.mock.calls[0][0].data.status).toBe(
      'RECONCILE',
    );
  });

  it('reports whether it changed anything, so callers stay idempotent', async () => {
    expect(await closeViewerRecord('run-1', { reason: 'expired' })).toBe(true);

    prismaMock.updateMany.mockResolvedValue({ count: 0 });
    expect(await closeViewerRecord('run-1', { reason: 'expired' })).toBe(false);
  });
});

describe('reads', () => {
  it('lists only ACTIVE rows, oldest deadline first', async () => {
    prismaMock.findMany.mockResolvedValue([]);

    await findActiveViewerRecords({ limit: 10 });

    expect(prismaMock.findMany).toHaveBeenCalledWith({
      where: { status: 'ACTIVE' },
      orderBy: { expiresAt: 'asc' },
      take: 10,
    });
  });

  it('finds one row by run', async () => {
    prismaMock.findUnique.mockResolvedValue(null);

    await findViewerRecord('run-1');

    expect(prismaMock.findUnique).toHaveBeenCalledWith({
      where: { testRunId: 'run-1' },
    });
  });
});
