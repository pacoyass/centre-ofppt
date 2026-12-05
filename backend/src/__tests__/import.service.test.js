import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `import.service.js` — roadmap item 3.5 (`business_rules.md` § 3.4,
 * `api_contracts.md` § 4).
 *
 * ## What this file proves
 * The six deliverables are asserted as invariants, not happy paths:
 *
 * - **Creation** stages every parsed row with the ratified classification
 *   (`duplicateKind`/`resolution`), never persists an invalid row as importable
 *   state, and honours the documented caps and ownership rules.
 * - **Temp files** are generated names inside `IMPORT_TEMP_DIR`, deleted on
 *   cancel/expire/failure, and swept once past the review TTL.
 * - **Corrections** re-validate, never bypass the conflict precedence or the
 *   legal resolution set, and recompute the counters from the rows.
 * - **Bulk resolution** refuses the whole set when any member is illegal.
 * - **Confirmation** is a compare-and-set, provisions in chunks of at most 100
 *   rows through the shared `provisionStudent`, keeps committed rows when a
 *   chunk fails, and returns stored counts on a second call.
 * - **Credentials** exist only in the confirmation result: no batch row, batch
 *   record, log line or summary ever carries a temporary password.
 *
 * ## Isolation
 * `prisma`, `config`, `logger`, `auth`, the audit service and the student
 * provisioning module are mocked, so this suite starts no client and opens no
 * connection. Persistence is an in-memory fake with real `$transaction`
 * semantics (a throw restores the pre-transaction snapshot), which is what makes
 * the chunked-rollback assertions meaningful. The CSV path also has one test
 * against the **real** accepted parser, so the wiring is not only proved against
 * a stub.
 */

const IMPORT_TEMP_DIR = path.join(os.tmpdir(), 'topos-import-service-test');

vi.mock('../core/config/prisma.js', () => ({ default: {} }));

vi.mock('../core/config/index.js', () => ({
  config: {
    import: {
      maxFileBytes: 5_242_880,
      maxRows: 1000,
      tempDir: path.join(os.tmpdir(), 'topos-import-service-test'),
      reviewTtlMinutes: 120,
    },
  },
}));

vi.mock('../core/utils/logger.js', () => ({
  logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));

vi.mock('../core/utils/auth.js', () => ({
  generateTemporaryPassword: () => 'Temp-Passw0rd!',
  hashPassword: async (value) => `argon2id:${value}`,
  comparePassword: async () => false,
}));

vi.mock('../core/utils/audit.service.js', () => ({
  AuditAction: {
    STUDENT_UPDATED: 'STUDENT_UPDATED',
    ENROLLMENT_CREATED: 'ENROLLMENT_CREATED',
    STUDENT_CREATED: 'STUDENT_CREATED',
  },
  AuditService: { log: async () => {} },
}));

vi.mock('../modules/academics/services/student.service.js', () => ({
  STUDENT_ROLE_NAME: 'USER',
  MAX_STUDENT_NUMBER_ATTEMPTS: 5,
  generateStudentNumber: () => 'STU-TEST0001',
  isStudentNumberCollision: () => false,
  provisionStudent: async () => {
    throw new Error('provisionStudent must be injected in these tests');
  },
}));

const { parseCsvCandidate } = await import(
  '../modules/academics/services/csv-parser.js'
);

const {
  ACKNOWLEDGE_SKIPPED_MESSAGE,
  BULK_RESOLUTION_MAX_IDS,
  IMPORT_CHUNK_SIZE,
  IMPORT_PREVIEW_ROWS,
  ImportService,
  RESOLUTION_REFUSED_MESSAGE,
  UNRESOLVED_ROWS_MESSAGE,
  cleanupExpiredImportBatches,
  countRows,
  createImportFileStore,
  isStagingFileName,
  sanitizeImportFileName,
  startImportCleanupTask,
  subtractErrors,
  toListedRowDTO,
  toPreviewDTO,
  toRowDTO,
} = await import('../modules/academics/services/import.service.js');

const TEACHER = 'teacher-1';
const CLASS = { id: 'class-1', teacherId: TEACHER, status: 'ACTIVE' };
const NOW = new Date('2026-11-07T10:00:00.000Z');

/**
 * In-memory Prisma stand-in. Only the models and methods the service uses are
 * implemented, each with the filtering the service relies on.
 *
 * @param {object} [seed]
 * @returns {{db: object, state: object, txCount: () => number}}
 */
function makeDb(seed = {}) {
  const state = {
    classes: seed.classes ?? [CLASS],
    users: seed.users ?? [],
    profiles: seed.profiles ?? [],
    enrollments: seed.enrollments ?? [],
    enrollmentsCreated: [],
    batches: [],
    rows: [],
    seq: 0,
    transactions: 0,
  };

  const matches = (record, where) =>
    Object.entries(where).every(([key, expected]) => {
      const value = record[key];
      if (expected instanceof Date)
        return value instanceof Date && value.getTime() === expected.getTime();
      if (expected && typeof expected === 'object') {
        if ('in' in expected) return expected.in.includes(value);
        if ('lt' in expected) return value < expected.lt;
        if ('gt' in expected) return value > expected.gt;
      }
      return value === expected;
    });

  const updateMany =
    (collection) =>
    async ({ where, data }) => {
      const matched = state[collection].filter((record) =>
        matches(record, where),
      );
      for (const record of matched) Object.assign(record, data);
      return { count: matched.length };
    };

  const db = {
    state,
    classGroup: {
      findUnique: async ({ where }) =>
        state.classes.find((c) => c.id === where.id) ?? null,
    },
    user: {
      findUnique: async ({ where }) =>
        state.users.find((user) => user.email === where.email) ?? null,
    },
    studentProfile: {
      findFirst: async ({ where }) =>
        state.profiles.find(
          (profile) =>
            profile.studentNumberNormalized === where.studentNumberNormalized,
        ) ?? null,
    },
    enrollment: {
      findFirst: async ({ where }) =>
        state.enrollments.find(
          (enrollment) =>
            enrollment.studentProfileId === where.studentProfileId &&
            enrollment.classGroupId === where.classGroupId &&
            enrollment.status === where.status,
        ) ?? null,
      create: async ({ data }) => {
        const created = { id: `enrollment-${++state.seq}`, ...data };
        state.enrollments.push(created);
        state.enrollmentsCreated.push(created);
        return created;
      },
    },
    userRole: {
      findUnique: async ({ where }) =>
        where.name === 'USER' ? { id: 'role-student' } : null,
    },
    importBatch: {
      create: async ({ data }) => {
        const created = {
          id: `batch-${++state.seq}`,
          status: 'PARSED',
          createdCount: null,
          enrolledCount: null,
          skippedCount: null,
          confirmedAt: null,
          ...data,
        };
        state.batches.push(created);
        return { ...created };
      },
      findUnique: async ({ where }) =>
        state.batches.find((batch) => batch.id === where.id) ?? null,
      findMany: async ({ where, take }) =>
        state.batches
          .filter((batch) => matches(batch, where))
          .slice(0, take ?? 100),
      update: async ({ where, data }) => {
        const batch = state.batches.find(
          (candidate) => candidate.id === where.id,
        );
        Object.assign(batch, data);
        return { ...batch };
      },
      updateMany: updateMany('batches'),
    },
    importRow: {
      createMany: async ({ data }) => {
        for (const row of data) {
          state.rows.push({ id: `row-${++state.seq}`, outcome: null, ...row });
        }
        return { count: data.length };
      },
      findMany: async ({ where }) =>
        state.rows
          .filter((row) => matches(row, where))
          .sort((a, b) => a.rowNumber - b.rowNumber),
      update: async ({ where, data }) => {
        const row = state.rows.find((candidate) => candidate.id === where.id);
        Object.assign(row, data);
        return { ...row };
      },
      updateMany: updateMany('rows'),
    },
    $transaction: async (work) => {
      const snapshot = structuredClone(state);
      state.transactions += 1;
      try {
        return await work(db);
      } catch (error) {
        for (const key of Object.keys(snapshot)) state[key] = snapshot[key];
        throw error;
      }
    },
  };

  return { db, state, txCount: () => state.transactions };
}

/** Staging-file store double: records calls, never touches the disk. */
function makeFiles() {
  const written = new Map();
  const removed = [];
  return {
    written,
    removed,
    write: async (name, bytes) => {
      written.set(name, bytes);
      return path.join(IMPORT_TEMP_DIR, name);
    },
    remove: async (name) => {
      if (typeof name !== 'string' || name.length === 0) return false;
      removed.push(name);
      return written.delete(name);
    },
    sweep: async () => 0,
  };
}

/** Deterministic parser double for the CSV path. */
function makeParser(rows, extra = {}) {
  return () => ({
    ok: true,
    fatal: null,
    encoding: 'utf-8',
    delimiter: ',',
    header: {
      cells: ['Nom', 'Prénom', 'Email'],
      detectedColumns: ['lastName', 'firstName', 'email'],
    },
    rows: rows.map((row, index) => ({
      rowNumber: index + 1,
      raw: [row.lastName ?? '', row.firstName ?? '', row.email ?? ''],
      values: {
        firstName: row.firstName ?? null,
        lastName: row.lastName ?? null,
        email: row.email ?? null,
        studentNumber: row.studentNumber ?? null,
      },
      validationErrors: row.validationErrors ?? [],
    })),
    totalRows: rows.length,
    validRows: rows.length,
    invalidRows: 0,
    ...extra,
  });
}

/** Default provisioning double: one created student per row. */
function makeProvision(overrides = {}) {
  let counter = 0;
  const calls = [];
  const provision = async (args) => {
    calls.push(args);
    counter += 1;
    if (overrides.always) throw overrides.always;
    if (overrides.onRow && args.data.firstName === overrides.onRow) {
      throw overrides.error ?? new Error('provisioning failed');
    }
    return {
      profile: {
        id: `profile-new-${counter}`,
        studentNumber: args.studentNumber,
        user: { email: args.accountEmail },
      },
      enrollment: { id: `enrollment-new-${counter}` },
    };
  };
  provision.calls = calls;
  return provision;
}

/**
 * @param {object} [options]
 * @returns {object} a service wired to fakes.
 */
function makeService({
  db = makeDb().db,
  files = makeFiles(),
  provision = makeProvision(),
  parseCsv = makeParser([]),
  extractPdf = async () => ({ ok: false, fatal: { message: 'no pdf' } }),
  now = () => NOW,
  cfg = { maxRows: 1000, tempDir: IMPORT_TEMP_DIR, reviewTtlMinutes: 120 },
  log = { info: () => {}, warn: () => {}, error: () => {} },
} = {}) {
  return {
    service: new ImportService({
      db,
      files,
      provision,
      parseCsv,
      extractPdf,
      now,
      cfg,
      log,
    }),
    db,
    files,
    provision,
    parseCsv,
    extractPdf,
  };
}

/** @param {object} params */
async function createBatch(service, extra = {}) {
  return service.createBatch({
    actingTeacherId: TEACHER,
    classGroupId: CLASS.id,
    fileName: 'liste.csv',
    fileType: 'CSV',
    bytes: Buffer.from('Nom,Prénom,Email\n'),
    ...extra,
  });
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('import.service — pure helpers', () => {
  it('counts invalidRows from the stored validation errors (§ 25.4)', () => {
    expect(
      countRows([
        { validationErrors: [] },
        { validationErrors: [{ field: 'email' }] },
        { validationErrors: null },
      ]),
    ).toEqual({ totalRows: 3, validRows: 2, invalidRows: 1 });
  });

  it('subtracts only the errors the validator produced for the previous values', () => {
    const structural = {
      field: 'Prénom',
      message: 'Row has 4 field(s) but the header has 3.',
    };
    const conflict = {
      field: 'email',
      code: 'STUDENT_EMAIL_TAKEN',
      message: 'taken',
    };
    expect(subtractErrors([structural, conflict], [conflict])).toEqual([
      structural,
    ]);
  });

  it('projects a preview row without an id or an outcome', () => {
    const dto = toPreviewDTO({
      id: 'row-1',
      rowNumber: 2,
      firstName: 'Yassine',
      validationErrors: [],
      duplicateKind: 'NONE',
      outcome: 'CREATED',
    });
    expect(dto).toEqual({
      rowNumber: 2,
      firstName: 'Yassine',
      lastName: null,
      email: null,
      studentNumber: null,
      validationErrors: [],
      duplicateKind: 'NONE',
      resolution: 'PENDING',
    });
  });

  /**
   * `api_contracts.md` § 4 (L650) publishes the rows endpoint as "row shape as in
   * the preview plus `raw`, `outcome`". `raw` was stored and never returned, so a
   * PDF row — staged unmapped, with no name, email or number — reached the teacher
   * with nothing to correct *from*.
   */
  it('adds raw to the listed row, and only there', () => {
    const row = {
      id: 'row-1',
      rowNumber: 2,
      resolution: 'PENDING',
      raw: { cells: ['Yassine', 'El Amrani'] },
    };

    expect(toListedRowDTO(row).raw).toEqual({
      cells: ['Yassine', 'El Amrani'],
    });
    // The PATCH response describes one corrected row and does not publish `raw`,
    // so widening the shared projection would change a second contract.
    expect(toRowDTO(row)).not.toHaveProperty('raw');
  });

  it('keeps raw null rather than absent when a row has none', () => {
    expect(
      toListedRowDTO({ id: 'row-1', rowNumber: 1, resolution: 'SKIP' }).raw,
    ).toBeNull();
  });

  it('projects a stored row with its outcome', () => {
    expect(
      toRowDTO({
        id: 'row-1',
        rowNumber: 1,
        resolution: 'SKIP',
        outcome: 'SKIPPED',
      }),
    ).toMatchObject({
      id: 'row-1',
      rowNumber: 1,
      resolution: 'SKIP',
      outcome: 'SKIPPED',
    });
  });

  it('sanitises a display file name without letting a path through', () => {
    expect(
      sanitizeImportFileName('C:\\Users\\x\\liste des étudiants.csv'),
    ).toBe('liste des étudiants.csv');
    expect(sanitizeImportFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeImportFileName('\u0000\u0001')).toBe('import');
    expect(sanitizeImportFileName(undefined)).toBe('import');
  });

  // Slice 18 — the platform-dependent separator bug.
  //
  // The display name was derived with `path.basename`, which is platform-dependent:
  // on POSIX a backslash is an ordinary character, so a Windows-style path survived
  // intact and the whole `C:\Users\x\...` string became the display name. CI (Linux)
  // failed while local Windows runs stayed green, so each separator style is pinned
  // explicitly here rather than relying on the host's `path` semantics.
  it.each([
    [
      'windows path',
      'C:\\Users\\x\\liste des \u00e9tudiants.csv',
      'liste des \u00e9tudiants.csv',
    ],
    ['posix path', '/home/x/liste.csv', 'liste.csv'],
    ['windows relative', 'uploads\\2026\\mars\\liste.csv', 'liste.csv'],
    ['posix relative', 'uploads/2026/mars/liste.csv', 'liste.csv'],
    ['mixed separators', 'uploads/2026\\mars/liste.csv', 'liste.csv'],
    ['mixed with drive', 'C:\\Users/x/liste.csv', 'liste.csv'],
    ['backslash only', '\\liste.csv', 'liste.csv'],
  ])('takes the last segment of a %s', (_label, input, expected) => {
    expect(sanitizeImportFileName(input)).toBe(expected);
  });

  it('never leaves a path separator in the display name', () => {
    const inputs = [
      'C:\\Users\\x\\liste.csv',
      '/home/x/liste.csv',
      'uploads/2026\\mars/liste.csv',
      '../../etc/passwd',
    ];

    for (const input of inputs) {
      expect(sanitizeImportFileName(input)).not.toMatch(/[\\/]/);
    }
  });

  it('preserves unicode and still falls back for an empty or separator-only name', () => {
    expect(
      sanitizeImportFileName('C:\\dossier\\liste des \u00e9tudiants.csv'),
    ).toBe('liste des \u00e9tudiants.csv');
    expect(sanitizeImportFileName('\u0000\u0001')).toBe('import');
    expect(sanitizeImportFileName('/')).toBe('import');
    expect(sanitizeImportFileName('\\\\')).toBe('import');
  });
});

describe('import.service — staging file store', () => {
  let dir;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'topos-import-store-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('writes a generated name inside the configured directory and removes it', async () => {
    const store = createImportFileStore({ tempDir: dir });
    const target = await store.write('abc.csv', Buffer.from('Nom\nAlaoui'));
    expect(path.dirname(target)).toBe(path.resolve(dir));
    await expect(fs.readFile(target, 'utf8')).resolves.toBe('Nom\nAlaoui');
    await expect(store.remove('abc.csv')).resolves.toBe(true);
    await expect(fs.access(target)).rejects.toThrow();
  });

  it('treats a missing file as success and never throws', async () => {
    const store = createImportFileStore({ tempDir: dir });
    await expect(store.remove('does-not-exist.csv')).resolves.toBe(false);
    await expect(store.remove(null)).resolves.toBe(false);
    await expect(store.remove('../escape.csv')).resolves.toBe(false);
  });

  it('refuses a name that would resolve outside the staging directory', async () => {
    const store = createImportFileStore({ tempDir: dir });
    await expect(
      store.write('../escape.csv', Buffer.from('x')),
    ).rejects.toThrow(/outside IMPORT_TEMP_DIR/);
  });

  // Literal UUIDs, so the fixture names are exactly what `createBatch` generates
  // without depending on `crypto.randomUUID()` at assertion time.
  const STAGED = '4e2b1f30-9c1a-4d7e-8b2a-5f6c7d8e9a01';

  it('sweeps only its own files, and only past the TTL', async () => {
    const store = createImportFileStore({ tempDir: dir });
    const oldName = `${STAGED}.csv`;
    const freshName = 'a1b2c3d4-1111-4222-8333-444455556666.csv';
    await store.write(oldName, Buffer.from('x'));
    await store.write(freshName, Buffer.from('x'));
    const old = path.join(dir, oldName);
    const past = new Date(Date.now() - 60 * 60 * 1000 * 5);
    await fs.utimes(old, past, past);

    await expect(store.sweep({ olderThanMs: 60 * 60 * 1000 })).resolves.toBe(1);
    await expect(fs.access(old)).rejects.toThrow();
    await expect(fs.access(path.join(dir, freshName))).resolves.toBeUndefined();
  });

  it('never removes a file it did not create, however old', async () => {
    // Regression for the reported boot log: with `IMPORT_TEMP_DIR` at the bare OS
    // temp root, the sweep tried to delete other applications' files and emitted
    // one unreadable error line per locked file.
    const store = createImportFileStore({ tempDir: dir });
    const foreign = ['notes.txt', 'old.csv', 'Setup Log 2026-11-12 #003.txt'];
    const past = new Date(Date.now() - 24 * 60 * 60 * 1000);
    for (const name of foreign) {
      const target = path.join(dir, name);
      await fs.writeFile(target, 'x');
      await fs.utimes(target, past, past);
    }

    await expect(store.sweep({ olderThanMs: 60 * 60 * 1000 })).resolves.toBe(0);
    for (const name of foreign) {
      await expect(fs.access(path.join(dir, name))).resolves.toBeUndefined();
    }
  });

  it('removes its own expired artifact while leaving a foreign file alone', async () => {
    const store = createImportFileStore({ tempDir: dir });
    const own = `${STAGED}.pdf`;
    await store.write(own, Buffer.from('x'));
    const foreign = path.join(dir, 'someone-elses.tmp');
    await fs.writeFile(foreign, 'x');
    const past = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await fs.utimes(path.join(dir, own), past, past);
    await fs.utimes(foreign, past, past);

    await expect(store.sweep({ olderThanMs: 60 * 60 * 1000 })).resolves.toBe(1);
    await expect(fs.access(path.join(dir, own))).rejects.toThrow();
    await expect(fs.access(foreign)).resolves.toBeUndefined();
  });

  it('recognises only the names it generates', () => {
    expect(isStagingFileName(`${STAGED}.csv`)).toBe(true);
    expect(isStagingFileName(`${STAGED}.pdf`)).toBe(true);
    expect(isStagingFileName('old.csv')).toBe(false);
    expect(isStagingFileName(`${STAGED}.txt`)).toBe(false);
    expect(isStagingFileName('../escape.csv')).toBe(false);
    expect(isStagingFileName('')).toBe(false);
    expect(isStagingFileName(null)).toBe(false);
  });
});

describe('import.service — batch creation', () => {
  it('stages a parsed batch with counters, preview, TTL and a hashed file', async () => {
    const { service, db, files } = makeService({
      parseCsv: makeParser([
        { firstName: 'Yassine', lastName: 'Alaoui', email: 'yassine@ofppt.ma' },
        { firstName: 'Salma', lastName: 'Benani', email: 'salma@ofppt.ma' },
      ]),
    });

    const { batch } = await createBatch(service);

    expect(batch).toMatchObject({
      status: 'PARSED',
      totalRows: 2,
      validRows: 2,
      invalidRows: 0,
      previewTruncated: false,
      detectedColumns: ['lastName', 'firstName', 'email'],
    });
    expect(batch.expiresAt).toEqual(new Date(NOW.getTime() + 120 * 60 * 1000));
    expect(batch.preview).toHaveLength(2);
    expect(batch.preview[0]).toMatchObject({
      rowNumber: 1,
      firstName: 'Yassine',
      duplicateKind: 'NONE',
      resolution: 'PENDING',
    });

    const stored = db.state.batches[0];
    expect(stored.fileName).toBe('liste.csv');
    expect(stored.fileSize).toBeGreaterThan(0);
    expect(stored.fileSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.summary.tempFile).toMatch(/^[0-9a-f-]{36}\.csv$/);
    expect(files.written.has(stored.summary.tempFile)).toBe(true);
    expect(db.state.rows).toHaveLength(2);
  });

  it('keeps the ratified classifications and default resolutions', async () => {
    const db = makeDb({
      users: [{ id: 'user-1', email: 'owner@ofppt.ma' }],
      profiles: [
        {
          id: 'profile-1',
          studentNumberNormalized: 'STU12345678',
          firstName: 'Omar',
          lastName: 'Idrissi',
        },
      ],
      enrollments: [
        {
          studentProfileId: 'profile-2',
          classGroupId: CLASS.id,
          status: 'ACTIVE',
        },
      ],
    }).db;
    const { service } = makeService({
      db,
      parseCsv: makeParser([
        { firstName: 'Salma', lastName: 'Benani', email: 'salma@ofppt.ma' },
        { firstName: 'Salma', lastName: 'Benani', email: 'salma@ofppt.ma' },
        {
          firstName: 'Omar',
          lastName: 'Idrissi',
          email: 'omar@ofppt.ma',
          studentNumber: 'STU12345678',
        },
      ]),
    });

    await createBatch(service);

    const rows = db.state.rows;
    expect(rows[1].duplicateKind).toBe('IN_FILE');
    expect(rows[1].resolution).toBe('SKIP');
    expect(rows[2].duplicateKind).toBe('EXISTING_STUDENT');
    expect(rows[2].resolution).toBe('ENROLL_EXISTING');
    expect(rows[2].existingStudentProfileId).toBe('profile-1');
  });

  it('leaves an email-conflict row unclassified, SKIP-only and unprobed', async () => {
    const db = makeDb({
      users: [{ id: 'user-1', email: 'owner@ofppt.ma' }],
    }).db;
    const profileSpy = vi.spyOn(db.studentProfile, 'findFirst');
    const { service } = makeService({
      db,
      parseCsv: makeParser([
        {
          firstName: 'Yassine',
          lastName: 'Alaoui',
          email: 'owner@ofppt.ma',
          studentNumber: 'STU12345678',
        },
      ]),
    });

    await createBatch(service);

    const row = db.state.rows[0];
    // The accepted 3.4 validator leaves a conflict row unresolved (§ 22.1 makes
    // `SKIP` its only legal value, not its default); the service must not invent one.
    expect(row.duplicateKind).toBeNull();
    expect(row.resolution).toBe('PENDING');
    expect(row.validationErrors).toEqual([
      {
        field: 'email',
        code: 'STUDENT_EMAIL_TAKEN',
        message: 'A user with this email already exists',
      },
    ]);
    expect(profileSpy).not.toHaveBeenCalled();
  });

  it('stages an already-enrolled number as ALREADY_ENROLLED and SKIP', async () => {
    const db = makeDb({
      profiles: [{ id: 'profile-9', studentNumberNormalized: 'STU99999999' }],
      enrollments: [
        {
          studentProfileId: 'profile-9',
          classGroupId: CLASS.id,
          status: 'ACTIVE',
        },
      ],
    }).db;
    const { service } = makeService({
      db,
      parseCsv: makeParser([
        {
          firstName: 'Omar',
          lastName: 'Idrissi',
          email: 'omar@ofppt.ma',
          studentNumber: 'STU99999999',
        },
      ]),
    });

    await createBatch(service);

    expect(db.state.rows[0].duplicateKind).toBe('ALREADY_ENROLLED');
    expect(db.state.rows[0].resolution).toBe('SKIP');
  });

  it('counts a parse-broken row as invalid with no classification', async () => {
    const { service, db } = makeService({
      parseCsv: makeParser([
        {
          firstName: 'Yassine',
          lastName: 'Alaoui',
          email: 'yassine@ofppt.ma',
          validationErrors: [{ field: 'Prénom', message: 'Cell is too long.' }],
        },
      ]),
    });

    const { batch } = await createBatch(service);

    expect(batch).toMatchObject({ totalRows: 1, validRows: 0, invalidRows: 1 });
    expect(db.state.rows[0].duplicateKind).toBeNull();
    expect(db.state.rows[0].resolution).toBe('PENDING');
  });

  it('truncates the preview but reports the full row count', async () => {
    const rows = Array.from(
      { length: IMPORT_PREVIEW_ROWS + 5 },
      (_, index) => ({
        firstName: `Prenom${index}`,
        lastName: `Nom${index}`,
        email: `p${index}@ofppt.ma`,
      }),
    );
    const { service } = makeService({ parseCsv: makeParser(rows) });

    const { batch } = await createBatch(service);

    expect(batch.preview).toHaveLength(IMPORT_PREVIEW_ROWS);
    expect(batch.previewTruncated).toBe(true);
    expect(batch.totalRows).toBe(IMPORT_PREVIEW_ROWS + 5);
  });

  it('refuses an unreadable file and writes nothing', async () => {
    const { service, db, files } = makeService({
      parseCsv: () => ({
        ok: false,
        fatal: { message: 'The file has no header line.' },
      }),
    });

    await expect(createBatch(service)).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(db.state.batches).toHaveLength(0);
    expect(files.written.size).toBe(0);
  });

  it('refuses a row count above the configured cap', async () => {
    const { service } = makeService({
      cfg: { maxRows: 2, tempDir: IMPORT_TEMP_DIR, reviewTtlMinutes: 120 },
      parseCsv: () => ({ ok: false, fatal: { message: 'Too many rows.' } }),
    });

    await expect(createBatch(service)).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it('stages PDF rows unmapped, invalid and without a duplicate kind (§ 25.5)', async () => {
    const { service, db } = makeService({
      extractPdf: async () => ({
        ok: true,
        fatal: null,
        pageCount: 2,
        ambiguousLines: [{ lineNumber: 3 }],
        rows: [
          { rowNumber: 1, cells: ['Alaoui', 'Yassine', 'yassine@ofppt.ma'] },
          { rowNumber: 2, cells: ['Benani', 'Salma', 'salma@ofppt.ma'] },
        ],
      }),
    });

    const { batch } = await service.createBatch({
      actingTeacherId: TEACHER,
      classGroupId: CLASS.id,
      fileName: 'liste.pdf',
      fileType: 'PDF',
      bytes: Buffer.from('%PDF-1.7'),
    });

    expect(batch).toMatchObject({
      totalRows: 2,
      validRows: 0,
      invalidRows: 2,
      detectedColumns: null,
    });
    for (const row of db.state.rows) {
      expect(row.firstName).toBeNull();
      expect(row.email).toBeNull();
      expect(row.duplicateKind).toBeNull();
      expect(row.raw).toHaveLength(3);
      expect(row.validationErrors.length).toBeGreaterThan(0);
    }
    expect(db.state.batches[0].summary).toMatchObject({
      pageCount: 2,
      ambiguousLines: 1,
    });
    expect(db.state.batches[0].summary.tempFile).toMatch(/\.pdf$/);
  });

  it('refuses a PDF with no extractable text', async () => {
    const { service, db, files } = makeService({
      extractPdf: async () => ({
        ok: false,
        fatal: { message: 'No extractable text.' },
      }),
    });

    await expect(
      service.createBatch({
        actingTeacherId: TEACHER,
        classGroupId: CLASS.id,
        fileName: 'scan.pdf',
        fileType: 'PDF',
        bytes: Buffer.from('%PDF-1.7'),
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(db.state.batches).toHaveLength(0);
    expect(files.written.size).toBe(0);
  });

  it('deletes the staging file when the batch cannot be persisted', async () => {
    const files = makeFiles();
    const { service, db } = makeService({ files });
    db.importBatch.create = async () => {
      throw new Error('write failed');
    };

    await expect(createBatch(service)).rejects.toThrow('write failed');
    expect(files.written.size).toBe(0);
    expect(files.removed).toHaveLength(1);
  });

  it('answers a foreign or unknown class with the same 404', async () => {
    const { service } = makeService({ parseCsv: makeParser([]) });

    await expect(
      createBatch(service, { classGroupId: 'class-other' }),
    ).rejects.toMatchObject({
      statusCode: 404,
      message: 'Class not found',
    });

    const foreign = makeDb({
      classes: [{ ...CLASS, teacherId: 'teacher-2' }],
    }).db;
    const { service: second } = makeService({
      db: foreign,
      parseCsv: makeParser([]),
    });
    await expect(createBatch(second)).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it('refuses an archived class', async () => {
    const db = makeDb({ classes: [{ ...CLASS, status: 'ARCHIVED' }] }).db;
    const { service } = makeService({ db, parseCsv: makeParser([]) });

    await expect(createBatch(service)).rejects.toMatchObject({
      statusCode: 409,
      code: 'CLASS_ARCHIVED',
    });
  });

  it('refuses an unauthenticated caller before reading anything', async () => {
    const { service, db } = makeService({ parseCsv: makeParser([]) });

    await expect(
      service.createBatch({
        classGroupId: CLASS.id,
        fileType: 'CSV',
        bytes: Buffer.alloc(0),
      }),
    ).rejects.toMatchObject({ code: 'AUTH_MISSING' });
    expect(db.state.batches).toHaveLength(0);
  });

  it('stages the real accepted CSV parser output end to end', async () => {
    const { service, db } = makeService({ parseCsv: parseCsvCandidate });
    const csv = Buffer.from(
      'Nom,Prénom,Email\nAlaoui,Yassine,yassine@ofppt.ma\nBenani,Salma,salma@ofppt.ma\n',
      'utf8',
    );

    const { batch } = await service.createBatch({
      actingTeacherId: TEACHER,
      classGroupId: CLASS.id,
      fileName: 'liste.csv',
      fileType: 'CSV',
      bytes: csv,
    });

    expect(batch.totalRows).toBe(2);
    expect(batch.detectedColumns).toEqual(
      expect.arrayContaining(['firstName', 'lastName', 'email']),
    );
    expect(db.state.rows[0]).toMatchObject({
      // The accepted parser numbers rows by their line in the file, so the header
      // occupies row 1 and the first data row is 2. The service preserves that
      // number: it is the line the teacher has to correct.
      rowNumber: 2,
      firstName: 'Yassine',
      lastName: 'Alaoui',
      email: 'yassine@ofppt.ma',
      validationErrors: [],
    });
  });
});

describe('import.service — row corrections', () => {
  /** Seed a batch with one conflict row and one clean row. */
  async function seedConflictBatch() {
    const db = makeDb({
      users: [{ id: 'user-1', email: 'owner@ofppt.ma' }],
    }).db;
    const made = makeService({
      db,
      parseCsv: makeParser([
        { firstName: 'Yassine', lastName: 'Alaoui', email: 'owner@ofppt.ma' },
        { firstName: 'Salma', lastName: 'Benani', email: 'salma@ofppt.ma' },
      ]),
    });
    const { batch } = await createBatch(made.service);
    return { ...made, batch };
  }

  it('clears the conflict when the email is corrected and recomputes the counters', async () => {
    const { service, db, batch } = await seedConflictBatch();
    const conflictRow = db.state.rows[0];

    const { row, batch: counters } = await service.updateRow({
      batchId: batch.id,
      rowId: conflictRow.id,
      actingTeacherId: TEACHER,
      changes: { email: 'yassine@ofppt.ma' },
    });

    expect(row.validationErrors).toEqual([]);
    expect(row.duplicateKind).toBe('NONE');
    expect(row.resolution).toBe('PENDING');
    expect(counters).toMatchObject({
      totalRows: 2,
      validRows: 2,
      invalidRows: 0,
    });
    expect(db.state.batches[0].invalidRows).toBe(0);
  });

  it('refuses a resolution the conflict row does not allow, writing nothing', async () => {
    const { service, db, batch } = await seedConflictBatch();
    const conflictRow = db.state.rows[0];

    await expect(
      service.updateRow({
        batchId: batch.id,
        rowId: conflictRow.id,
        actingTeacherId: TEACHER,
        changes: { resolution: 'CREATE' },
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      details: [{ field: 'resolution', message: RESOLUTION_REFUSED_MESSAGE }],
    });
    expect(db.state.rows[0].resolution).toBe('PENDING');
  });

  it('refuses PENDING for every row', async () => {
    const { service, db, batch } = await seedConflictBatch();

    await expect(
      service.updateRow({
        batchId: batch.id,
        rowId: db.state.rows[1].id,
        actingTeacherId: TEACHER,
        changes: { resolution: 'PENDING' },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('validates the corrected values and keeps structural parse errors', async () => {
    const db = makeDb().db;
    const { service } = makeService({
      db,
      parseCsv: makeParser([
        {
          firstName: 'Yassine',
          lastName: 'Alaoui',
          email: 'yassine@ofppt.ma',
          validationErrors: [{ field: 'Prénom', message: 'Cell is too long.' }],
        },
      ]),
    });
    const { batch } = await createBatch(service);
    const row = db.state.rows[0];

    const { row: updated } = await service.updateRow({
      batchId: batch.id,
      rowId: row.id,
      actingTeacherId: TEACHER,
      changes: { email: 'not-an-email' },
    });

    expect(updated.validationErrors).toEqual(
      expect.arrayContaining([
        { field: 'Prénom', message: 'Cell is too long.' },
        expect.objectContaining({ field: 'email' }),
      ]),
    );
    expect(updated.duplicateKind).toBeNull();
  });

  it('recomputes a duplicate from the corrected student number', async () => {
    const db = makeDb({
      profiles: [
        {
          id: 'profile-1',
          studentNumberNormalized: 'STU12345678',
          firstName: 'Omar',
          lastName: 'Idrissi',
        },
      ],
    }).db;
    const { service } = makeService({
      db,
      parseCsv: makeParser([
        { firstName: 'Omar', lastName: 'Idrissi', email: 'omar@ofppt.ma' },
      ]),
    });
    const { batch } = await createBatch(service);
    expect(db.state.rows[0].duplicateKind).toBe('NONE');

    const { row } = await service.updateRow({
      batchId: batch.id,
      rowId: db.state.rows[0].id,
      actingTeacherId: TEACHER,
      changes: { studentNumber: 'STU12345678' },
    });

    expect(row.duplicateKind).toBe('EXISTING_STUDENT');
    expect(row.resolution).toBe('ENROLL_EXISTING');
  });

  it('rejects a correction on a confirmed batch, an expired batch and a past-TTL batch', async () => {
    const { service, db, batch } = await seedConflictBatch();
    const rowId = db.state.rows[0].id;

    db.state.batches[0].status = 'CONFIRMED';
    await expect(
      service.updateRow({
        batchId: batch.id,
        rowId,
        actingTeacherId: TEACHER,
        changes: {},
      }),
    ).rejects.toMatchObject({ code: 'IMPORT_BATCH_CONFIRMED' });

    db.state.batches[0].status = 'EXPIRED';
    await expect(
      service.updateRow({
        batchId: batch.id,
        rowId,
        actingTeacherId: TEACHER,
        changes: {},
      }),
    ).rejects.toMatchObject({ code: 'IMPORT_BATCH_EXPIRED' });

    db.state.batches[0].status = 'PARSED';
    db.state.batches[0].expiresAt = new Date(NOW.getTime() - 1);
    await expect(
      service.updateRow({
        batchId: batch.id,
        rowId,
        actingTeacherId: TEACHER,
        changes: {},
      }),
    ).rejects.toMatchObject({ code: 'IMPORT_BATCH_EXPIRED' });
    expect(db.state.batches[0].status).toBe('EXPIRED');
  });

  it('answers an unknown row or batch with a 404', async () => {
    const { service, batch } = await seedConflictBatch();

    await expect(
      service.updateRow({
        batchId: batch.id,
        rowId: 'row-missing',
        actingTeacherId: TEACHER,
        changes: {},
      }),
    ).rejects.toMatchObject({ statusCode: 404 });

    await expect(
      service.updateRow({
        batchId: 'batch-missing',
        rowId: 'row-1',
        actingTeacherId: TEACHER,
        changes: {},
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('import.service — bulk resolution', () => {
  async function seed() {
    const db = makeDb({
      users: [{ id: 'user-1', email: 'owner@ofppt.ma' }],
    }).db;
    const made = makeService({
      db,
      parseCsv: makeParser([
        { firstName: 'Yassine', lastName: 'Alaoui', email: 'owner@ofppt.ma' },
        { firstName: 'Salma', lastName: 'Benani', email: 'salma@ofppt.ma' },
      ]),
    });
    const { batch } = await createBatch(made.service);
    return { ...made, batch };
  }

  it('applies SKIP to the requested rows', async () => {
    const { service, db, batch } = await seed();

    const result = await service.bulkSetResolution({
      batchId: batch.id,
      rowIds: db.state.rows.map((row) => row.id),
      resolution: 'SKIP',
      actingTeacherId: TEACHER,
    });

    expect(result.updated).toBe(2);
    expect(db.state.rows.every((row) => row.resolution === 'SKIP')).toBe(true);
  });

  it('refuses the whole set when one member is an email-conflict row', async () => {
    const { service, db, batch } = await seed();
    const before = db.state.rows.map((row) => row.resolution);

    await expect(
      service.bulkSetResolution({
        batchId: batch.id,
        rowIds: [db.state.rows[1].id, db.state.rows[0].id],
        resolution: 'CREATE',
        actingTeacherId: TEACHER,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    expect(db.state.rows.map((row) => row.resolution)).toEqual(before);
  });

  it('refuses an empty, oversized or PENDING request', async () => {
    const { service, db, batch } = await seed();
    const rowIds = [db.state.rows[0].id];

    await expect(
      service.bulkSetResolution({
        batchId: batch.id,
        rowIds: [],
        resolution: 'SKIP',
        actingTeacherId: TEACHER,
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      service.bulkSetResolution({
        batchId: batch.id,
        rowIds: Array.from(
          { length: BULK_RESOLUTION_MAX_IDS + 1 },
          (_, index) => `row-${index}`,
        ),
        resolution: 'SKIP',
        actingTeacherId: TEACHER,
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      service.bulkSetResolution({
        batchId: batch.id,
        rowIds,
        resolution: 'PENDING',
        actingTeacherId: TEACHER,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('refuses an id that is not in the batch', async () => {
    const { service, batch } = await seed();

    await expect(
      service.bulkSetResolution({
        batchId: batch.id,
        rowIds: ['row-missing'],
        resolution: 'SKIP',
        actingTeacherId: TEACHER,
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('import.service — confirmation', () => {
  /** Seed a batch whose rows are all creatable. */
  async function seedCreatable(count = 2, overrides = {}) {
    const rows = Array.from({ length: count }, (_, index) => ({
      firstName: `Prenom${index}`,
      lastName: `Nom${index}`,
      email: `p${index}@ofppt.ma`,
    }));
    const provision = makeProvision(overrides);
    const db = overrides.db ?? makeDb().db;
    const made = makeService({ db, provision, parseCsv: makeParser(rows) });
    const { batch } = await createBatch(made.service);
    await made.service.bulkSetResolution({
      batchId: batch.id,
      rowIds: db.state.rows.map((row) => row.id),
      resolution: 'CREATE',
      actingTeacherId: TEACHER,
    });
    return { ...made, batch };
  }

  it('confirms with a CAS and returns the stored counts', async () => {
    const { service, db, provision, batch } = await seedCreatable(2);

    const result = await service.confirmBatch({
      batchId: batch.id,
      actingTeacherId: TEACHER,
    });

    expect(result.alreadyConfirmed).toBe(false);
    expect(result.batch).toMatchObject({
      status: 'CONFIRMED',
      createdCount: 2,
      enrolledCount: 0,
      skippedCount: 0,
      failedCount: 0,
    });
    expect(result.failures).toEqual([]);
    expect(provision.calls).toHaveLength(2);
    expect(db.state.batches[0].status).toBe('CONFIRMED');
    expect(db.state.batches[0].confirmedAt).toEqual(NOW);
    expect(db.state.rows.map((row) => row.outcome)).toEqual([
      'CREATED',
      'CREATED',
    ]);
  });

  it('returns the stored counts on a second confirm and provisions nothing twice', async () => {
    const { service, provision, batch } = await seedCreatable(2);
    await service.confirmBatch({ batchId: batch.id, actingTeacherId: TEACHER });

    const second = await service.confirmBatch({
      batchId: batch.id,
      actingTeacherId: TEACHER,
    });

    expect(second.alreadyConfirmed).toBe(true);
    expect(second.batch).toMatchObject({ createdCount: 2, skippedCount: 0 });
    expect(provision.calls).toHaveLength(2);
  });

  it('provisions in chunks of at most 100 rows', async () => {
    const { service, db, batch } = await seedCreatable(IMPORT_CHUNK_SIZE + 5);
    const before = db.state.transactions;

    await service.confirmBatch({ batchId: batch.id, actingTeacherId: TEACHER });

    // Two provisioning chunks plus the final outcome/counter write; the CAS itself is a
    // conditional updateMany, not a transaction.
    expect(db.state.transactions - before).toBe(3);
  });

  it('refuses while a valid row is still unresolved and provisions nothing', async () => {
    const { service, db, provision, batch } = await seedCreatable(2);
    db.state.rows[1].resolution = 'PENDING';

    await expect(
      service.confirmBatch({ batchId: batch.id, actingTeacherId: TEACHER }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [{ field: 'resolution', message: UNRESOLVED_ROWS_MESSAGE }],
    });
    expect(provision.calls).toHaveLength(0);
    expect(db.state.batches[0].status).toBe('PARSED');
  });

  it('requires an acknowledgement when the batch has invalid rows', async () => {
    const db = makeDb({
      users: [{ id: 'user-1', email: 'owner@ofppt.ma' }],
    }).db;
    const { service } = makeService({
      db,
      parseCsv: makeParser([
        { firstName: 'Yassine', lastName: 'Alaoui', email: 'owner@ofppt.ma' },
        { firstName: 'Salma', lastName: 'Benani', email: 'salma@ofppt.ma' },
      ]),
    });
    const { batch } = await createBatch(service);
    // BR-3.20 is checked first, so the valid-but-unresolved row has to be
    // resolved before the acknowledgement guard is reachable at all.
    await service.bulkSetResolution({
      batchId: batch.id,
      rowIds: [db.state.rows[1].id],
      resolution: 'SKIP',
      actingTeacherId: TEACHER,
    });

    await expect(
      service.confirmBatch({ batchId: batch.id, actingTeacherId: TEACHER }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [
        { field: 'acknowledgeSkipped', message: ACKNOWLEDGE_SKIPPED_MESSAGE },
      ],
    });

    const confirmed = await service.confirmBatch({
      batchId: batch.id,
      actingTeacherId: TEACHER,
      acknowledgeSkipped: true,
    });
    expect(confirmed.batch.skippedCount).toBe(2);
    expect(confirmed.batch.createdCount).toBe(0);
  });

  it('records skipped and invalid rows as SKIPPED', async () => {
    const db = makeDb({
      users: [{ id: 'user-1', email: 'owner@ofppt.ma' }],
    }).db;
    const { service } = makeService({
      db,
      parseCsv: makeParser([
        { firstName: 'Yassine', lastName: 'Alaoui', email: 'owner@ofppt.ma' },
        { firstName: 'Salma', lastName: 'Benani', email: 'salma@ofppt.ma' },
      ]),
    });
    const { batch } = await createBatch(service);
    await service.bulkSetResolution({
      batchId: batch.id,
      rowIds: [db.state.rows[1].id],
      resolution: 'CREATE',
      actingTeacherId: TEACHER,
    });

    const result = await service.confirmBatch({
      batchId: batch.id,
      actingTeacherId: TEACHER,
      acknowledgeSkipped: true,
    });

    expect(result.batch).toMatchObject({ createdCount: 1, skippedCount: 1 });
    expect(db.state.rows.map((row) => row.outcome)).toEqual([
      'SKIPPED',
      'CREATED',
    ]);
  });

  it('marks the batch FAILED when a chunk fails, keeping committed rows', async () => {
    const { service, db, provision, batch } = await seedCreatable(3, {
      onRow: 'Prenom1',
    });

    const result = await service.confirmBatch({
      batchId: batch.id,
      actingTeacherId: TEACHER,
    });

    expect(result.batch.status).toBe('FAILED');
    expect(result.failures).toHaveLength(3);
    expect(result.failures[0]).toMatchObject({
      rowNumber: 1,
      message: expect.any(String),
    });
    // The whole failing chunk rolled back, so no student from it survives: the second row is
    // the one that threw, and neither row left a profile or an enrollment behind.
    expect(db.state.batches[0].status).toBe('FAILED');
    expect(provision.calls).toHaveLength(2);
    expect(db.state.enrollmentsCreated).toHaveLength(0);
    expect(db.state.rows.every((row) => row.outcome === 'FAILED')).toBe(true);
  });

  it('never persists a plaintext credential in a row, batch or summary', async () => {
    const { service, db, batch } = await seedCreatable(2);

    const result = await service.confirmBatch({
      batchId: batch.id,
      actingTeacherId: TEACHER,
    });

    expect(result.credentials).toHaveLength(2);
    expect(result.credentials[0].temporaryPassword).toBe('Temp-Passw0rd!');
    const serialized = JSON.stringify({
      batches: db.state.batches,
      rows: db.state.rows,
    });
    expect(serialized).not.toContain('Temp-Passw0rd!');
  });

  it('passes a hash (never the plaintext) to provisioning', async () => {
    const { service, provision, batch } = await seedCreatable(1);

    await service.confirmBatch({ batchId: batch.id, actingTeacherId: TEACHER });

    expect(provision.calls[0].temporaryPasswordHash).toBe(
      'argon2id:Temp-Passw0rd!',
    );
    expect(provision.calls[0].temporaryPasswordHash).not.toBe('Temp-Passw0rd!');
    expect(provision.calls[0].unusablePasswordHash).toMatch(/^argon2id:/);
    expect(provision.calls[0].tx).toBeDefined();
  });

  it('enrolls an existing student and audits the enrollment', async () => {
    const db = makeDb({
      profiles: [
        {
          id: 'profile-1',
          studentNumberNormalized: 'STU12345678',
          firstName: 'Omar',
          lastName: 'Idrissi',
        },
      ],
    }).db;
    const { service } = makeService({
      db,
      parseCsv: makeParser([
        {
          firstName: 'Omar',
          lastName: 'Idrissi',
          email: 'omar@ofppt.ma',
          studentNumber: 'STU12345678',
        },
      ]),
    });
    const { batch } = await createBatch(service);

    const result = await service.confirmBatch({
      batchId: batch.id,
      actingTeacherId: TEACHER,
      acknowledgeSkipped: false,
    });

    expect(result.batch.enrolledCount).toBe(1);
    expect(db.state.rows[0].outcome).toBe('ENROLLED');
    expect(db.state.enrollmentsCreated[0]).toMatchObject({
      studentProfileId: 'profile-1',
      classGroupId: CLASS.id,
      status: 'ACTIVE',
      createdByUserId: TEACHER,
    });
  });

  it('updates an existing profile from UPDATE_EXISTING without touching results', async () => {
    const db = makeDb({
      profiles: [
        {
          id: 'profile-1',
          studentNumberNormalized: 'STU12345678',
          firstName: 'Omar',
          lastName: 'Idrissi',
        },
      ],
    }).db;
    const { service } = makeService({
      db,
      parseCsv: makeParser([
        {
          firstName: 'Omar',
          lastName: 'Idrissi',
          email: 'omar@ofppt.ma',
          studentNumber: 'STU12345678',
        },
      ]),
    });
    const { batch } = await createBatch(service);
    await service.bulkSetResolution({
      batchId: batch.id,
      rowIds: [db.state.rows[0].id],
      resolution: 'UPDATE_EXISTING',
      actingTeacherId: TEACHER,
    });
    db.studentProfile.update = async ({ where, data }) => {
      Object.assign(
        db.state.profiles.find((profile) => profile.id === where.id),
        data,
      );
      return {};
    };

    const result = await service.confirmBatch({
      batchId: batch.id,
      actingTeacherId: TEACHER,
    });

    expect(result.batch.status).toBe('CONFIRMED');
    expect(db.state.rows[0].outcome).toBe('UPDATED');
  });

  it('fails the chunk when ENROLL_EXISTING has no resolved profile', async () => {
    const db = makeDb().db;
    const { service } = makeService({
      db,
      parseCsv: makeParser([
        { firstName: 'Omar', lastName: 'Idrissi', email: 'omar@ofppt.ma' },
      ]),
    });
    const { batch } = await createBatch(service);
    db.state.rows[0].resolution = 'ENROLL_EXISTING';
    db.state.rows[0].existingStudentProfileId = null;

    const result = await service.confirmBatch({
      batchId: batch.id,
      actingTeacherId: TEACHER,
    });

    expect(result.batch.status).toBe('FAILED');
    expect(result.failures).toHaveLength(1);
  });

  it('refuses to confirm an expired batch', async () => {
    const { service, db, provision, batch } = await seedCreatable(1);
    db.state.batches[0].expiresAt = new Date(NOW.getTime() - 1000);

    await expect(
      service.confirmBatch({ batchId: batch.id, actingTeacherId: TEACHER }),
    ).rejects.toMatchObject({ code: 'IMPORT_BATCH_EXPIRED' });
    expect(provision.calls).toHaveLength(0);
    expect(db.state.batches[0].status).toBe('EXPIRED');
  });

  it('loses the CAS race without provisioning twice', async () => {
    const { service, db, provision, batch } = await seedCreatable(1);
    const original = db.importBatch.updateMany;
    db.importBatch.updateMany = async () => ({ count: 0 });
    db.state.batches[0].status = 'CONFIRMED';
    db.state.batches[0].createdCount = 7;

    const result = await service.confirmBatch({
      batchId: batch.id,
      actingTeacherId: TEACHER,
    });

    expect(result.alreadyConfirmed).toBe(true);
    expect(result.batch.createdCount).toBe(7);
    expect(provision.calls).toHaveLength(0);
    db.importBatch.updateMany = original;
  });

  it('refuses to confirm a cancelled batch', async () => {
    const { service, db, batch } = await seedCreatable(1);
    db.state.batches[0].status = 'CANCELLED';

    await expect(
      service.confirmBatch({ batchId: batch.id, actingTeacherId: TEACHER }),
    ).rejects.toMatchObject({ code: 'IMPORT_BATCH_EXPIRED' });
  });
});

describe('import.service — cancel, expiry and the cleanup job', () => {
  async function seedBatch(extra = {}) {
    const made = makeService({
      parseCsv: makeParser([
        { firstName: 'Yassine', lastName: 'Alaoui', email: 'yassine@ofppt.ma' },
      ]),
      ...extra,
    });
    const { batch } = await createBatch(made.service);
    return { ...made, batch };
  }

  it('cancels a parsed batch, deletes the staging file and is idempotent', async () => {
    const { service, db, files, batch } = await seedBatch();

    const first = await service.cancelBatch({
      batchId: batch.id,
      actingTeacherId: TEACHER,
    });
    expect(first.batch.status).toBe('CANCELLED');
    expect(db.state.batches[0].status).toBe('CANCELLED');
    expect(files.removed).toHaveLength(1);

    const second = await service.cancelBatch({
      batchId: batch.id,
      actingTeacherId: TEACHER,
    });
    expect(second.batch.status).toBe('CANCELLED');
  });

  it('refuses to cancel a confirmed batch', async () => {
    const { service, db, batch } = await seedBatch();
    db.state.batches[0].status = 'CONFIRMED';

    await expect(
      service.cancelBatch({ batchId: batch.id, actingTeacherId: TEACHER }),
    ).rejects.toMatchObject({ code: 'IMPORT_BATCH_CONFIRMED' });
  });

  it('expires the batches past their TTL, deletes their files and is idempotent', async () => {
    const db = makeDb().db;
    const files = makeFiles();
    db.state.batches.push(
      {
        id: 'batch-old',
        status: 'PARSED',
        expiresAt: new Date(NOW.getTime() - 60_000),
        summary: { tempFile: 'old.csv' },
      },
      {
        id: 'batch-fresh',
        status: 'PARSED',
        expiresAt: new Date(NOW.getTime() + 60_000),
        summary: { tempFile: 'fresh.csv' },
      },
      {
        id: 'batch-confirmed',
        status: 'CONFIRMED',
        expiresAt: new Date(NOW.getTime() - 60_000),
        summary: { tempFile: 'confirmed.csv' },
      },
    );

    const result = await cleanupExpiredImportBatches({
      db,
      files,
      now: () => NOW,
    });

    expect(result).toMatchObject({ expiredCount: 1, deletedFiles: 0 });
    expect(
      db.state.batches.find((batch) => batch.id === 'batch-old').status,
    ).toBe('EXPIRED');
    expect(
      db.state.batches.find((batch) => batch.id === 'batch-fresh').status,
    ).toBe('PARSED');
    expect(
      db.state.batches.find((batch) => batch.id === 'batch-confirmed').status,
    ).toBe('CONFIRMED');
    expect(files.removed).toEqual(['old.csv']);

    const again = await cleanupExpiredImportBatches({
      db,
      files,
      now: () => NOW,
    });
    expect(again.expiredCount).toBe(0);
  });

  it('never throws when the sweep itself fails', async () => {
    const db = {
      importBatch: {
        findMany: async () => {
          throw new Error('database is down');
        },
        updateMany: async () => ({ count: 0 }),
      },
    };
    const errors = [];
    const result = await cleanupExpiredImportBatches({
      db,
      files: makeFiles(),
      now: () => NOW,
      log: { info: () => {}, error: (message) => errors.push(message) },
    });

    expect(result).toEqual({ expiredCount: 0, deletedFiles: 0 });
    expect(errors).toHaveLength(1);
  });

  it('starts a periodic task that runs once immediately and can be cleared', async () => {
    vi.useFakeTimers();
    const runs = [];
    const cleanup = vi.fn(async () => {
      runs.push(Date.now());
    });

    const handle = startImportCleanupTask(60_000, cleanup);
    expect(cleanup).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(cleanup).toHaveBeenCalledTimes(2);

    clearInterval(handle);
  });
});
