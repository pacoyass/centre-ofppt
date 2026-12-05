import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  checkExistingUserEmailConflict,
  EMAIL_CONFLICT_CODE,
  EMAIL_CONFLICT_FIELD,
  EMAIL_CONFLICT_MESSAGE,
  EMAIL_CONFLICT_RESOLUTION,
  emailConflictValidationError,
  isEmailConflictRow,
  isEmailConflictViolation,
  isResolutionLegalForRow,
  normalizeImportEmail,
  normalizeImportName,
  normalizeImportStudentNumber,
  REQUIRED_IMPORT_FIELDS,
  validateImportRow,
  validateImportRows,
} from '../services/import-validator.js';

/**
 * Phase 3.4 — existing-user email conflict (`BR-3.18a`, `O-5` option 1, owner-ratified 2026-11-06).
 *
 * Every test here is DB-free: the module takes its only database read as an injected port, so a plain
 * `vi.fn()` stands in for `prisma.user.findUnique`. Nothing below proves PostgreSQL behaviour, and the
 * race-condition tests exercise the translation of a unique-constraint error, not a real concurrent
 * write. Real concurrency remains unverified by design (database-backed verification is deferred,
 * `phase_0_2_3_owner_decisions.md` § 17 decision 7).
 */

const CONFLICT = {
  field: 'email',
  code: 'STUDENT_EMAIL_TAKEN',
  message: 'A user with this email already exists',
};

/** A port that always answers with `user`, so the lookup can be inspected afterwards. */
const lookupReturning = (user) => vi.fn(async () => user);

const lookupFor = (rawEmail, user) =>
  checkExistingUserEmailConflict(rawEmail, {
    findUserByEmail: lookupReturning(user),
  });

describe('import-validator — existing-user email conflict (BR-3.18a)', () => {
  it('rejects a row whose email belongs to an active user', async () => {
    const result = await lookupFor('s.bennani@ofppt.ma', {
      id: 'user-active',
      isActive: true,
    });

    expect(result.email).toBe('s.bennani@ofppt.ma');
    expect(result.validationError).toEqual(CONFLICT);
  });

  it('rejects a row whose email belongs to an inactive user', async () => {
    const result = await lookupFor('s.bennani@ofppt.ma', {
      id: 'user-inactive',
      isActive: false,
      deletedAt: new Date('2025-01-01T00:00:00.000Z'),
    });

    expect(result.validationError).toEqual(CONFLICT);
  });

  it('rejects a row whose email belongs to a user with another role', async () => {
    const result = await lookupFor('teacher@ofppt.ma', {
      id: 'user-teacher',
      role: 'TEACHER',
    });

    expect(result.validationError).toEqual(CONFLICT);
  });

  it('treats active, inactive, foreign-role and privileged owners identically', async () => {
    const owners = [
      { id: 'a', isActive: true },
      { id: 'b', isActive: false },
      { id: 'c', role: 'TEACHER' },
      { id: 'd', role: 'SUPERADMIN' },
    ];

    const outcomes = await Promise.all(
      owners.map((owner) => lookupFor('same@ofppt.ma', owner)),
    );

    for (const outcome of outcomes) {
      expect(outcome).toEqual({
        email: 'same@ofppt.ma',
        validationError: CONFLICT,
      });
    }
  });

  it('looks the email up without any status, role or soft-delete filter', async () => {
    const findUserByEmail = lookupReturning(null);

    await checkExistingUserEmailConflict('S.Bennani@OFPPT.ma', {
      findUserByEmail,
    });

    expect(findUserByEmail).toHaveBeenCalledTimes(1);
    const [where] = findUserByEmail.mock.calls[0];
    // The whole predicate: `User.email` is a single-column unique index, so there is nothing to add.
    expect(where).toEqual({ email: 's.bennani@ofppt.ma' });
    expect(Object.keys(where)).toEqual(['email']);
  });

  it('lets a row through when no user owns the email', async () => {
    const result = await lookupFor('new.student@ofppt.ma', null);

    expect(result).toEqual({
      email: 'new.student@ofppt.ma',
      validationError: null,
    });
  });

  it('normalises case and surrounding whitespace before comparing', async () => {
    const findUserByEmail = lookupReturning(null);

    const result = await checkExistingUserEmailConflict(
      '  Y.Elamrani@OFPPT.MA  ',
      { findUserByEmail },
    );

    expect(result.email).toBe('y.elamrani@ofppt.ma');
    expect(findUserByEmail).toHaveBeenCalledWith({
      email: 'y.elamrani@ofppt.ma',
    });
  });

  it('normalises exactly like the rest of the project', () => {
    expect(normalizeImportEmail('  A.B@Ofppt.MA ')).toBe('a.b@ofppt.ma');
    expect(normalizeImportEmail('already@lower.ma')).toBe('already@lower.ma');
    expect(normalizeImportEmail('x@y.ma\t')).toBe('x@y.ma');
    expect(normalizeImportEmail('')).toBeNull();
    expect(normalizeImportEmail('   ')).toBeNull();
    expect(normalizeImportEmail(null)).toBeNull();
    expect(normalizeImportEmail(undefined)).toBeNull();
  });
});

describe('import-validator — the rejected row stays inert', () => {
  it('returns only an email and a validation error, never a user', async () => {
    const result = await lookupFor('s.bennani@ofppt.ma', {
      id: 'user-active',
      email: 's.bennani@ofppt.ma',
    });

    expect(Object.keys(result).sort()).toEqual(['email', 'validationError']);
    expect(Object.keys(result.validationError).sort()).toEqual([
      'code',
      'field',
      'message',
    ]);
  });

  it('offers no write path: the injected port is read once and discarded', async () => {
    const findUserByEmail = lookupReturning({ id: 'user-active' });

    await checkExistingUserEmailConflict('s.bennani@ofppt.ma', {
      findUserByEmail,
    });

    // One read, one call: the module has no create/update port at all, so it cannot create or
    // modify a User, a StudentProfile or an Enrollment for the rejected row.
    expect(findUserByEmail).toHaveBeenCalledTimes(1);
    expect(Object.keys(findUserByEmail.mock.calls[0][0])).toEqual(['email']);
  });

  it('never echoes the owner identity, role or status', async () => {
    const result = await lookupFor('admin@ofppt.ma', {
      id: 'user-superadmin',
      email: 'admin@ofppt.ma',
      role: 'SUPERADMIN',
      isActive: false,
    });

    // The row's own email is echoed by design — it is the row's data, not the account's. What must
    // never appear is anything that identifies or characterises the owning account.
    expect(result.email).toBe('admin@ofppt.ma');

    const serialized = JSON.stringify(result);
    for (const secret of [
      'user-superadmin',
      'SUPERADMIN',
      'password',
      'isActive',
      'deletedAt',
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(result.validationError.message).toBe(EMAIL_CONFLICT_MESSAGE);
    expect(result.validationError.code).toBe(EMAIL_CONFLICT_CODE);
    expect(result.validationError.field).toBe(EMAIL_CONFLICT_FIELD);
  });
});

describe('import-validator — concurrent unique-constraint conflict', () => {
  it('recognises a P2002 raised on the email column', () => {
    expect(
      isEmailConflictViolation({
        code: 'P2002',
        meta: { target: ['email'] },
      }),
    ).toBe(true);
    expect(
      isEmailConflictViolation({ code: 'P2002', meta: { target: 'email' } }),
    ).toBe(true);
    expect(
      isEmailConflictViolation({
        code: 'P2002',
        meta: { target: ['email', 'tenantId'] },
      }),
    ).toBe(true);
    expect(
      isEmailConflictViolation({
        code: 'P2002',
        meta: { target: 'users_email_key' },
      }),
    ).toBe(true);
  });

  it('does not relabel other failures as an email conflict', () => {
    expect(
      isEmailConflictViolation({
        code: 'P2002',
        meta: { target: ['studentNumberNormalized'] },
      }),
    ).toBe(false);
    expect(isEmailConflictViolation({ code: 'P2001' })).toBe(false);
    expect(isEmailConflictViolation(new Error('connection lost'))).toBe(false);
    expect(isEmailConflictViolation(null)).toBe(false);
    expect(isEmailConflictViolation(undefined)).toBe(false);
  });

  it('produces the same payload as the pre-check, so the paths cannot drift', async () => {
    const fromPreCheck = await lookupFor('s.bennani@ofppt.ma', { id: 'u1' });
    const fromWrite = emailConflictValidationError();

    expect(fromWrite).toEqual(fromPreCheck.validationError);
    expect(fromWrite).toEqual(CONFLICT);
    expect(fromWrite).not.toBe(fromPreCheck.validationError);
  });
});

describe('import-validator — rows without an email keep their current behaviour', () => {
  it.each([
    ['an empty string', ''],
    ['whitespace only', '   '],
    ['null', null],
    ['undefined', undefined],
  ])('treats %s as "no email" and never looks anything up', async (_label, email) => {
    const findUserByEmail = lookupReturning({ id: 'never-returned' });

    const result = await checkExistingUserEmailConflict(email, {
      findUserByEmail,
    });

    expect(result).toEqual({ email: null, validationError: null });
    expect(findUserByEmail).not.toHaveBeenCalled();
  });
});

describe('import-validator — port wiring fails closed', () => {
  it('refuses to run without a lookup port instead of passing every row', async () => {
    await expect(
      checkExistingUserEmailConflict('s.bennani@ofppt.ma', {}),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      checkExistingUserEmailConflict('s.bennani@ofppt.ma'),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      checkExistingUserEmailConflict('s.bennani@ofppt.ma', {
        findUserByEmail: 'not-a-function',
      }),
    ).rejects.toBeInstanceOf(TypeError);
  });

  it('propagates a lookup failure instead of reporting "no conflict"', async () => {
    const findUserByEmail = vi.fn(async () => {
      throw new Error('connection lost');
    });

    await expect(
      checkExistingUserEmailConflict('s.bennani@ofppt.ma', {
        findUserByEmail,
      }),
    ).rejects.toThrow('connection lost');
  });
});

/**
 * Phase 3.4 — field validation, duplicate classification and default resolutions
 * (`BR-3.14`–`BR-3.17`, `DEC-2`, `DEC-10`, owner decisions 2026-11-07 § 23.2–23.3).
 *
 * DB-free: every database read is an injected port answering from a plain object, so nothing here
 * proves PostgreSQL behaviour, row counts, or what roadmap item 3.5 persists. The ports are asserted
 * to receive exactly the documented `where` clauses; no role, status or privilege is ever inspected.
 */

const CLASS_GROUP_ID = 'class-group-1';

/** A valid candidate row; every test overrides only what it exercises. */
const candidateRow = (overrides = {}) => ({
  rowNumber: 1,
  firstName: 'Salma',
  lastName: 'Bennani',
  email: 's.bennani@ofppt.ma',
  studentNumber: null,
  ...overrides,
});

/** Three ports with fixed answers, so a test can assert both the result and the exact clauses used. */
const portsFor = ({ user = null, profile = null, active = null } = {}) => ({
  classGroupId: CLASS_GROUP_ID,
  findUserByEmail: vi.fn(async () => user),
  findProfileByStudentNumber: vi.fn(async () => profile),
  findActiveEnrollment: vi.fn(async () => active),
});

const PROFILE = {
  id: 'profile-1',
  firstName: 'Salma',
  lastName: 'Bennani',
  studentNumberNormalized: 'ST-0001',
};

const emailError = (message) => ({ field: 'email', message });

describe('import-validator — required fields and email rules (BR-3.14, BR-3.15)', () => {
  it('requires exactly the three documented fields', () => {
    expect([...REQUIRED_IMPORT_FIELDS]).toEqual([
      'firstName',
      'lastName',
      'email',
    ]);
  });

  it('reports every missing required field on a blank row', async () => {
    const ports = portsFor();
    const result = await validateImportRow(
      candidateRow({ firstName: '', lastName: '   ', email: null }),
      ports,
    );

    expect(result.validationErrors.map((error) => error.field)).toEqual([
      'firstName',
      'lastName',
      'email',
    ]);
    expect(result.validationErrors.map((error) => error.message)).toEqual([
      'First name is required.',
      'Last name is required.',
      'Email is required.',
    ]);
    expect(result.duplicateKind).toBeNull();
    expect(result.resolution).toBe('PENDING');
  });

  it('treats a whitespace-only cell as absent', async () => {
    const result = await validateImportRow(
      candidateRow({ firstName: ' \t ' }),
      portsFor(),
    );

    expect(result.validationErrors).toEqual([
      { field: 'firstName', message: 'First name is required.' },
    ]);
  });

  it('does not require a student number and does not classify it as a duplicate', async () => {
    const ports = portsFor();
    const result = await validateImportRow(candidateRow(), ports);

    expect(result.validationErrors).toEqual([]);
    expect(result.values).toEqual({
      firstName: 'Salma',
      lastName: 'Bennani',
      email: 's.bennani@ofppt.ma',
      studentNumber: null,
    });
    expect(result.duplicateKind).toBe('NONE');
    expect(result.resolution).toBe('PENDING');
    expect(ports.findProfileByStudentNumber).not.toHaveBeenCalled();
    expect(ports.findActiveEnrollment).not.toHaveBeenCalled();
  });

  it('normalises the email before storing it and before looking it up', async () => {
    const ports = portsFor();
    const result = await validateImportRow(
      candidateRow({ email: '  S.Bennani@OFPPT.MA ' }),
      ports,
    );

    expect(result.values.email).toBe('s.bennani@ofppt.ma');
    expect(ports.findUserByEmail).toHaveBeenCalledExactlyOnceWith({
      email: 's.bennani@ofppt.ma',
    });
  });

  it('accepts an address of exactly the length cap', async () => {
    const local = 'a'.repeat(254 - '@ofppt.ma'.length);
    const email = `${local}@ofppt.ma`;
    expect(email).toHaveLength(254);

    const result = await validateImportRow(candidateRow({ email }), portsFor());

    expect(result.validationErrors).toEqual([]);
  });

  it('rejects an address above the length cap without probing it', async () => {
    const ports = portsFor();
    const result = await validateImportRow(
      candidateRow({ email: `${'a'.repeat(250)}@ofppt.ma` }),
      ports,
    );

    expect(result.validationErrors).toEqual([
      emailError('Email must be at most 254 characters.'),
    ]);
    expect(ports.findUserByEmail).not.toHaveBeenCalled();
  });

  it.each([
    'not-an-email',
    'missing@domain',
    'two@@ofppt.ma',
    'spaced address@ofppt.ma',
    '@ofppt.ma',
  ])('rejects the malformed address %s without probing it', async (email) => {
    const ports = portsFor();
    const result = await validateImportRow(candidateRow({ email }), ports);

    expect(result.validationErrors).toEqual([
      emailError('Email is not a valid email address.'),
    ]);
    expect(ports.findUserByEmail).not.toHaveBeenCalled();
  });

  it('reports at most one email entry per row', async () => {
    const result = await validateImportRow(
      candidateRow({ email: `${'a'.repeat(300)}@ofppt.ma` }),
      portsFor(),
    );

    expect(result.validationErrors).toHaveLength(1);
  });

  it('reads the parser row container as well as a flat row', async () => {
    const parsedRow = {
      rowNumber: 7,
      raw: ['Salma', 'Bennani', 's.bennani@ofppt.ma'],
      values: {
        firstName: 'Salma',
        lastName: 'Bennani',
        email: 's.bennani@ofppt.ma',
        studentNumber: null,
      },
      validationErrors: [],
    };

    const result = await validateImportRow(parsedRow, portsFor());

    expect(result.rowNumber).toBe(7);
    expect(result.validationErrors).toEqual([]);
  });

  it('does not mutate the row it was given', async () => {
    const row = candidateRow({ email: '  S.BENNANI@ofppt.ma ' });
    const before = structuredClone(row);

    await validateImportRow(row, portsFor());

    expect(row).toEqual(before);
  });
});

describe('import-validator — email conflict is uniform and SKIP-only (§ 20.2, § 21, § 22)', () => {
  it('refuses a row whose email is owned, leaving it unclassified and unresolved', async () => {
    const ports = portsFor({ user: { id: 'user-1' } });
    const row = candidateRow({ studentNumber: 'ST-0001' });
    const result = await validateImportRow(row, ports);

    expect(result.validationErrors).toEqual([CONFLICT]);
    expect(result.emailConflict).toBe(true);
    expect(isEmailConflictRow(result)).toBe(true);
    // § 22.2/§ 22.4: the duplicate kind of a conflict row is undecided, so nothing is classified.
    expect(result.duplicateKind).toBeNull();
    expect(result.existingStudentProfileId).toBeNull();
    expect(result.resolution).toBe('PENDING');
    expect(ports.findProfileByStudentNumber).not.toHaveBeenCalled();
    expect(ports.findActiveEnrollment).not.toHaveBeenCalled();
  });

  it('produces an identical payload for an active, inactive, teacher and privileged owner', async () => {
    const owners = [
      { id: 'user-active', isActive: true, role: 'STUDENT' },
      {
        id: 'user-inactive',
        isActive: false,
        deletedAt: new Date('2025-01-01T00:00:00.000Z'),
      },
      { id: 'user-teacher', role: 'TEACHER' },
      { id: 'user-superadmin', role: 'SUPERADMIN' },
    ];

    const payloads = [];
    for (const owner of owners) {
      const result = await validateImportRow(
        candidateRow(),
        portsFor({ user: owner }),
      );
      payloads.push({
        validationErrors: result.validationErrors,
        duplicateKind: result.duplicateKind,
        resolution: result.resolution,
        emailConflict: result.emailConflict,
      });
    }

    for (const payload of payloads) {
      expect(payload).toEqual(payloads[0]);
      expect(JSON.stringify(payload)).not.toMatch(
        /role|status|active|teacher|admin|privileg|deleted/i,
      );
    }
  });

  it('accepts SKIP only, and no other resolution including PENDING', async () => {
    const result = await validateImportRow(
      candidateRow(),
      portsFor({ user: { id: 'user-1' } }),
    );

    expect(isResolutionLegalForRow(result, EMAIL_CONFLICT_RESOLUTION)).toBe(
      true,
    );
    for (const illegal of [
      'CREATE',
      'ENROLL_EXISTING',
      'UPDATE_EXISTING',
      'PENDING',
      'skip',
      null,
    ]) {
      expect(isResolutionLegalForRow(result, illegal)).toBe(false);
    }
  });

  it('restricts only conflict rows, leaving BR-3.17’s remaining menu to the service layer', async () => {
    const clean = await validateImportRow(candidateRow(), portsFor());

    expect(isEmailConflictRow(clean)).toBe(false);
    for (const resolution of [
      'CREATE',
      'ENROLL_EXISTING',
      'UPDATE_EXISTING',
      'SKIP',
    ]) {
      expect(isResolutionLegalForRow(clean, resolution)).toBe(true);
    }
  });

  it('keeps the conflict primary when the same row is also an in-file duplicate', async () => {
    const earlier = candidateRow({ rowNumber: 1 });
    const ports = portsFor({ user: { id: 'user-1' } });
    const result = await validateImportRow(candidateRow({ rowNumber: 2 }), {
      ...ports,
      earlierRows: [earlier],
    });

    // § 22.3: the conflict is the row's only reported error and its only legal resolution; the
    // secondary in-file information is unspecified, so it is not emitted.
    expect(result.validationErrors).toEqual([CONFLICT]);
    expect(result.duplicateKind).toBeNull();
    expect(isResolutionLegalForRow(result, 'SKIP')).toBe(true);
    expect(isResolutionLegalForRow(result, 'CREATE')).toBe(false);
  });
});

describe('import-validator — DEC-2 student number normalisation', () => {
  it.each([
    ['  st-0001  ', 'ST-0001'],
    ['st   0001', 'ST 0001'],
    ['st\t0001', 'ST 0001'],
    ['St-0001', 'ST-0001'],
    ['   ', null],
    ['', null],
    [null, null],
    [undefined, null],
    [12345, '12345'],
  ])('normalises %p to %p (trim, collapse, uppercase)', (input, expected) => {
    expect(normalizeImportStudentNumber(input)).toBe(expected);
  });

  it('looks the number up in its DEC-2 form and never writes it to the profile', async () => {
    const ports = portsFor({ profile: PROFILE });
    const result = await validateImportRow(
      candidateRow({ studentNumber: ' st-0001 ' }),
      ports,
    );

    expect(ports.findProfileByStudentNumber).toHaveBeenCalledExactlyOnceWith({
      studentNumberNormalized: 'ST-0001',
    });
    // DEC-4: the number is a lookup key; the row keeps what the file said, trimmed only.
    expect(result.values.studentNumber).toBe('st-0001');
  });
});

describe('import-validator — non-email profile match and its two classifications (§ 23.2)', () => {
  it('classifies EXISTING_STUDENT and defaults to ENROLL_EXISTING when the name agrees', async () => {
    const ports = portsFor({ profile: PROFILE });
    const result = await validateImportRow(
      candidateRow({ studentNumber: 'ST-0001' }),
      ports,
    );

    expect(result.duplicateKind).toBe('EXISTING_STUDENT');
    expect(result.resolution).toBe('ENROLL_EXISTING');
    expect(result.existingStudentProfileId).toBe('profile-1');
    expect(result.validationErrors).toEqual([]);
    expect(ports.findActiveEnrollment).toHaveBeenCalledExactlyOnceWith({
      studentProfileId: 'profile-1',
      classGroupId: CLASS_GROUP_ID,
    });
  });

  it('classifies ALREADY_ENROLLED and defaults to SKIP when the profile is active in the class', async () => {
    const ports = portsFor({
      profile: PROFILE,
      active: { id: 'enrollment-1' },
    });
    const result = await validateImportRow(
      candidateRow({ studentNumber: 'ST-0001' }),
      ports,
    );

    expect(result.duplicateKind).toBe('ALREADY_ENROLLED');
    expect(result.resolution).toBe('SKIP');
    expect(result.existingStudentProfileId).toBe('profile-1');
  });

  it('keeps ALREADY_ENROLLED at SKIP even when the names disagree', async () => {
    const ports = portsFor({
      profile: { ...PROFILE, lastName: 'Autre' },
      active: { id: 'enrollment-1' },
    });
    const result = await validateImportRow(
      candidateRow({ studentNumber: 'ST-0001' }),
      ports,
    );

    expect(result.duplicateKind).toBe('ALREADY_ENROLLED');
    expect(result.resolution).toBe('SKIP');
  });

  it('reports NONE when no committed profile carries the number', async () => {
    const ports = portsFor();
    const result = await validateImportRow(
      candidateRow({ studentNumber: 'ST-9999' }),
      ports,
    );

    expect(result.duplicateKind).toBe('NONE');
    expect(result.resolution).toBe('PENDING');
    expect(result.existingStudentProfileId).toBeNull();
    expect(ports.findActiveEnrollment).not.toHaveBeenCalled();
  });

  it('does not match a profile when the row carries no number at all', async () => {
    const ports = portsFor({ profile: PROFILE });
    const result = await validateImportRow(candidateRow(), ports);

    expect(result.duplicateKind).toBe('NONE');
    expect(ports.findProfileByStudentNumber).not.toHaveBeenCalled();
  });

  it('refuses to treat the email as a matching key', async () => {
    const ports = portsFor({ user: null, profile: PROFILE });
    const result = await validateImportRow(
      candidateRow({ email: 'other@ofppt.ma' }),
      ports,
    );

    // The email is not owned and does not match; without a number there is no existing-student path.
    expect(result.duplicateKind).toBe('NONE');
    expect(result.resolution).toBe('PENDING');
    expect(ports.findProfileByStudentNumber).not.toHaveBeenCalled();
  });
});

describe('import-validator — DEC-10 name comparison (§ 23.3)', () => {
  it('collapses inner whitespace without inventing an agreement', async () => {
    const ports = portsFor({ profile: PROFILE });
    const result = await validateImportRow(
      candidateRow({
        firstName: '  SALMA ',
        lastName: 'Ben  nani',
        studentNumber: 'ST-0001',
      }),
      ports,
    );

    // 'Ben  nani' collapses to 'ben nani', which is not 'bennani' — the collapse must not invent a
    // match: only whitespace differences that vanish under collapse agree.
    expect(result.duplicateKind).toBe('EXISTING_STUDENT');
    expect(result.resolution).toBe('PENDING');
  });

  it('accepts agreement across case and repeated whitespace', async () => {
    const ports = portsFor({
      profile: { ...PROFILE, firstName: 'Salma', lastName: 'Ben Nani' },
    });
    const result = await validateImportRow(
      candidateRow({
        firstName: 'SALMA',
        lastName: 'ben   nani',
        studentNumber: 'ST-0001',
      }),
      ports,
    );

    expect(result.resolution).toBe('ENROLL_EXISTING');
  });

  it('leaves the row without a default when the first name disagrees', async () => {
    const ports = portsFor({ profile: PROFILE });
    const result = await validateImportRow(
      candidateRow({ firstName: 'Yassine', studentNumber: 'ST-0001' }),
      ports,
    );

    expect(result.duplicateKind).toBe('EXISTING_STUDENT');
    expect(result.resolution).toBe('PENDING');
  });

  it('does not fold accents, punctuation or token order', async () => {
    const cases = [
      { firstName: 'Aïcha', lastName: 'Bennani' },
      { firstName: 'Salma', lastName: 'Ben-Nani' },
      { firstName: 'Bennani', lastName: 'Salma' },
    ];

    for (const overrides of cases) {
      const result = await validateImportRow(
        candidateRow({ ...overrides, studentNumber: 'ST-0001' }),
        portsFor({ profile: PROFILE }),
      );
      expect(result.duplicateKind).toBe('EXISTING_STUDENT');
      expect(result.resolution).toBe('PENDING');
    }
  });

  it('treats a missing profile name as a disagreement rather than a match', async () => {
    const ports = portsFor({ profile: { ...PROFILE, firstName: null } });
    const result = await validateImportRow(
      candidateRow({ studentNumber: 'ST-0001' }),
      ports,
    );

    expect(result.duplicateKind).toBe('EXISTING_STUDENT');
    expect(result.resolution).toBe('PENDING');
  });

  it('normalises names for comparison only, never for storage', () => {
    expect(normalizeImportName('  SALMA  ')).toBe('salma');
    expect(normalizeImportName('Ben   Nani')).toBe('ben nani');
    expect(normalizeImportName('   ')).toBeNull();
    expect(normalizeImportName(undefined)).toBeNull();
  });
});

describe('import-validator — in-file duplicates (BR-3.16, BR-3.17)', () => {
  it('classifies a repeated email as IN_FILE and defaults to SKIP', async () => {
    const result = await validateImportRow(candidateRow({ rowNumber: 2 }), {
      ...portsFor(),
      earlierRows: [candidateRow({ rowNumber: 1 })],
    });

    expect(result.duplicateKind).toBe('IN_FILE');
    expect(result.resolution).toBe('SKIP');
    expect(result.validationErrors).toEqual([]);
  });

  it('matches a repeated number even when the emails differ', async () => {
    const result = await validateImportRow(
      candidateRow({
        rowNumber: 2,
        email: 'autre@ofppt.ma',
        studentNumber: ' st-0001 ',
      }),
      {
        ...portsFor(),
        earlierRows: [candidateRow({ rowNumber: 1, studentNumber: 'ST-0001' })],
      },
    );

    expect(result.duplicateKind).toBe('IN_FILE');
    expect(result.resolution).toBe('SKIP');
  });

  it('does not look ahead: a row is compared only with the rows above it', async () => {
    const ports = portsFor();
    const first = await validateImportRow(candidateRow({ rowNumber: 1 }), {
      ...ports,
      earlierRows: [],
    });
    const second = await validateImportRow(candidateRow({ rowNumber: 2 }), {
      ...ports,
      earlierRows: [candidateRow({ rowNumber: 1 })],
    });

    expect(first.duplicateKind).toBe('NONE');
    expect(second.duplicateKind).toBe('IN_FILE');
  });

  it('never treats a blank value as a duplicate of another blank value', async () => {
    const result = await validateImportRow(
      candidateRow({
        rowNumber: 2,
        firstName: 'Autre',
        lastName: 'Eleve',
        email: 'autre@ofppt.ma',
        studentNumber: '   ',
      }),
      {
        ...portsFor(),
        earlierRows: [
          candidateRow({
            rowNumber: 1,
            firstName: 'Sans',
            lastName: 'Email',
            email: null,
            studentNumber: '',
          }),
        ],
      },
    );

    expect(result.duplicateKind).toBe('NONE');
  });

  it('prefers IN_FILE over a profile match', async () => {
    const ports = portsFor({
      profile: PROFILE,
      active: { id: 'enrollment-1' },
    });
    const result = await validateImportRow(
      candidateRow({ rowNumber: 2, studentNumber: 'ST-0001' }),
      { ...ports, earlierRows: [candidateRow({ rowNumber: 1 })] },
    );

    expect(result.duplicateKind).toBe('IN_FILE');
    expect(result.resolution).toBe('SKIP');
    expect(ports.findProfileByStudentNumber).not.toHaveBeenCalled();
  });

  it.each([
    [
      'the same email in different case and padding',
      { email: ' S.BENNANI@ofppt.ma ' },
    ],
    [
      'the same number written differently',
      { email: 'autre@ofppt.ma', studentNumber: 'st - 0001' },
    ],
  ])('detects %s as an in-file duplicate', async (_label, overrides) => {
    const result = await validateImportRow(
      candidateRow({ rowNumber: 2, ...overrides }),
      {
        ...portsFor(),
        earlierRows: [
          candidateRow({ rowNumber: 1, studentNumber: 'ST - 0001' }),
        ],
      },
    );

    expect(result.duplicateKind).toBe('IN_FILE');
    expect(result.resolution).toBe('SKIP');
  });
});

describe('import-validator — batch order and revalidation (BR-3.16, BR-3.20)', () => {
  it('classifies only the later occurrence and preserves input order', async () => {
    const rows = [
      candidateRow({ rowNumber: 1, email: 'a@ofppt.ma' }),
      candidateRow({ rowNumber: 2, email: 'b@ofppt.ma' }),
      candidateRow({ rowNumber: 3, email: 'A@OFPPT.MA' }),
    ];

    const { rows: results } = await validateImportRows(rows, portsFor());

    expect(results.map((result) => result.rowNumber)).toEqual([1, 2, 3]);
    expect(results.map((result) => result.duplicateKind)).toEqual([
      'NONE',
      'NONE',
      'IN_FILE',
    ]);
    expect(results.map((result) => result.resolution)).toEqual([
      'PENDING',
      'PENDING',
      'SKIP',
    ]);
  });

  it('revalidates a corrected row against the same earlier rows', async () => {
    const earlierRows = [candidateRow({ rowNumber: 1 })];
    const broken = candidateRow({ rowNumber: 2, email: 'not-an-email' });

    const before = await validateImportRow(broken, {
      ...portsFor(),
      earlierRows,
    });
    expect(before.validationErrors).toHaveLength(1);
    expect(before.duplicateKind).toBeNull();

    const corrected = candidateRow({ rowNumber: 2, email: 'autre@ofppt.ma' });
    const after = await validateImportRow(corrected, {
      ...portsFor(),
      earlierRows,
    });
    expect(after.validationErrors).toEqual([]);
    expect(after.duplicateKind).toBe('NONE');
  });

  it('reclassifies a row once the duplicate above it is removed', async () => {
    const duplicated = candidateRow({ rowNumber: 2 });
    const ports = portsFor();

    const asDuplicate = await validateImportRow(duplicated, {
      ...ports,
      earlierRows: [candidateRow({ rowNumber: 1 })],
    });
    expect(asDuplicate.duplicateKind).toBe('IN_FILE');

    const alone = await validateImportRow(duplicated, {
      ...ports,
      earlierRows: [],
    });
    expect(alone.duplicateKind).toBe('NONE');
    expect(alone.resolution).toBe('PENDING');
  });

  it('returns one result per row for an empty batch', async () => {
    const { rows: results } = await validateImportRows([], portsFor());

    expect(results).toEqual([]);
  });
});

describe('import-validator — wiring and purity guards', () => {
  it.each([
    'classGroupId',
    'findUserByEmail',
    'findProfileByStudentNumber',
    'findActiveEnrollment',
  ])('refuses to run without %s', async (missing) => {
    const ports = portsFor();
    delete ports[missing];

    await expect(validateImportRow(candidateRow(), ports)).rejects.toThrow(
      TypeError,
    );
  });

  it('imports no Prisma client and opens no connection', () => {
    const source = readFileSync(
      new URL('../services/import-validator.js', import.meta.url),
      'utf8',
    );

    expect(source).not.toMatch(/from\s+['"][^'"]*prisma/i);
    expect(source).not.toMatch(/@prisma\/client/);
    expect(source).not.toMatch(
      /\$queryRaw|\$executeRaw|\$connect|\$transaction/,
    );
  });
});
