import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Packet Tracer service's decision surface, with `prisma` mocked at the
 * module boundary in the style of the academics suites.
 *
 * What is mocked: the database and the artifact store, because a test that wrote
 * real `.pka` bytes would be testing the filesystem. What is **not** mocked: the
 * domain — `normaliseSpec`, `buildSpecHash`, `decideVerdict` and
 * `authorisePublication` are the real implementations, so the properties under
 * test are the real ones.
 *
 * The properties that matter, and why each is a refusal rather than a warning:
 *
 * 1. a claim is race-safe, so two watchers cannot build one run twice;
 * 2. a run whose definition changed after it was queued cannot pass, or a teacher
 *    could test one exam and publish another;
 * 3. nothing is stored for a run that did not pass, so no future query can find an
 *    artifact attached to a failure;
 * 4. a run that already finished is never rewritten by a late callback.
 */

/**
 * The logger is mocked, for the same reason the worker suite mocks it.
 *
 * `packet-tracer.service.js` imports the logger at module scope, and
 * `core/utils/logger.js:220-231` builds real `winston.transports.File` transports
 * for `logs/error.log` and `logs/combined.log` **at import time**. So loading this
 * suite opened those files, and `assertPublishable` logging
 * `[PacketTracer] Template bytes are missing from the artifact store` with the
 * fixture `templateId: "template-1"` appended a synthetic entry to the real backend
 * log on every run — 182 bytes, to both files, at error level.
 *
 * The entry is identical in shape to a real incident report, which is the problem:
 * a genuine "template bytes are missing" during an investigation would be
 * indistinguishable from these.
 */
const loggerMock = vi.hoisted(() => ({
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  debug: vi.fn(),
}));

vi.mock('../../../core/utils/logger.js', () => ({ logger: loggerMock }));

const mocks = vi.hoisted(() => {
  const calls = [];
  const state = {
    version: null,
    candidate: null,
    claimCount: 1,
    /** Count returned by a terminal transition; 0 models losing the race. */
    terminalCount: 1,
    /** Artifact rows already referencing a key, for the cleanup guard. */
    artifactReferences: 0,
    run: null,
    /** What `packetTracerTemplate.findFirst` answers for a template lookup. */
    templateRow: null,
    /**
     * Values `assessmentVersion.findFirst` answers in order, before falling back to
     * `version`.
     *
     * `updateSetting` reads the version twice — once to establish ownership, once under the
     * lock — and the two must be able to differ, because reading the *locked* value rather
     * than the first one is the behaviour under test.
     */
    versionQueue: [],
  };

  /**
   * The version a read answers: the next queued value, or the standing fixture.
   *
   * Shared by the root client and the transaction client, so a queued pair is consumed in
   * the order the two reads happen.
   */
  const versionRead = () =>
    state.versionQueue.length > 0 ? state.versionQueue.shift() : state.version;

  /**
   * Records a statement.
   *
   * `args` stays the first argument, which is what every existing assertion reads
   * (`call.args.data`, `call.args.where`). `rawArgs` keeps the whole argument list, because a
   * tagged-template call passes the SQL fragments first and the bind parameters after them —
   * and whether the version id travels as a bind parameter rather than inside the statement
   * text is exactly what one test needs to see.
   */
  /**
   * Records a statement.
   *
   * `args` stays the first argument, which is what every existing assertion reads
   * (`call.args.data`, `call.args.where`). `rawArgs` keeps the whole argument list, because a
   * tagged-template call passes the SQL fragments first and the bind parameters after them —
   * and whether the version id travels as a bind parameter rather than inside the statement
   * text is exactly what one test needs to see.
   *
   * `via` says which client issued it, `'root'` or `'tx'`. Without it a write through `tx`
   * and a write through the root client are indistinguishable — both push the same method
   * name — so a test could not tell whether the write was inside the transaction that holds
   * the lock. A mutation proved that gap: moving the write to the root client went
   * undetected until this field existed.
   */
  const record =
    (method, result, via = 'root') =>
    (...allArgs) => {
      calls.push({ method, args: allArgs[0], rawArgs: allArgs, via });
      return Promise.resolve(
        typeof result === 'function' ? result(allArgs[0]) : result,
      );
    };

  /** The version delegate, tagged with the client it belongs to. */
  const versionDelegate = (via) => ({
    findFirst: record('assessmentVersion.findFirst', versionRead, via),
    update: record('assessmentVersion.update', () => state.version, via),
  });

  const runDelegate = {
    findFirst: record('packetTracerTestRun.findFirst', () => state.candidate),
    findUnique: record('packetTracerTestRun.findUnique', () => state.run),
    create: record('packetTracerTestRun.create', (args) => ({
      id: 'run-new',
      ...args.data,
    })),
    update: record('packetTracerTestRun.update', (args) => ({
      id: args.where.id,
      ...args.data,
    })),
    updateMany: record('packetTracerTestRun.updateMany', (args) => {
      // A claim (`QUEUED → RUNNING`) and a terminal transition are both conditional
      // writes; each is driven by its own count so a test can make either lose.
      if (args.data?.status === 'RUNNING') {
        return { count: state.claimCount };
      }
      return { count: state.terminalCount };
    }),
  };

  const artifactDelegate = {
    count: record('packetTracerArtifact.count', () => state.artifactReferences),
    create: record('packetTracerArtifact.create', (args) => ({
      id: 'artifact-1',
      ...args.data,
    })),
  };

  const tx = {
    /**
     * The row lock `updateSetting` takes, following `lockAttempt` in `appeals.service.js`.
     *
     * Recorded like every other statement so a test can assert the order — that it is
     * issued before the kind is read and before anything is written.
     */
    $queryRaw: record('$queryRaw', () => [{ id: 'version-1' }], 'tx'),
    // `updateSetting` re-reads the version and the assessment's kind under the lock, so the
    // transaction client needs the same delegates the root client has.
    assessmentVersion: versionDelegate('tx'),
    packetTracerTemplate: {
      findFirst: record(
        'packetTracerTemplate.findFirst',
        () => state.templateRow,
        'tx',
      ),
    },
    packetTracerTestRun: runDelegate,
    packetTracerArtifact: artifactDelegate,
  };

  const prisma = {
    // A `vi.fn` so a test can make one transaction fail without changing the rest
    // of the suite: `mockRejectedValueOnce` is consumed by the single test that
    // sets it.
    $transaction: vi.fn((fn) => fn(tx)),
    assessmentVersion: {
      ...versionDelegate('root'),
      findUnique: record('assessmentVersion.findUnique', () => state.version),
    },
    packetTracerTemplate: {
      findMany: record('packetTracerTemplate.findMany', () => []),
      findFirst: record(
        'packetTracerTemplate.findFirst',
        () => state.templateRow,
      ),
    },
    packetTracerTestRun: runDelegate,
    // Reached at the root (not only through the transaction) by the artifact
    // reference check that guards cleanup.
    packetTracerArtifact: artifactDelegate,
  };

  return {
    prismaMock: prisma,
    calls,
    state,
    // Controls what `describeDispatchReadiness` answers. Default: the process is
    // configured, so the existing tests exercise their own subject.
    dispatchState: {
      readiness: { ready: true, mode: 'local', code: null, message: null },
    },
  };
});

vi.mock('../services/adapter-dispatch.js', () => ({
  describeDispatchReadiness: () => mocks.dispatchState.readiness,
}));

vi.mock('../../../core/config/prisma.js', () => ({
  default: mocks.prismaMock,
}));

vi.mock('../services/artifact-store.js', () => ({
  artifactExists: vi.fn(),
  computeArtifactDigest: vi.fn(),
  readArtifact: vi.fn(),
  removeArtifact: vi.fn(),
  writeArtifact: vi.fn(),
}));

vi.mock('../../../queues/packet-tracer.queue.js', () => ({
  enqueueTestRun: vi.fn(),
  isPacketTracerQueueReady: vi.fn(),
}));

const { PacketTracerService, currentDefinitionHash } = await import(
  '../services/packet-tracer.service.js'
);
const { artifactExists, computeArtifactDigest, removeArtifact, writeArtifact } =
  await import('../services/artifact-store.js');
const { enqueueTestRun, isPacketTracerQueueReady } = await import(
  '../../../queues/packet-tracer.queue.js'
);

const { calls, state } = mocks;

/** A well-formed lowercase digest. */
const SHA = 'a'.repeat(64);

const callsFor = (method) => calls.filter((call) => call.method === method);

/** A draft version with a template and the minimal usable specification. */
function version(overrides = {}) {
  return {
    id: 'version-1',
    assessmentId: 'assessment-1',
    publishedAt: null,
    packetTracerTemplateId: 'template-1',
    packetTracerSpec: {},
    assessment: { id: 'assessment-1', teacherId: 'teacher-1', type: 'EXAM' },
    packetTracerTemplate: {
      id: 'template-1',
      key: 'mqtt-basic',
      name: 'MQTT Basic',
      sha256: SHA,
      sizeBytes: 174_413,
      storageKey: 'aa/bb/cc.pka',
      packetTracerVersion: '9.0.1.0858',
      assessmentItemCount: 8,
      baselinePercentage: 12.5,
      baselineCountDownMs: 10_000,
      active: true,
    },
    ...overrides,
  };
}

/** The report a fully successful build produces. */
function passingReport(overrides = {}) {
  return {
    schemaVersion: 1,
    adapterError: null,
    packetTracerLaunched: true,
    artifact: { produced: true, sha256: SHA, sizeBytes: 174_413 },
    activity: {
      isActivityFile: true,
      assessmentItemCount: 8,
      answerNetworkPresent: true,
      initialNetworkPresent: true,
      reopenSucceeded: true,
    },
    assessment: { percentageComplete: 12.5 },
    specApplied: {
      devicesAdded: 1,
      linksAdded: 1,
      instructionsApplied: true,
      timerApplied: true,
    },
    diagnostics: { connectivityTestCount: 0, debug: '' },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  state.version = version();
  state.versionQueue = [];
  state.candidate = { id: 'run-1' };
  state.claimCount = 1;
  state.terminalCount = 1;
  state.artifactReferences = 0;
  state.run = null;
  state.templateRow = null;
  mocks.dispatchState.readiness = {
    ready: true,
    mode: 'local',
    code: null,
    message: null,
  };

  artifactExists.mockResolvedValue(true);
  computeArtifactDigest.mockResolvedValue(SHA);
  writeArtifact.mockResolvedValue({
    sha256: SHA,
    sizeBytes: 174_413,
    storageKey: 'aa/bb/cc.pka',
  });
  isPacketTracerQueueReady.mockReturnValue(true);
  enqueueTestRun.mockResolvedValue({ status: 'queued', jobId: 'job-1' });
});

describe('markRunning — the claim count is the answer', () => {
  /**
   * `markRunning` is the worker's claim on a run, and the count it returns is the
   * whole point of it. When the count was discarded, a BullMQ retry or a
   * stalled-job recovery could dispatch a second adapter for a run that was
   * already being built; two adapters drive one Packet Tracer window.
   */
  it('returns 1 when this call took the run', async () => {
    state.claimCount = 1;

    await expect(PacketTracerService.markRunning('run-1')).resolves.toBe(1);
  });

  it('returns 0 when another processor already holds it', async () => {
    state.claimCount = 0;

    await expect(PacketTracerService.markRunning('run-1')).resolves.toBe(0);
  });

  it('keeps the status in the predicate, which is what makes it a claim', async () => {
    // Without `status: 'QUEUED'` in the `where`, this would be a blind write: two
    // processors would both "succeed" and both dispatch.
    await PacketTracerService.markRunning('run-1');

    const [call] = callsFor('packetTracerTestRun.updateMany');
    expect(call.args.where).toEqual({ id: 'run-1', status: 'QUEUED' });
    expect(call.args.data.status).toBe('RUNNING');
    expect(call.args.data.attempts).toEqual({ increment: 1 });
  });
});

describe('claim ownership and dispatch evidence', () => {
  /**
   * `leaseOwner` is what makes the sweep's fast path safe. Without it, a run whose
   * adapter is still alive on a machine this process cannot see would look identical
   * to one that was claimed and never dispatched.
   */

  it('records the claiming process and clears any previous dispatch evidence', async () => {
    await PacketTracerService.markRunning('run-1', {
      leaseOwner: 'host:1:boot',
    });

    const [call] = callsFor('packetTracerTestRun.updateMany');
    expect(call.args.data.leaseOwner).toBe('host:1:boot');
    // A re-claim must not inherit the old claim's proof that a child started.
    expect(call.args.data.dispatchStartedAt).toBeNull();
    expect(call.args.where).toEqual({ id: 'run-1', status: 'QUEUED' });
  });

  it('stamps dispatch evidence only for the process that owns the run', async () => {
    state.terminalCount = 1;
    await PacketTracerService.markDispatched('run-1', {
      leaseOwner: 'host:1:boot',
    });

    const [call] = callsFor('packetTracerTestRun.updateMany');
    expect(call.args.where).toEqual({
      id: 'run-1',
      status: 'RUNNING',
      leaseOwner: 'host:1:boot',
    });
    expect(call.args.data.dispatchStartedAt).toBeInstanceOf(Date);
  });

  it('fails a never-dispatched run only when this process owns it', async () => {
    await PacketTracerService.failNeverDispatchedRuns({
      graceMs: 120_000,
      leaseOwner: 'host:1:boot',
    });

    const [call] = callsFor('packetTracerTestRun.updateMany');
    // Every one of these is load-bearing: the owner proves the live-adapter registry
    // is authoritative, and the null proves no child was recorded.
    expect(call.args.where.status).toBe('RUNNING');
    expect(call.args.where.leaseOwner).toBe('host:1:boot');
    expect(call.args.where.dispatchStartedAt).toBeNull();
    expect(call.args.where.startedAt.lt).toBeInstanceOf(Date);
    expect(call.args.data.status).toBe('ERROR');
    expect(call.args.data.errorCode).toBe('ADAPTER_NEVER_DISPATCHED');
    // Teacher-safe: no path, no host, no process identity.
    expect(call.args.data.errorMessage).not.toMatch(/[\\/]|:|C:/);
    expect(call.args.data.errorMessage).not.toContain('host:1:boot');
  });

  it('keeps a live adapter out of the never-dispatched predicate', async () => {
    await PacketTracerService.failNeverDispatchedRuns({
      graceMs: 120_000,
      leaseOwner: 'host:1:boot',
      excludeRunIds: ['run-building'],
    });

    const [call] = callsFor('packetTracerTestRun.updateMany');
    expect(call.args.where.id).toEqual({ notIn: ['run-building'] });
  });
});

describe('claimNextRun', () => {
  it('answers null when nothing is queued', async () => {
    state.candidate = null;

    await expect(PacketTracerService.claimNextRun()).resolves.toBeNull();
    expect(callsFor('packetTracerTestRun.updateMany')).toHaveLength(0);
  });

  it('claims the oldest queued run and marks it running', async () => {
    state.run = { id: 'run-1', status: 'RUNNING' };

    const claimed = await PacketTracerService.claimNextRun();

    expect(claimed.id).toBe('run-1');
    const [claim] = callsFor('packetTracerTestRun.updateMany');
    expect(claim.args.where).toEqual({ id: 'run-1', status: 'QUEUED' });
    expect(claim.args.data.status).toBe('RUNNING');
    expect(claim.args.data.attempts).toEqual({ increment: 1 });
  });

  it('puts the status in the claim predicate, which is what makes it race-safe', async () => {
    // A read-then-write without `status: 'QUEUED'` in the `where` would hand the
    // same run to two watchers, and two concurrent builds would contend for one
    // version.
    await PacketTracerService.claimNextRun();

    const [claim] = callsFor('packetTracerTestRun.updateMany');
    expect(claim.args.where.status).toBe('QUEUED');
  });

  it('gives up rather than spinning when another watcher keeps winning', async () => {
    state.claimCount = 0;

    await expect(PacketTracerService.claimNextRun()).resolves.toBeNull();
    // Bounded: contention means come back on the next poll, not now.
    expect(callsFor('packetTracerTestRun.updateMany')).toHaveLength(3);
  });

  it('selects the oldest run first, so a queue does not starve', async () => {
    await PacketTracerService.claimNextRun();

    const [read] = callsFor('packetTracerTestRun.findFirst');
    expect(read.args.orderBy).toEqual({ queuedAt: 'asc' });
    expect(read.args.where).toEqual({ status: 'QUEUED' });
  });
});

describe('failRun', () => {
  it('only affects a run that is still active', async () => {
    await PacketTracerService.failRun('run-1', {
      code: 'ADAPTER_TIMEOUT',
      message: 'took too long',
    });

    const [update] = callsFor('packetTracerTestRun.updateMany');
    // A late failure must not overwrite a verdict the adapter already delivered.
    expect(update.args.where).toEqual({
      id: 'run-1',
      status: { in: ['QUEUED', 'RUNNING'] },
    });
    expect(update.args.data).toMatchObject({
      status: 'ERROR',
      errorCode: 'ADAPTER_TIMEOUT',
      errorMessage: 'took too long',
    });
  });

  it('reports whether it actually changed anything', async () => {
    await expect(
      PacketTracerService.failRun('run-1', { code: 'X', message: 'y' }),
    ).resolves.toBe(true);
  });
});

describe('startTest', () => {
  it('refuses a version with no template', async () => {
    state.version = version({
      packetTracerTemplateId: null,
      packetTracerTemplate: null,
    });

    await expect(
      PacketTracerService.startTest({
        teacherId: 'teacher-1',
        assessmentId: 'assessment-1',
        versionId: 'version-1',
      }),
    ).rejects.toThrow(/Select a Packet Tracer template/);
  });

  it('refuses a retired template', async () => {
    state.version = version({
      packetTracerTemplate: {
        ...version().packetTracerTemplate,
        active: false,
      },
    });

    await expect(
      PacketTracerService.startTest({
        teacherId: 'teacher-1',
        assessmentId: 'assessment-1',
        versionId: 'version-1',
      }),
    ).rejects.toThrow(/no longer available/);
  });

  it('refuses a published version', async () => {
    state.version = version({ publishedAt: new Date() });

    await expect(
      PacketTracerService.startTest({
        teacherId: 'teacher-1',
        assessmentId: 'assessment-1',
        versionId: 'version-1',
      }),
    ).rejects.toThrow(/already published/);
  });

  it('refuses when the template bytes are missing from the store', async () => {
    artifactExists.mockResolvedValue(false);

    await expect(
      PacketTracerService.startTest({
        teacherId: 'teacher-1',
        assessmentId: 'assessment-1',
        versionId: 'version-1',
      }),
    ).rejects.toThrow(/unavailable/);
    // Nothing was queued: there is nothing to build against.
    expect(enqueueTestRun).not.toHaveBeenCalled();
  });

  it('refuses when the queue is unavailable instead of leaving a phantom run', async () => {
    isPacketTracerQueueReady.mockReturnValue(false);

    await expect(
      PacketTracerService.startTest({
        teacherId: 'teacher-1',
        assessmentId: 'assessment-1',
        versionId: 'version-1',
      }),
    ).rejects.toThrow(/not available right now/);
  });

  it('supersedes prior active runs before creating the new one', async () => {
    await PacketTracerService.startTest({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      versionId: 'version-1',
    });

    const [supersede, claim] = callsFor('packetTracerTestRun.updateMany');
    expect(supersede.args.where).toEqual({
      versionId: 'version-1',
      status: { in: ['QUEUED', 'RUNNING'] },
    });
    expect(supersede.args.data.status).toBe('SUPERSEDED');
    // The claim from `claimNextRun` is not what ran here.
    expect(claim).toBeUndefined();
    expect(callsFor('packetTracerTestRun.create')).toHaveLength(1);
  });

  it('fails the run by name when the enqueue is refused', async () => {
    enqueueTestRun.mockResolvedValue({ status: 'enqueue_failed', jobId: null });

    await expect(
      PacketTracerService.startTest({
        teacherId: 'teacher-1',
        assessmentId: 'assessment-1',
        versionId: 'version-1',
      }),
    ).rejects.toThrow(/could not be started/);

    const failure = callsFor('packetTracerTestRun.update').at(-1);
    expect(failure.args.data).toMatchObject({
      status: 'ERROR',
      errorCode: 'QUEUE_UNAVAILABLE',
    });
  });

  it('records the job id of the accepted job', async () => {
    await PacketTracerService.startTest({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      versionId: 'version-1',
    });

    const jobWrite = callsFor('packetTracerTestRun.update').find(
      (call) => call.args.data.jobId !== undefined,
    );
    expect(jobWrite.args.data.jobId).toBe('job-1');
  });

  /**
   * The regression the first end-to-end attempt exposed: a run was created,
   * queued, picked up, marked `RUNNING`, and only then did the worker discover
   * that the API origin was unset. The run died with `ADAPTER_NOT_CONFIGURED`
   * after the teacher had waited, and nothing was left to retry.
   *
   * A configuration fault the process can answer immediately must be answered
   * before a row is written.
   */
  it('refuses before creating a run when dispatch is not configured', async () => {
    mocks.dispatchState.readiness = {
      ready: false,
      mode: 'local',
      code: 'ADAPTER_NOT_CONFIGURED',
      message:
        'Packet Tracer automation is not configured on this server. Please contact an administrator.',
    };

    const error = await PacketTracerService.startTest({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      versionId: 'version-1',
    }).catch((thrown) => thrown);

    expect(error.code).toBe('ADAPTER_NOT_CONFIGURED');
    // Nothing was written and nothing was queued: the teacher can be told now,
    // and there is no orphan row to explain later.
    expect(callsFor('packetTracerTestRun.create')).toHaveLength(0);
    expect(callsFor('packetTracerTestRun.updateMany')).toHaveLength(0);
    expect(enqueueTestRun).not.toHaveBeenCalled();
  });

  it('refuses with the dispatch reason rather than a generic message', async () => {
    mocks.dispatchState.readiness = {
      ready: false,
      mode: 'invalid',
      code: 'ADAPTER_MODE_INVALID',
      message:
        'Packet Tracer automation is misconfigured on this server. Please contact an administrator.',
    };

    const error = await PacketTracerService.startTest({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      versionId: 'version-1',
    }).catch((thrown) => thrown);

    expect(error.code).toBe('ADAPTER_MODE_INVALID');
    expect(error.message).toMatch(/misconfigured/);
    expect(callsFor('packetTracerTestRun.create')).toHaveLength(0);
  });

  it('is ready in watch mode without any local dispatch configuration', async () => {
    // `watch` must not be refused for a value this process never needs.
    mocks.dispatchState.readiness = {
      ready: true,
      mode: 'watch',
      code: null,
      message: null,
    };

    await PacketTracerService.startTest({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      versionId: 'version-1',
    });

    expect(callsFor('packetTracerTestRun.create')).toHaveLength(1);
  });
});

/**
 * A `RUNNING` run shaped the way `recordTestResult` reads it.
 *
 * Module scope, not inside one `describe`: both the report tests and the fencing
 * tests need it, and a helper scoped to one block silently disappears from the
 * other — which is a ReferenceError at run time, not a compile error.
 */
const runningRun = (overrides = {}) => ({
  id: 'run-1',
  versionId: 'version-1',
  templateId: 'template-1',
  status: 'RUNNING',
  version: state.version,
  template: {
    id: 'template-1',
    packetTracerVersion: '9.0.1.0858',
    assessmentItemCount: 8,
    baselinePercentage: 12.5,
  },
  ...overrides,
});

describe('recordTestResult', () => {
  it('passes a clean report and stores the artifact', async () => {
    const definition = currentDefinitionHash(state.version);
    state.run = runningRun({ definitionHash: definition.hash });

    const { verdict } = await PacketTracerService.recordTestResult({
      runId: 'run-1',
      report: passingReport(),
      artifactBase64: Buffer.from('fake pka').toString('base64'),
      generatorVersion: 'topos-pt-adapter/1.0.0',
    });

    expect(verdict).toBe('PASSED');
    expect(writeArtifact).toHaveBeenCalledTimes(1);
    expect(callsFor('packetTracerArtifact.create')).toHaveLength(1);
  });

  it('persists the per-check reasoning, so a teacher can see what was compared', async () => {
    const definition = currentDefinitionHash(state.version);
    state.run = runningRun({ definitionHash: definition.hash });

    await PacketTracerService.recordTestResult({
      runId: 'run-1',
      report: passingReport({ assessment: { percentageComplete: 0 } }),
      artifactBase64: Buffer.from('fake pka').toString('base64'),
      generatorVersion: 'topos-pt-adapter/1.0.0',
    });

    const update = callsFor('packetTracerTestRun.updateMany').at(-1);
    expect(Array.isArray(update.args.data.checks)).toBe(true);
    expect(update.args.data.checks).toHaveLength(10);

    const percentage = update.args.data.checks.find(
      (check) => check.id === 'assessmentPercentageMatches',
    );
    // The detail is what makes the failure actionable: 0% against a 12.5%
    // baseline says "your topology no longer satisfies the template", which a
    // bare "failed" does not.
    expect(percentage.passed).toBe(false);
    expect(percentage.detail).toContain('12.5');
    // And no path, host or stack trace reaches a teacher through this field.
    expect(JSON.stringify(update.args.data.checks)).not.toContain('\\\\');
  });

  it('recomputes the digest rather than trusting the adapter', async () => {
    const definition = currentDefinitionHash(state.version);
    state.run = runningRun({ definitionHash: definition.hash });
    // The adapter claims a digest, but different bytes arrive.
    computeArtifactDigest.mockResolvedValue('b'.repeat(64));

    const { verdict } = await PacketTracerService.recordTestResult({
      runId: 'run-1',
      report: passingReport(),
      artifactBase64: Buffer.from('tampered').toString('base64'),
      generatorVersion: 'topos-pt-adapter/1.0.0',
    });

    expect(verdict).toBe('FAILED');
    expect(callsFor('packetTracerArtifact.create')).toHaveLength(0);
  });

  it('downgrades a pass to SUPERSEDED when the exam changed after queuing', async () => {
    state.run = runningRun({ definitionHash: 'a-different-hash' });

    const { verdict } = await PacketTracerService.recordTestResult({
      runId: 'run-1',
      report: passingReport(),
      artifactBase64: Buffer.from('fake pka').toString('base64'),
      generatorVersion: 'topos-pt-adapter/1.0.0',
    });

    // Otherwise a teacher could test one topology, edit it, and publish the edit
    // on the earlier result.
    expect(verdict).toBe('SUPERSEDED');
    expect(callsFor('packetTracerArtifact.create')).toHaveLength(0);
  });

  it('stores nothing when the assessment percentage no longer matches', async () => {
    const definition = currentDefinitionHash(state.version);
    state.run = runningRun({ definitionHash: definition.hash });

    const { verdict } = await PacketTracerService.recordTestResult({
      runId: 'run-1',
      report: passingReport({
        assessment: { percentageComplete: 0 },
      }),
      artifactBase64: Buffer.from('fake pka').toString('base64'),
      generatorVersion: 'topos-pt-adapter/1.0.0',
    });

    expect(verdict).toBe('FAILED');
    expect(callsFor('packetTracerArtifact.create')).toHaveLength(0);

    const update = callsFor('packetTracerTestRun.updateMany').at(-1);
    expect(update.args.data.errorCode).toBe(
      'CHECK_ASSESSMENTPERCENTAGEMATCHES',
    );
  });

  it('leaves a run that already finished untouched', async () => {
    state.run = runningRun({ status: 'PASSED', definitionHash: 'whatever' });

    const { verdict } = await PacketTracerService.recordTestResult({
      runId: 'run-1',
      report: passingReport(),
      artifactBase64: Buffer.from('fake pka').toString('base64'),
      generatorVersion: 'topos-pt-adapter/1.0.0',
    });

    expect(verdict).toBe('PASSED');
    // A duplicate adapter callback must not resurrect a superseded run. The check
    // happens before anything is written, so no row, no artifact row and no bytes.
    expect(writeArtifact).not.toHaveBeenCalled();
    expect(callsFor('packetTracerTestRun.update')).toHaveLength(0);
    expect(callsFor('packetTracerTestRun.updateMany')).toHaveLength(0);
  });

  it('carries the active-state predicate into the terminal write', async () => {
    // Without this the report is a read-then-write: the status check above passes,
    // and the update then overwrites whatever arrived in between.
    const definition = currentDefinitionHash(state.version);
    state.run = runningRun({ definitionHash: definition.hash });

    await PacketTracerService.recordTestResult({
      runId: 'run-1',
      report: passingReport(),
      artifactBase64: Buffer.from('fake pka').toString('base64'),
      generatorVersion: 'topos-pt-adapter/1.0.0',
    });

    const [terminal] = callsFor('packetTracerTestRun.updateMany');
    expect(terminal.args.where.id).toBe('run-1');
    expect(terminal.args.where.status.in).toEqual(['QUEUED', 'RUNNING']);
  });

  it('does not overwrite a run that finished while the report was being recorded', async () => {
    const definition = currentDefinitionHash(state.version);
    state.run = runningRun({ definitionHash: definition.hash });
    // The sweep (or a second report) won the terminal transition first.
    state.terminalCount = 0;

    const { verdict } = await PacketTracerService.recordTestResult({
      runId: 'run-1',
      report: passingReport(),
      artifactBase64: Buffer.from('fake pka').toString('base64'),
      generatorVersion: 'topos-pt-adapter/1.0.0',
    });

    // The answer is what is stored, not what this report would have written.
    expect(verdict).toBe('RUNNING');
    // Losing the race means the artifact row is never created...
    expect(callsFor('packetTracerArtifact.create')).toHaveLength(0);
    // ...and the bytes this call wrote are removed, because no row will cite them.
    expect(removeArtifact).toHaveBeenCalledWith('aa/bb/cc.pka');
  });

  it('keeps bytes another run already references, because the store is content-addressed', async () => {
    const definition = currentDefinitionHash(state.version);
    state.run = runningRun({ definitionHash: definition.hash });
    state.terminalCount = 0;
    // An identical artifact from an earlier run lives at the same key.
    state.artifactReferences = 1;

    await PacketTracerService.recordTestResult({
      runId: 'run-1',
      report: passingReport(),
      artifactBase64: Buffer.from('fake pka').toString('base64'),
      generatorVersion: 'topos-pt-adapter/1.0.0',
    });

    // Deleting here would break a verdict that is already stored and publishable.
    expect(removeArtifact).not.toHaveBeenCalled();
  });

  it('removes the artifact it wrote when the transaction fails outright', async () => {
    const definition = currentDefinitionHash(state.version);
    state.run = runningRun({ definitionHash: definition.hash });

    const failure = new Error('the database is unavailable');
    failure.code = 'P1001';
    mocks.prismaMock.$transaction.mockRejectedValueOnce(failure);

    await expect(
      PacketTracerService.recordTestResult({
        runId: 'run-1',
        report: passingReport(),
        artifactBase64: Buffer.from('fake pka').toString('base64'),
        generatorVersion: 'topos-pt-adapter/1.0.0',
      }),
    ).rejects.toThrow('the database is unavailable');

    // The real error is not replaced by the cleanup, and the bytes are gone.
    expect(removeArtifact).toHaveBeenCalledWith('aa/bb/cc.pka');
  });

  it('answers with the stored verdict when a concurrent report already created the artifact row', async () => {
    const definition = currentDefinitionHash(state.version);
    state.run = runningRun({ definitionHash: definition.hash });

    const conflict = new Error(
      'Unique constraint failed on the fields: (`test_run_id`)',
    );
    conflict.code = 'P2002';
    mocks.prismaMock.$transaction.mockRejectedValueOnce(conflict);

    const { verdict } = await PacketTracerService.recordTestResult({
      runId: 'run-1',
      report: passingReport(),
      artifactBase64: Buffer.from('fake pka').toString('base64'),
      generatorVersion: 'topos-pt-adapter/1.0.0',
    });

    // A duplicate submission is not a server error; it is "already recorded".
    expect(verdict).toBe('RUNNING');
    expect(removeArtifact).toHaveBeenCalledWith('aa/bb/cc.pka');
  });

  it('discards the bytes it wrote for a verdict that stores no artifact', async () => {
    const definition = currentDefinitionHash(state.version);
    state.run = runningRun({ definitionHash: definition.hash });

    // A percentage mismatch fails the run and stores no artifact row, so nothing
    // ever references the bytes. Leaving them grows the store with files no query
    // can reach.
    const { verdict } = await PacketTracerService.recordTestResult({
      runId: 'run-1',
      report: passingReport({ assessment: { percentageComplete: 0 } }),
      artifactBase64: Buffer.from('fake pka').toString('base64'),
      generatorVersion: 'topos-pt-adapter/1.0.0',
    });

    expect(verdict).toBe('FAILED');
    expect(callsFor('packetTracerArtifact.create')).toHaveLength(0);
    expect(removeArtifact).toHaveBeenCalledWith('aa/bb/cc.pka');
  });

  it('keeps the bytes a PASSED verdict actually references', async () => {
    const definition = currentDefinitionHash(state.version);
    state.run = runningRun({ definitionHash: definition.hash });

    const { verdict } = await PacketTracerService.recordTestResult({
      runId: 'run-1',
      report: passingReport(),
      artifactBase64: Buffer.from('fake pka').toString('base64'),
      generatorVersion: 'topos-pt-adapter/1.0.0',
    });

    expect(verdict).toBe('PASSED');
    // The row cites them. Removing them would break the run and the publication
    // gate that re-reads the bytes.
    expect(callsFor('packetTracerArtifact.create')).toHaveLength(1);
    expect(removeArtifact).not.toHaveBeenCalled();
  });
});

describe('report fencing', () => {
  /**
   * A report is only this run's result if it came from the adapter the *current*
   * claim dispatched. Without the token, a late report from an adapter dispatched
   * for an earlier attempt — the run was re-claimed, or a sweep ended it and a new
   * attempt began — would be filed as this run's verdict.
   */

  const reportFor = (adapterId) => {
    const definition = currentDefinitionHash(state.version);
    state.run = runningRun({ definitionHash: definition.hash, adapterId });
    return {
      runId: 'run-1',
      report: passingReport(),
      artifactBase64: Buffer.from('fake pka').toString('base64'),
      generatorVersion: 'topos-pt-adapter/1.0.0',
    };
  };

  it('accepts a report that carries the token this run was claimed under', async () => {
    const { verdict } = await PacketTracerService.recordTestResult({
      ...reportFor('token-current'),
      adapterId: 'token-current',
    });

    expect(verdict).toBe('PASSED');
    expect(callsFor('packetTracerArtifact.create')).toHaveLength(1);
  });

  it('refuses a report whose token is from a superseded attempt', async () => {
    await expect(
      PacketTracerService.recordTestResult({
        ...reportFor('token-current'),
        adapterId: 'token-previous',
      }),
    ).rejects.toMatchObject({ code: 'PACKET_TRACER_STALE_ADAPTER' });

    // Nothing was written: no verdict, no artifact row, and the bytes the report
    // carried are discarded rather than left unreferenced.
    expect(writeArtifact).not.toHaveBeenCalled();
    expect(callsFor('packetTracerArtifact.create')).toHaveLength(0);
    expect(callsFor('packetTracerTestRun.updateMany')).toHaveLength(0);
  });

  it('refuses a report that carries no token at all when the run has one', async () => {
    // An adapter that dropped the token is indistinguishable from a stale one, and
    // guessing in its favour would defeat the check.
    await expect(
      PacketTracerService.recordTestResult(reportFor('token-current')),
    ).rejects.toMatchObject({ code: 'PACKET_TRACER_STALE_ADAPTER' });
  });

  it('accepts a report for a run claimed before the column existed', async () => {
    // Rows in flight across the deploy carry no token. Rejecting them would break
    // every run already building rather than protecting anything.
    const { verdict } = await PacketTracerService.recordTestResult({
      ...reportFor(null),
      adapterId: 'anything-at-all',
    });

    expect(verdict).toBe('PASSED');
  });

  it('ignores the token entirely once the run has finished', async () => {
    // The terminal check comes first, so a late report is answered with the stored
    // verdict rather than an error — the fencing guard is for live runs.
    state.run = runningRun({ status: 'PASSED', adapterId: 'token-current' });

    const { verdict } = await PacketTracerService.recordTestResult({
      runId: 'run-1',
      report: passingReport(),
      generatorVersion: 'topos-pt-adapter/1.0.0',
      adapterId: 'token-previous',
    });

    expect(verdict).toBe('PASSED');
    expect(writeArtifact).not.toHaveBeenCalled();
  });

  it('records the token and counts the claim', async () => {
    await PacketTracerService.markRunning('run-1', {
      leaseOwner: 'host:1:boot',
      adapterId: 'token-minted',
    });

    const [call] = callsFor('packetTracerTestRun.updateMany');
    expect(call.args.data.adapterId).toBe('token-minted');
    expect(call.args.data.generation).toEqual({ increment: 1 });
  });

  it('mints a token for the watcher and stores it with the claim', async () => {
    state.candidate = { id: 'run-1' };
    state.run = runningRun({});

    const claimed = await PacketTracerService.claimNextRun();

    const [call] = callsFor('packetTracerTestRun.updateMany');
    expect(call.args.data.adapterId).toEqual(expect.any(String));
    expect(call.args.data.generation).toEqual({ increment: 1 });
    // Returned as well as stored: the watcher is the only party that can hand it to
    // an adapter running on another machine.
    expect(claimed.adapterId).toBe(call.args.data.adapterId);
  });
});

describe('getTestState — the teacher-facing view (L-2)', () => {
  /**
   * The row a teacher's poll reads. It deliberately carries the fields the
   * adapter's raw report does: `report.diagnostics.debug` is where PowerShell and
   * Packet Tracer output lands, and that text includes local filesystem paths.
   */
  const runRow = () => ({
    id: 'run-1',
    versionId: 'version-1',
    templateId: 'template-1',
    definitionHash: 'a'.repeat(64),
    status: 'FAILED',
    jobId: 'job-secret',
    attempts: 1,
    queuedAt: new Date('2026-12-08T04:00:00Z'),
    startedAt: new Date('2026-12-08T04:00:01Z'),
    finishedAt: new Date('2026-12-08T04:00:30Z'),
    checks: [
      {
        id: 'assessmentPercentageMatches',
        passed: false,
        detail: '0% vs 12.5%',
      },
    ],
    warnings: [{ id: 'timerApplied', detail: 'Timer applied.' }],
    errorCode: 'CHECK_ASSESSMENTPERCENTAGEMATCHES',
    errorMessage: 'Assessment percentage is 0%.',
    artifact: {
      id: 'artifact-1',
      sha256: 'b'.repeat(64),
      sizeBytes: 803328,
      storageKey: 'a5/2d/deadbeef.pka',
      createdAt: new Date('2026-12-08T04:00:30Z'),
    },
    report: {
      schemaVersion: 1,
      artifact: { produced: true, sha256: 'b'.repeat(64), sizeBytes: 803328 },
      diagnostics: {
        debug:
          'launching C:\\Users\\pacoy\\AppData\\Local\\Temp\\topos-pt-abc12345\\runtime.js',
        // The additions from the reopen/UIA work. They are diagnostics, so they
        // are in the same bucket as `debug`: evidence for an investigation, never
        // something a teacher sees.
        lastStep: 'configure-dialog:apps-list',
        uiaNotes: ['apps-list:module-entry :: COMException: HRESULT E_FAIL'],
      },
    },
  });

  it('returns the safe status, verdict context and validation summary', async () => {
    state.candidate = runRow();

    const view = await PacketTracerService.getTestState({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      versionId: 'version-1',
    });

    expect(view.latestRun.status).toBe('FAILED');
    expect(view.latestRun.errorCode).toBe('CHECK_ASSESSMENTPERCENTAGEMATCHES');
    expect(view.latestRun.checks).toHaveLength(1);
    expect(view.latestRun.warnings).toHaveLength(1);
    expect(view.latestRun.artifact).toEqual({
      sizeBytes: 803328,
      createdAt: new Date('2026-12-08T04:00:30Z'),
    });
  });

  it('drops the raw report, so no PowerShell output reaches a teacher', async () => {
    state.candidate = runRow();

    const view = await PacketTracerService.getTestState({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      versionId: 'version-1',
    });

    expect(view.latestRun.report).toBeUndefined();
  });

  it('does not leak the UIA diagnostics into the teacher view', async () => {
    state.candidate = runRow();

    const view = await PacketTracerService.getTestState({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      versionId: 'version-1',
    });

    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain('lastStep');
    expect(serialized).not.toContain('uiaNotes');
    expect(serialized).not.toContain('apps-list:module-entry');
    // ...and nothing else internal rides along either.
    expect(serialized).not.toContain('storageKey');
    expect(serialized).not.toContain('diagnostics');
  });

  it('returns exactly the documented run keys — no more', async () => {
    state.candidate = runRow();

    const view = await PacketTracerService.getTestState({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      versionId: 'version-1',
    });

    // An exact key set, not a blacklist: every column the model gains later is
    // absent until someone adds it here on purpose.
    expect(Object.keys(view.latestRun).sort()).toEqual([
      'artifact',
      'attempts',
      'checks',
      'errorCode',
      'errorMessage',
      'finishedAt',
      'id',
      'queuedAt',
      'startedAt',
      'status',
      'warnings',
    ]);
  });

  it('leaks no local path, storage key, digest or job id in the serialised view', async () => {
    state.candidate = runRow();

    const serialized = JSON.stringify(
      await PacketTracerService.getTestState({
        teacherId: 'teacher-1',
        assessmentId: 'assessment-1',
        versionId: 'version-1',
      }),
    );

    for (const forbidden of [
      'C:\\\\Users',
      'AppData',
      'topos-pt-abc12345',
      'runtime.js',
      'storageKey',
      'a5/2d/deadbeef',
      'job-secret',
      'jobId',
      'b'.repeat(64),
    ]) {
      expect(serialized).not.toContain(forbidden);
    }

    // `definitionHash` *is* returned, deliberately: it is the version's current
    // hash, the UI needs it to say "your test is out of date", and it is derived
    // from the teacher's own specification rather than from anything sensitive.
    // `GET …/packet-tracer/definition` reads it, so removing it would break that
    // contract. It is a hash of the teacher's own input, not a secret.
    expect(JSON.parse(serialized).definitionHash).toBeTruthy();
  });
});

describe('assertPublishable', () => {
  it('does not apply the practical gate to a version with no Packet Tracer part', async () => {
    // "No Packet Tracer part" is *both* fields null. A version holding a spec
    // without a template is a different state and is refused below — see L-1.
    state.version = version({
      packetTracerTemplateId: null,
      packetTracerTemplate: null,
      packetTracerSpec: null,
    });
    calls.length = 0;

    const result = await PacketTracerService.assertPublishable('version-1');

    expect(result).toMatchObject({
      authorised: true,
      reason: 'NO_PACKET_TRACER_PART',
    });
    // `ownedVersion` is not consulted: there is nothing to gate on, and reading
    // runs would be a query whose answer cannot change the outcome.
    expect(callsFor('packetTracerTestRun.findFirst')).toHaveLength(0);
  });

  it('refuses a version that describes a practical exam but has no template (L-1)', async () => {
    // The inconsistent pair `updateSetting` now refuses to create. A row written
    // before that rule existed can still hold it, and publishing it would silently
    // drop the teacher's practical intent because the artifact is built against
    // the template.
    state.version = version({
      packetTracerTemplateId: null,
      packetTracerTemplate: null,
      packetTracerSpec: {
        topology: { devices: [], links: [], removeDevices: [] },
      },
    });
    calls.length = 0;

    const result = await PacketTracerService.assertPublishable('version-1');

    expect(result).toMatchObject({
      authorised: false,
      reason: 'PACKET_TRACER_TEMPLATE_MISSING',
    });
    // Still no run lookup: the inconsistency is decided from the version alone.
    expect(callsFor('packetTracerTestRun.findFirst')).toHaveLength(0);
  });
});

describe('updateSetting — the spec/template invariant (L-1)', () => {
  it('refuses a spec when no template is selected', async () => {
    state.version = version({
      packetTracerTemplateId: null,
      packetTracerTemplate: null,
      packetTracerSpec: null,
    });

    await expect(
      PacketTracerService.updateSetting({
        teacherId: 'teacher-1',
        assessmentId: 'assessment-1',
        versionId: 'version-1',
        spec: { topology: { devices: [], links: [], removeDevices: [] } },
      }),
    ).rejects.toThrow(/Select a Packet Tracer template/);

    // Nothing was written: the refusal happens before the update.
    expect(callsFor('assessmentVersion.update')).toHaveLength(0);
  });

  it('accepts a spec when the version already has a template', async () => {
    await PacketTracerService.updateSetting({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      versionId: 'version-1',
      spec: { topology: { devices: [], links: [], removeDevices: [] } },
    });

    const update = callsFor('assessmentVersion.update').at(-1);
    expect(update.args.data.packetTracerSpec).toBeTruthy();
  });

  it('accepts a template and a spec together in one call', async () => {
    state.version = version({
      packetTracerTemplateId: null,
      packetTracerTemplate: null,
      packetTracerSpec: null,
    });
    state.templateRow = { id: 'template-1' };

    await PacketTracerService.updateSetting({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      versionId: 'version-1',
      templateId: 'template-1',
      spec: { topology: { devices: [], links: [], removeDevices: [] } },
    });

    const update = callsFor('assessmentVersion.update').at(-1);
    expect(update.args.data.packetTracerTemplateId).toBe('template-1');
    expect(update.args.data.packetTracerSpec).toBeTruthy();
  });

  it('clears the spec when the template is removed, so no orphan spec survives', async () => {
    await PacketTracerService.updateSetting({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      versionId: 'version-1',
      templateId: null,
    });

    const update = callsFor('assessmentVersion.update').at(-1);
    expect(update.args.data.packetTracerTemplateId).toBeNull();
    expect(update.args.data.packetTracerSpec).toBeNull();
  });

  it('still allows clearing the spec on its own', async () => {
    await PacketTracerService.updateSetting({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      versionId: 'version-1',
      spec: null,
    });

    const update = callsFor('assessmentVersion.update').at(-1);
    expect(update.args.data.packetTracerSpec).toBeNull();
  });
});

/**
 * The kind guard on `updateSetting`.
 *
 * ## Why this suite exists
 *
 * The wizard shows the Packet Tracer panel only for a practical assessment, but that is a
 * property of one client. The version routes are reachable directly, so until this guard
 * existed a theoretical assessment could be given a template and a specification by anyone
 * who sent the request.
 *
 * ## The two decisions the tests pin
 *
 * **`null` is allowed.** Every assessment written before the kind column existed has none,
 * and the editor asks its teacher rather than inventing one. Until that answer exists, the
 * premise of the refusal — that the assessment is theoretical — has not been established,
 * so refusing would be the guess. The same policy is asserted in
 * `academics/__tests__/question-kind-guard.test.js`, from the other side.
 *
 * **Clearing is allowed.** A theoretical assessment holding a template is reachable: a
 * legacy row that already carried one, answered "THEORETICAL" afterwards. Clearing is the
 * only way out of that state. What is refused is a call that would store a template or a
 * specification — the direction that creates the state.
 */
describe('updateSetting — the kind guard', () => {
  /** A version whose assessment carries the kind under test. */
  const versionOfKind = (kind, overrides = {}) =>
    version({
      assessment: {
        id: 'assessment-1',
        teacherId: 'teacher-1',
        type: 'EXAM',
        kind,
      },
      ...overrides,
    });

  const SPEC = { topology: { devices: [], links: [], removeDevices: [] } };

  const save = (input) =>
    PacketTracerService.updateSetting({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      versionId: 'version-1',
      ...input,
    });

  describe('a theoretical assessment refuses Packet Tracer content', () => {
    it('refuses a template, with the shared error code', async () => {
      state.version = versionOfKind('THEORETICAL');
      state.templateRow = { id: 'template-1' };

      await expect(save({ templateId: 'template-1' })).rejects.toMatchObject({
        statusCode: 409,
        code: 'ASSESSMENT_KIND_MISMATCH',
      });
    });

    it('refuses a specification', async () => {
      state.version = versionOfKind('THEORETICAL');

      await expect(save({ spec: SPEC })).rejects.toMatchObject({
        statusCode: 409,
        code: 'ASSESSMENT_KIND_MISMATCH',
      });
    });

    it('refuses both together, before either is written', async () => {
      state.version = versionOfKind('THEORETICAL');
      state.templateRow = { id: 'template-1' };

      await expect(
        save({ templateId: 'template-1', spec: SPEC }),
      ).rejects.toMatchObject({ code: 'ASSESSMENT_KIND_MISMATCH' });

      // Nothing was written: the guard runs before the first statement that builds `data`.
      expect(callsFor('assessmentVersion.update')).toHaveLength(0);
    });

    it('does not even look the template up', async () => {
      state.version = versionOfKind('THEORETICAL');

      await expect(save({ templateId: 'template-1' })).rejects.toThrow();

      // Reaching the lookup would mean the guard had been placed after work the refusal
      // does not need to have done.
      expect(callsFor('packetTracerTemplate.findFirst')).toHaveLength(0);
    });
  });

  describe('a theoretical assessment can still be cleared', () => {
    it('allows removing the template', async () => {
      // The only way out of a state a legacy row can already be in. Refusing it would make
      // the inconsistency permanent.
      state.version = versionOfKind('THEORETICAL');

      await save({ templateId: null });

      const update = callsFor('assessmentVersion.update').at(-1);
      expect(update.args.data.packetTracerTemplateId).toBeNull();
    });

    it('allows clearing the specification on its own', async () => {
      state.version = versionOfKind('THEORETICAL');

      await save({ spec: null });

      const update = callsFor('assessmentVersion.update').at(-1);
      expect(update.args.data.packetTracerSpec).toBeNull();
    });
  });

  describe('a practical assessment is untouched', () => {
    it('accepts a template', async () => {
      state.version = versionOfKind('PRACTICAL');
      state.templateRow = { id: 'template-1' };

      await save({ templateId: 'template-1' });

      const update = callsFor('assessmentVersion.update').at(-1);
      expect(update.args.data.packetTracerTemplateId).toBe('template-1');
    });

    it('accepts a specification', async () => {
      state.version = versionOfKind('PRACTICAL');

      await save({ spec: SPEC });

      const update = callsFor('assessmentVersion.update').at(-1);
      expect(update.args.data.packetTracerSpec).toBeTruthy();
    });
  });

  describe('a legacy assessment with no kind is accepted', () => {
    /**
     * The same policy as the question guard, read from the same column. The two agree
     * because neither invents an answer.
     */
    it('accepts a template when the kind was never recorded', async () => {
      state.version = versionOfKind(null);
      state.templateRow = { id: 'template-1' };

      await save({ templateId: 'template-1' });

      expect(callsFor('assessmentVersion.update')).toHaveLength(1);
    });

    it('accepts a specification when the kind was never recorded', async () => {
      state.version = versionOfKind(null);

      await save({ spec: SPEC });

      expect(callsFor('assessmentVersion.update')).toHaveLength(1);
    });

    it('accepts it when the column is absent from the row entirely', async () => {
      // The pre-guard fixture: an assessment read before the column existed, or a select
      // that does not project it. Both mean "not answered", and neither is a guess.
      state.version = version();
      state.templateRow = { id: 'template-1' };

      expect(state.version.assessment.kind).toBeUndefined();

      await save({ templateId: 'template-1' });

      expect(callsFor('assessmentVersion.update')).toHaveLength(1);
    });

    it('does not convert the kind while it is there', async () => {
      state.version = versionOfKind(null);
      state.templateRow = { id: 'template-1' };

      await save({ templateId: 'template-1' });

      // Saving a template must not answer the kind question by implication — otherwise a
      // legacy theoretical assessment would silently become practical.
      const writes = calls.filter((call) =>
        call.method.startsWith('assessment.'),
      );
      expect(writes).toEqual([]);
    });
  });

  describe('the existing checks still come first', () => {
    it('answers not-found for a version the teacher does not own', async () => {
      // `loadOwnedVersion` puts ownership in the query, so a foreign row and a missing one
      // answer the same 404 — and the kind is never read, so it cannot leak.
      state.version = null;

      await expect(save({ templateId: 'template-1' })).rejects.toMatchObject({
        statusCode: 404,
      });
    });

    it('still refuses a published version, and says so rather than blaming the kind', async () => {
      state.version = versionOfKind('THEORETICAL', { publishedAt: new Date() });

      await expect(save({ templateId: 'template-1' })).rejects.toThrow(
        /already published/,
      );
    });

    it('still refuses a spec with no template', async () => {
      state.version = versionOfKind('PRACTICAL', {
        packetTracerTemplateId: null,
        packetTracerTemplate: null,
        packetTracerSpec: null,
      });

      await expect(save({ spec: SPEC })).rejects.toMatchObject({
        code: 'PACKET_TRACER_TEMPLATE_REQUIRED',
      });
    });

    it('still refuses a call that supplies neither field', async () => {
      state.version = versionOfKind('PRACTICAL');

      await expect(save({})).rejects.toThrow(/Provide templateId or spec/);
    });
  });
});

/**
 * The row lock, and the order it imposes.
 *
 * ## Why the lock is asserted and not just the refusal
 *
 * The two guards each refuse the wrong kind, and each is straightforward on its own. What
 * neither can do alone is survive the other running at the same time: `updateSetting` reads
 * the kind, `updateAssessment` writes it, and without a shared row lock the read can be
 * stale by the time this method's write lands. The lock is therefore load-bearing, and a
 * test that only checked the refusal would still pass if the lock were quietly dropped —
 * which is exactly what an earlier version of these tests did.
 *
 * ## What can be proved without a database
 *
 * A mocked `tx` cannot prove that two connections serialise; it proves only that the
 * statements are issued, in which order, and with the id as a bind parameter. The
 * serialisation itself is argued from the isolation level and the lock — see the note in the
 * service. The real-Postgres evidence lives in `packet-tracer-lock.integration.test.js`.
 */
describe('updateSetting — the row lock', () => {
  const versionOfKind = (kind) =>
    version({
      assessment: {
        id: 'assessment-1',
        teacherId: 'teacher-1',
        type: 'EXAM',
        kind,
      },
    });

  const SPEC = { topology: { devices: [], links: [], removeDevices: [] } };

  const save = (input) =>
    PacketTracerService.updateSetting({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      versionId: 'version-1',
      ...input,
    });

  const indexOf = (method) => calls.findIndex((call) => call.method === method);

  /** The index of the version read issued by the transaction client — the locked one. */
  const lockedReadIndex = () =>
    calls.findIndex(
      (call) =>
        call.method === 'assessmentVersion.findFirst' && call.via === 'tx',
    );

  beforeEach(() => {
    state.version = versionOfKind('PRACTICAL');
  });

  it('locks the exact version row with FOR UPDATE', async () => {
    await save({ spec: SPEC });

    const locked = callsFor('$queryRaw');
    expect(locked).toHaveLength(1);

    const sql = locked[0].args.join('?');
    expect(sql).toMatch(/SELECT id/);
    expect(sql).toMatch(/FROM assessment_versions/);
    expect(sql).toMatch(/WHERE id = \?/);
    expect(sql).toMatch(/FOR UPDATE/);
  });

  it('passes the version id as a bind parameter, not in the statement text', async () => {
    await save({ spec: SPEC });

    const locked = callsFor('$queryRaw')[0];

    // A tagged-template call hands over the SQL fragments first and the values after, so
    // the id must appear among the values and never inside the fragments.
    expect(locked.rawArgs[1]).toBe('version-1');
    expect(locked.rawArgs[0].join('')).not.toContain('version-1');
  });

  it('takes the lock before it reads the kind', async () => {
    await save({ spec: SPEC });

    // The re-read under the lock is the transaction client's. A lock taken after the read
    // would guard a value that is already stale, so this is the ordering that matters.
    expect(indexOf('$queryRaw')).toBeGreaterThanOrEqual(0);
    expect(lockedReadIndex()).toBeGreaterThan(indexOf('$queryRaw'));
  });

  it('takes the lock before it writes anything', async () => {
    await save({ spec: SPEC });

    expect(indexOf('$queryRaw')).toBeLessThan(
      indexOf('assessmentVersion.update'),
    );
  });

  it('takes the lock before it looks a template up', async () => {
    state.templateRow = { id: 'template-1' };

    await save({ templateId: 'template-1' });

    expect(indexOf('$queryRaw')).toBeLessThan(
      indexOf('packetTracerTemplate.findFirst'),
    );
  });

  it('writes through the transaction client, so the lock spans the write', async () => {
    await save({ spec: SPEC });

    // A write on the root client would take its own lock in its own transaction, after this
    // one had already released — the lock would guard the read and nothing else. This
    // assertion is why the recorder tags each call with its client: without the tag the two
    // are indistinguishable and the mutation that moves the write outside goes unnoticed.
    expect(mocks.prismaMock.$transaction).toHaveBeenCalledTimes(1);

    const writes = calls.filter(
      (call) => call.method === 'assessmentVersion.update',
    );
    expect(writes).toHaveLength(1);
    expect(writes[0].via).toBe('tx');
  });

  it('locks even when it is about to refuse', async () => {
    state.version = versionOfKind('THEORETICAL');

    await expect(save({ templateId: 'template-1' })).rejects.toMatchObject({
      code: 'ASSESSMENT_KIND_MISMATCH',
    });

    // The refusal has to rest on the locked value, or it is the stale read talking.
    expect(callsFor('$queryRaw')).toHaveLength(1);
  });

  it('reads the template from the locked row when judging a spec', async () => {
    // The version as the *first* read saw it has no template; the locked row does. The spec
    // must be judged on what the row holds now — so this passes only if the locked value is
    // the one used. Judging on the first read would raise
    // `PACKET_TRACER_TEMPLATE_REQUIRED` instead.
    state.versionQueue = [
      { ...versionOfKind('PRACTICAL'), packetTracerTemplateId: null },
      { ...versionOfKind('PRACTICAL'), packetTracerTemplateId: 'template-1' },
    ];

    await save({ spec: SPEC });

    const update = callsFor('assessmentVersion.update').at(-1);
    expect(update.args.data.packetTracerSpec).toBeTruthy();
  });

  it('refuses a spec against a locked row that has no template', async () => {
    // The other direction: the first read sees a template, the locked row has none. The
    // locked value wins here too.
    state.versionQueue = [
      { ...versionOfKind('PRACTICAL'), packetTracerTemplateId: 'template-1' },
      { ...versionOfKind('PRACTICAL'), packetTracerTemplateId: null },
    ];

    await expect(save({ spec: SPEC })).rejects.toMatchObject({
      code: 'PACKET_TRACER_TEMPLATE_REQUIRED',
    });
    expect(callsFor('assessmentVersion.update')).toHaveLength(0);
  });

  it('refuses when the kind was answered while it waited for the lock', async () => {
    // Scenario A, at the level a mock can express: the read that opened the call saw
    // `kind = NULL` — the guard would have passed — and the row changed while this call was
    // waiting for the lock. `updateAssessment` committing `THEORETICAL` in that window is
    // exactly the race; the locked read is what turns it into a refusal. Reading the first
    // value instead would store a template against a theoretical assessment.
    state.versionQueue = [
      { ...versionOfKind(null) },
      { ...versionOfKind('THEORETICAL') },
    ];

    await expect(save({ spec: SPEC })).rejects.toMatchObject({
      code: 'ASSESSMENT_KIND_MISMATCH',
    });

    // The lock was taken, so the refusal rests on the value read under it.
    expect(callsFor('$queryRaw')).toHaveLength(1);
    expect(callsFor('assessmentVersion.update')).toHaveLength(0);
  });

  it('accepts when the kind was answered PRACTICAL while it waited', async () => {
    // The other direction of the same window: an assessment answered "practical" in the
    // meantime is one this write agrees with.
    state.versionQueue = [
      { ...versionOfKind(null) },
      { ...versionOfKind('PRACTICAL') },
    ];

    await save({ spec: SPEC });

    expect(callsFor('assessmentVersion.update')).toHaveLength(1);
  });

  it('reports the new state only after the transaction has ended', async () => {
    // `getTestState` reads through the root client. Called inside the transaction it would
    // read the pre-commit row and report the old setting back to the teacher.
    await save({ spec: SPEC });

    const transactionEnd = calls.findIndex(
      (call) => call.method === 'assessmentVersion.update',
    );
    const stateRead = calls.findIndex(
      (call, index) =>
        index > transactionEnd && call.method === 'assessmentVersion.findFirst',
    );

    expect(stateRead).toBeGreaterThan(transactionEnd);
  });
});
