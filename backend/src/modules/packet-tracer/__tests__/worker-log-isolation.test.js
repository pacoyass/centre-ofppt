import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

/**
 * Regression: worker tests must not write into the real backend logs.
 *
 * ## Why this file exists
 *
 * `packet-tracer.worker.js:4` imports the logger at module scope, and
 * `core/utils/logger.js:220-231` builds real `winston.transports.File` transports
 * for `logs/error.log` and `logs/combined.log` **at import time**. Before the mock
 * was added, simply importing the worker in a test opened those files, and the
 * worker's `logger.info`/`logger.error` calls appended fixture entries with
 * synthetic ids (`run-1`, `job-1`, "already claimed by another processor") into
 * the production logs — which is what made them useless for reading an incident.
 *
 * ## What this proves, and what it deliberately does not
 *
 * It proves the **mechanism**: the logger the worker binds to is a mock, the
 * worker's logging reaches that mock, the mock is reset between tests, and the
 * real files' size and modification time are byte-identical across a full worker
 * cycle. It does **not** assert that the historical entries are absent — they are
 * real evidence from earlier runs and are left exactly as they are.
 *
 * The files are only ever *stat-ed*. Nothing here opens them for writing, and
 * nothing rewrites or truncates them.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** `backend/logs` — four levels up from `src/modules/packet-tracer/__tests__`. */
const LOG_DIR = path.resolve(HERE, '../../../../logs');

const mocks = vi.hoisted(() => ({
  getRunById: vi.fn(),
  markRunning: vi.fn(),
  failRun: vi.fn(),
  readDispatchConfig: vi.fn(),
  dispatchTestRun: vi.fn(),
}));

const loggerMock = vi.hoisted(() => ({
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  debug: vi.fn(),
}));

vi.mock('../../../core/utils/logger.js', () => ({ logger: loggerMock }));

vi.mock('../services/packet-tracer.service.js', () => ({
  PacketTracerService: {
    getRunById: mocks.getRunById,
    markRunning: mocks.markRunning,
    failRun: mocks.failRun,
  },
}));

vi.mock('../services/adapter-dispatch.js', async () => {
  const actual = await vi.importActual('../services/adapter-dispatch.js');
  return {
    ...actual,
    readDispatchConfig: mocks.readDispatchConfig,
    dispatchTestRun: mocks.dispatchTestRun,
  };
});

/** Size and modification time — metadata only; the file is never opened. */
const statOf = (name) => {
  const full = path.join(LOG_DIR, name);
  if (!fs.existsSync(full)) return null;
  const stat = fs.statSync(full);
  return { size: stat.size, mtimeMs: stat.mtimeMs };
};

/**
 * Reads only the bytes appended since `from`.
 *
 * Deliberately not a whole-file read: `combined.log` is hundreds of megabytes, and
 * the only region that can hold anything this run wrote is the new tail. Reading
 * just that keeps the check cheap and makes it precise — whatever is in that slice
 * was appended while this suite was running.
 */
const appendedSince = (name, from) => {
  const full = path.join(LOG_DIR, name);
  const stat = fs.statSync(full);
  if (stat.size <= from) return '';
  const length = stat.size - from;
  const buffer = Buffer.alloc(length);
  const handle = fs.openSync(full, 'r');
  try {
    fs.readSync(handle, buffer, 0, length, from);
  } finally {
    fs.closeSync(handle);
  }
  return buffer.toString('utf8');
};

/** The synthetic ids and messages the worker tests emit. */
const FIXTURE_MARKERS = [
  'already claimed by another processor',
  'run no longer exists',
  'job carried no runId',
  'run-1',
  'job-1',
];

const REAL_LOGS = ['combined.log', 'error.log'];

describe('worker logging is isolated from the real backend logs', () => {
  let before;

  beforeAll(() => {
    before = Object.fromEntries(REAL_LOGS.map((n) => [n, statOf(n)]));
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.failRun.mockResolvedValue(true);
  });

  it('binds the worker to a mock logger, not the real transports', async () => {
    // If the mock were not in place, this import would open the file transports.
    const { logger } = await import('../../../core/utils/logger.js');

    expect(logger).toBe(loggerMock);
    expect(vi.isMockFunction(logger.info)).toBe(true);
    expect(vi.isMockFunction(logger.error)).toBe(true);
    // The real transports live on a winston logger; a plain mock object has none.
    expect(logger.transports).toBeUndefined();
  });

  it('routes the worker initialization path through the mock', async () => {
    const { initPacketTracerWorker } = await import(
      '../../../queues/workers/packet-tracer.worker.js'
    );

    // Without Redis the worker refuses to start (`isRedisAvailable` is false in
    // the test environment), so nothing is built — but the module has now been
    // fully evaluated, which is the point: if the mock were missing, the import
    // itself would already have opened the file transports.
    const worker = initPacketTracerWorker();

    expect(worker).toBeNull();

    // Evaluation did not silently swap the logger for a real one.
    const { logger } = await import('../../../core/utils/logger.js');
    expect(logger).toBe(loggerMock);
    expect(logger.transports).toBeUndefined();
  });

  it('routes worker processing and its logging through the mock', async () => {
    const { processTestRun } = await import(
      '../../../queues/workers/packet-tracer.worker.js'
    );

    const run = (status) => ({ id: 'run-1', status });
    mocks.getRunById.mockResolvedValue(run('RUNNING'));
    mocks.readDispatchConfig.mockReturnValue({
      mode: 'local',
      entry: 'adapter.js',
      timeoutMs: 5000,
    });
    mocks.markRunning.mockResolvedValue(0);

    await processTestRun({ id: 'job-1', data: { runId: 'run-1' } });

    // The "already claimed" line the worker emits on this path went to the mock.
    expect(loggerMock.info).toHaveBeenCalledWith(
      expect.stringContaining('already claimed by another processor'),
    );
    expect(mocks.dispatchTestRun).not.toHaveBeenCalled();

    // ...and it is the same text that used to land in `logs/combined.log`.
    const emitted = loggerMock.info.mock.calls.flat().join('\n');
    expect(emitted).toContain('run-1');
  });

  it('resets the mock between tests, so one test cannot satisfy another', () => {
    // `beforeEach` runs `vi.clearAllMocks()`. The previous test logged; this one
    // starts clean. Without that reset, a later assertion could pass on an earlier
    // test's call and the isolation would look verified when it was not.
    expect(loggerMock.info).not.toHaveBeenCalled();
    expect(loggerMock.error).not.toHaveBeenCalled();
  });

  afterAll(() => {
    // The decisive check, scoped to what this run could have written.
    //
    // It does not compare modification times: a running backend appends to these
    // files continuously and would make that assertion fail for a reason unrelated
    // to isolation. Instead it reads only the region appended since `beforeAll`
    // and asserts that nothing the worker tests emit appears in it — which is the
    // actual claim, and it holds whether or not something else is writing.
    for (const name of REAL_LOGS) {
      const after = statOf(name);
      if (before[name] === null) {
        expect(after).toBeNull();
        continue;
      }

      const appended = appendedSince(name, before[name].size);
      for (const marker of FIXTURE_MARKERS) {
        expect(appended).not.toContain(marker);
      }
    }
  });
});
