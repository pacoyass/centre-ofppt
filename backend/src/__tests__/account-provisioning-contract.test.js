import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { createAccount } from '../core/identity/create-account.js';

/**
 * The account-provisioning contract
 * (`docs/architecture/account_provisioning_contract.md`).
 *
 * Two halves, and the second is the one that matters:
 *
 * 1. **Behaviour** — `createAccount` writes `User` + `Profile` +
 *    `UserRoleAssignment` inside the caller's transaction and writes nothing
 *    else. No session, no device, no OAuth link.
 * 2. **Parity** — every path that creates a user produces those rows. This is
 *    the guard that stops the next creation path from repeating the invitation
 *    defect, and it is written as a source check because each path owns its own
 *    Prisma fake; a behavioural replica per path would be four copies of the same
 *    assertion, drifting independently.
 *
 * The student path is the known gap and is marked `it.fails()`: the test *passes*
 * while the gap exists and *fails* the moment it is closed, which forces the
 * marker to be flipped rather than forgotten.
 */

const SRC = path.resolve(import.meta.dirname, '..');

/** Strips block and line comments so a doc comment cannot satisfy an assertion. */
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
}

const source = (relativeToSrc) =>
  stripComments(fs.readFileSync(path.resolve(SRC, relativeToSrc), 'utf8'));

/**
 * The two shapes that satisfy the contract: the primitive, or a direct profile
 * write. Both count — what must not happen is neither.
 */
const CREATES_PROFILE = /profile\.create|createAccount\s*\(/;

/** A transaction client that records every call, in order. */
function fakeTx() {
  const calls = [];
  const tx = {
    user: {
      create: async ({ data }) => {
        calls.push({ model: 'User', op: 'create' });
        return { id: 'user-new', ...data };
      },
    },
    profile: {
      create: async ({ data }) => {
        calls.push({ model: 'Profile', op: 'create' });
        return { id: 'profile-new', ...data };
      },
    },
    userRoleAssignment: {
      upsert: async ({ where, create, update }) => {
        calls.push({ model: 'UserRoleAssignment', op: 'upsert' });
        return { id: 'assignment-new', ...where, ...create, ...update };
      },
    },
  };
  return { tx, calls };
}

describe('createAccount — the contract', () => {
  const base = {
    email: 'new.teacher@ofppt.ma',
    passwordHash: 'hashed',
    roleId: 'role-teacher',
    assignedById: 'inviter-1',
  };

  it('writes exactly User, Profile and UserRoleAssignment', async () => {
    const { tx, calls } = fakeTx();

    await createAccount({ tx, ...base });

    expect(calls.map((call) => call.model)).toEqual([
      'User',
      'Profile',
      'UserRoleAssignment',
    ]);
  });

  it('links the profile and the grant to the account it just created', async () => {
    const { tx } = fakeTx();
    const created = [];

    const recordingTx = {
      user: tx.user,
      profile: {
        create: async ({ data }) => {
          created.push({ profile: data });
          return data;
        },
      },
      userRoleAssignment: {
        upsert: async ({ where, create }) => {
          created.push({ assignment: { where, create } });
          return create;
        },
      },
    };

    const user = await createAccount({ tx: recordingTx, ...base });

    expect(created[0].profile.userId).toBe(user.id);
    expect(created[1].assignment.create.userId).toBe(user.id);
    expect(created[1].assignment.create.roleId).toBe('role-teacher');
    expect(created[1].assignment.create.assignedById).toBe('inviter-1');
  });

  it('grants idempotently, so a replayed acceptance cannot fail on a duplicate', async () => {
    const { tx } = fakeTx();
    const upserts = [];
    const recordingTx = {
      ...tx,
      userRoleAssignment: {
        upsert: async (args) => {
          upserts.push(args);
          return args.create;
        },
      },
    };

    await createAccount({ tx: recordingTx, ...base });

    expect(upserts).toHaveLength(1);
    expect(upserts[0].where).toEqual({
      userId_roleId: { userId: 'user-new', roleId: 'role-teacher' },
    });
    // An empty `update` keeps the original assigner on a replay.
    expect(upserts[0].update).toEqual({});
  });

  it('creates nothing that a session or an integration would own', async () => {
    // The contract's § 2.3: a RefreshToken here would be a session before any
    // login, and an Account row would claim an OAuth link that does not exist.
    const { tx } = fakeTx();
    let touched;

    const spyTx = new Proxy(tx, {
      get(target, model) {
        touched = model;
        return target[model];
      },
    });

    await createAccount({ tx: spyTx, ...base });

    expect(touched).toBe('userRoleAssignment'); // the last model touched
    for (const forbidden of [
      'refreshToken',
      'account',
      'userDevice',
      'authenticator',
      'verificationToken',
      'blacklistedToken',
    ]) {
      expect(tx).not.toHaveProperty(forbidden);
    }
  });

  it('carries the one-time credential instead of a usable password', async () => {
    const { tx } = fakeTx();
    const written = [];
    const recordingTx = {
      ...tx,
      user: {
        create: async ({ data }) => {
          written.push(data);
          return { id: 'user-new', ...data };
        },
      },
    };

    await createAccount({
      tx: recordingTx,
      email: 'student@ofppt.ma',
      passwordHash: 'unusable',
      temporaryPasswordHash: 'temp-hash',
      roleId: 'role-user',
    });

    expect(written[0]).toMatchObject({
      password: 'unusable',
      temporaryPasswordHash: 'temp-hash',
      isActive: true,
    });
  });

  it('defaults to an active, verified account', async () => {
    const { tx } = fakeTx();
    const written = [];
    const recordingTx = {
      ...tx,
      user: {
        create: async ({ data }) => {
          written.push(data);
          return { id: 'user-new', ...data };
        },
      },
    };

    await createAccount({ tx: recordingTx, ...base });

    expect(written[0].isActive).toBe(true);
    expect(written[0].emailVerified).toBeInstanceOf(Date);
  });

  it('leaves an unverified account unverified when asked', async () => {
    const { tx } = fakeTx();
    const written = [];
    const recordingTx = {
      ...tx,
      user: {
        create: async ({ data }) => {
          written.push(data);
          return { id: 'user-new', ...data };
        },
      },
    };

    await createAccount({ tx: recordingTx, ...base, emailVerified: null });

    expect(written[0].emailVerified).toBeNull();
  });
});

describe('createAccount — argument validation', () => {
  it.each([
    ['tx', { email: 'a@b.c', roleId: 'r' }],
    ['email', { tx: {}, roleId: 'r' }],
    ['roleId', { tx: {}, email: 'a@b.c' }],
    ['email', { tx: {}, email: '', roleId: 'r' }],
  ])('refuses a missing or empty %s before writing anything', async (field, args) => {
    const tx = {
      user: { create: vi.fn() },
      profile: { create: vi.fn() },
      userRoleAssignment: { upsert: vi.fn() },
    };

    await expect(
      createAccount({ ...args, ...(args.tx ? { tx } : {}) }),
    ).rejects.toThrow(new RegExp(`createAccount requires .${field}.`));

    expect(tx.user.create).not.toHaveBeenCalled();
    expect(tx.profile.create).not.toHaveBeenCalled();
  });

  it('marks a missing argument as a programmer error, not a request error', async () => {
    const error = await createAccount({ email: 'a@b.c', roleId: 'r' }).catch(
      (caught) => caught,
    );

    expect(error.statusCode).toBe(500);
    expect(error.isOperational).toBe(false);
    expect(error.code).toBe('ACCOUNT_PROVISIONING_INVALID');
  });
});

describe('creation-path parity — every path produces a Profile', () => {
  /**
   * The four real paths. `student provisioning` is the known gap: it creates the
   * account and the grant but no profile, which is why an invited student (and an
   * imported one) reached `/users/profile` in a state it answers with an error.
   */
  const PATHS = [
    {
      label: 'invitation acceptance',
      file: 'modules/auth/services/invitation.service.js',
    },
    {
      label: 'seed (demo accounts and dev teacher)',
      file: '../prisma/seed.js',
    },
    {
      label: 'test routes (development only)',
      file: 'modules/auth/routes/test.routes.js',
    },
  ];

  it.each(PATHS)('$label creates a Profile', ({ file }) => {
    expect(source(file)).toMatch(CREATES_PROFILE);
  });

  it('student provisioning creates a Profile', () => {
    // Flipped from `it.fails()` in Phase 2 (2026-11-27): the marker failed the
    // moment the gap closed, which is exactly what it was for.
    const student = source('modules/academics/services/student.service.js');

    expect(student).toMatch(CREATES_PROFILE);
  });

  it('no creation path writes an account without going through the seam', () => {
    // Flipped with the marker above: once the student path stopped writing its own
    // `user.create`, this started passing.
    // The regression this guards: two files each growing their own `user.create`
    // and quietly disagreeing about what a complete account needs.
    const offenders = [
      'modules/auth/services/invitation.service.js',
      'modules/academics/services/student.service.js',
    ].filter((file) => {
      const text = source(file);
      const createsUser = /user\.create\s*\(|user\.upsert\s*\(/.test(text);
      if (!createsUser) return false;
      // A path that still writes its own `user.create` must also write the
      // profile itself — until it is migrated to `createAccount`, which owns it.
      return !CREATES_PROFILE.test(text);
    });

    expect(offenders).toEqual([]);
  });
});
