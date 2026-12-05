import crypto from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../core/errors/errors.js';

/**
 * Mirrors `hashToken` in `core/utils/auth.js` without importing that module,
 * which refuses to load without PASETO keys. AA-3: only the digest is stored, so
 * fixtures must carry the digest a real row would carry.
 */
const hashToken = (token) =>
  crypto.createHash('sha256').update(token).digest('hex');

/**
 * Prisma ORM 7 stand-in for InvitationService.
 *
 * The service passes one argument object per query (`prisma.model.findMany({
 * where, ... })`), so this fake:
 *   1. evaluates the REAL `where` objects against an in-memory store, so an
 *      ownership regression surfaces as a wrong result set and not only as an
 *      assertion about an argument shape;
 *   2. records every argument (where, select, orderBy, write payload), so each
 *      assertion checks the query the service actually issues;
 *   3. exposes the delegates the service uses - `findUnique`, `findFirst`,
 *      `findMany`, `create`, `update`, `updateMany`, `delete`, `deleteMany`,
 *      `upsert`, `count` - plus `$transaction(fn)`, whose `tx` runs against the
 *      same store and is tagged `via: 'tx'`.
 */
const dbMock = vi.hoisted(() => ({
  calls: [],
  store: {
    TeamInvitation: [],
    User: [],
    Profile: [],
    UserRole: [],
    UserRoleAssignment: [],
    RolePermission: [],
    Permission: [],
  },
}));

vi.mock('../core/config/prisma.js', () => {
  /** Prisma delegate name -> in-memory store key (the model name). */
  const DELEGATES = {
    teamInvitation: 'TeamInvitation',
    user: 'User',
    // The acceptance transaction creates the profile row alongside the account:
    // without it an invited user reached `Profile not found` on every read.
    profile: 'Profile',
    userRole: 'UserRole',
    userRoleAssignment: 'UserRoleAssignment',
    rolePermission: 'RolePermission',
    permission: 'Permission',
  };

  const rowsOf = (model) => dbMock.store[model];

  const isOperatorObject = (value) =>
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    ['equals', 'in', 'not', 'gt', 'gte', 'lt', 'lte', 'contains'].some(
      (operator) => operator in value,
    );

  /**
   * Expands Prisma's compound-unique key (`userId_roleId: { userId, roleId }`)
   * into the underlying field equalities. A plain field key is left untouched.
   */
  const normalizeWhere = (where, row) => {
    const normalized = {};
    for (const [key, value] of Object.entries(where ?? {})) {
      if (key === 'AND' || key === 'OR' || key === 'NOT') {
        normalized[key] = value;
        continue;
      }
      if (
        !(key in row) &&
        key.includes('_') &&
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        !isOperatorObject(value)
      ) {
        for (const [field, fieldValue] of Object.entries(value)) {
          normalized[field] = fieldValue;
        }
        continue;
      }
      normalized[key] = value;
    }
    return normalized;
  };

  const matchField = (value, condition) => {
    if (condition === null || condition === undefined) {
      return value === null || value === undefined;
    }
    if (condition instanceof Date) {
      return value instanceof Date
        ? value.getTime() === condition.getTime()
        : value === condition;
    }
    if (typeof condition === 'object' && !Array.isArray(condition)) {
      if ('equals' in condition) {
        // Postgres honours `mode: 'insensitive'`; the fake must too, or a
        // case-insensitive lookup would appear to miss a row that the real
        // database would match.
        if (
          condition.mode === 'insensitive' &&
          typeof value === 'string' &&
          typeof condition.equals === 'string'
        ) {
          return value.toLowerCase() === condition.equals.toLowerCase();
        }
        return matchField(value, condition.equals);
      }
      if ('in' in condition) return condition.in.includes(value);
      if ('not' in condition) return !matchField(value, condition.not);
      if ('gt' in condition) return value > condition.gt;
      if ('gte' in condition) return value >= condition.gte;
      if ('lt' in condition) return value < condition.lt;
      if ('lte' in condition) return value <= condition.lte;
      if ('contains' in condition) {
        const source = String(value ?? '');
        const needle = String(condition.contains ?? '');
        return condition.mode === 'insensitive'
          ? source.toLowerCase().includes(needle.toLowerCase())
          : source.includes(needle);
      }
      throw new Error('fake: unsupported where operator');
    }
    return value === condition;
  };

  /** Evaluates a Prisma `where` object against a row. */
  const matches = (where, row) => {
    if (!where) return true;
    const normalized = normalizeWhere(where, row);
    return Object.entries(normalized).every(([key, condition]) => {
      if (key === 'AND') {
        const list = Array.isArray(condition) ? condition : [condition];
        return list.every((entry) => matches(entry, row));
      }
      if (key === 'OR') {
        return condition.some((entry) => matches(entry, row));
      }
      if (key === 'NOT') return !matches(condition, row);
      return matchField(row[key], condition);
    });
  };

  /** Applies a Prisma `orderBy` object. */
  const sortRows = (rows, orderBy) => {
    if (!orderBy || typeof orderBy !== 'object') return rows;
    const entries = Object.entries(orderBy);
    return [...rows].sort((left, right) => {
      for (const [field, direction] of entries) {
        const a = left[field];
        const b = right[field];
        if (a === b) continue;
        const result = a > b ? 1 : -1;
        return direction === 'desc' ? -result : result;
      }
      return 0;
    });
  };

  /** Mirrors `select`: only the requested columns/relations are returned. */
  const project = (model, row, select) => {
    if (!select || typeof select !== 'object') return row;
    const projected = {};
    for (const [key, value] of Object.entries(select)) {
      if (value === true) {
        projected[key] = row[key];
        continue;
      }
      // The nested relation select on a user: roleAssignments -> role.
      if (key === 'roleAssignments' && model === 'User') {
        projected.roleAssignments = rowsOf('UserRoleAssignment')
          .filter((assignment) => assignment.userId === row.id)
          .map((assignment) => ({
            ...assignment,
            role:
              rowsOf('UserRole').find(
                (role) => role.id === assignment.roleId,
              ) ?? null,
          }));
        continue;
      }
      throw new Error(`fake: unsupported select ${key}`);
    }
    return projected;
  };

  const client = (via) => {
    const handle = (model) => {
      const record = (op, args) => {
        dbMock.calls.push({ via, model, op, args });
      };
      const matching = (where) =>
        rowsOf(model).filter((row) => matches(where, row));

      return {
        findUnique: async ({ where, select } = {}) => {
          record('findUnique', { where, select });
          const row = matching(where)[0];
          return row ? project(model, row, select) : null;
        },
        findFirst: async ({ where, select, orderBy } = {}) => {
          record('findFirst', { where, select, orderBy });
          const row = sortRows(matching(where), orderBy)[0];
          return row ? project(model, row, select) : null;
        },
        findMany: async (args = {}) => {
          // The raw argument object is recorded, so a key the caller never sent
          // (for example `where`) stays absent instead of being materialised as
          // `undefined`.
          const { where, select, orderBy, skip, take } = args;
          record('findMany', args);
          const rows = sortRows(matching(where), orderBy);
          const from = skip ?? 0;
          const window =
            take === undefined
              ? rows.slice(from)
              : rows.slice(from, from + take);
          return window.map((row) => project(model, row, select));
        },
        count: async ({ where } = {}) => {
          record('count', { where });
          return matching(where).length;
        },
        create: async ({ data } = {}) => {
          record('create', { data });
          // Postgres applies the column defaults; TeamInvitation.status
          // defaults to PENDING, which the duplicate-pending guard reads back.
          const row = {
            id: `${model}-${rowsOf(model).length + 1}`,
            ...(model === 'TeamInvitation'
              ? { status: 'PENDING', createdAt: new Date() }
              : {}),
            ...data,
          };
          rowsOf(model).push(row);
          return row;
        },
        update: async ({ where, data } = {}) => {
          record('update', { where, data });
          const row = matching(where)[0];
          if (!row) throw new Error(`fake: ${model}.update matched no row`);
          Object.assign(row, data);
          return row;
        },
        updateMany: async ({ where, data } = {}) => {
          record('updateMany', { where, data });
          const rows = matching(where);
          for (const row of rows) Object.assign(row, data);
          return { count: rows.length };
        },
        delete: async ({ where } = {}) => {
          record('delete', { where });
          const index = rowsOf(model).findIndex((row) => matches(where, row));
          return index === -1 ? null : rowsOf(model).splice(index, 1)[0];
        },
        deleteMany: async ({ where } = {}) => {
          record('deleteMany', { where });
          const rows = matching(where);
          for (const row of rows) {
            rowsOf(model).splice(rowsOf(model).indexOf(row), 1);
          }
          return { count: rows.length };
        },
        upsert: async ({ where, create, update } = {}) => {
          record('upsert', { where, create, update });
          const existing = matching(where)[0];
          if (existing) {
            Object.assign(existing, update ?? {});
            return existing;
          }
          const row = { id: `${model}-${rowsOf(model).length + 1}`, ...create };
          rowsOf(model).push(row);
          return row;
        },
      };
    };

    const models = Object.fromEntries(
      Object.entries(DELEGATES).map(([delegate, model]) => [
        delegate,
        handle(model),
      ]),
    );

    return {
      ...models,
      $transaction: async (fn) => fn(client('tx')),
    };
  };

  return { default: client('db') };
});

const { emailMock, auditMock, state, policyMock } = vi.hoisted(() => ({
  emailMock: {
    // Mirrors the real guard: a provider failure is absorbed so the invitation
    // request itself is not reported as failed.
    bestEffort: async (_label, send) => {
      try {
        return await send();
      } catch {
        return false;
      }
    },
    sendTeamInvitation: vi.fn(),
  },
  auditMock: { log: vi.fn() },
  state: { user: null },
  policyMock: { assertPasswordNotBreached: vi.fn() },
}));

vi.mock('../core/utils/email.service.js', () => ({ EmailService: emailMock }));

// The breach check reaches out to HIBP. Replacing it keeps the suite offline and
// makes the "refused password must not consume the invitation" case testable.
vi.mock('../core/utils/password-policy.js', () => ({
  assertPasswordNotBreached: policyMock.assertPasswordNotBreached,
}));

vi.mock('../core/utils/audit.service.js', () => ({
  AuditAction: {
    USER_INVITED: 'USER_INVITED',
    INVITE_REVOKED: 'INVITE_REVOKED',
    INVITE_ACCEPTED: 'INVITE_ACCEPTED',
  },
  AuditService: auditMock,
}));

// Only the token check is replaced, so that a request can carry a chosen
// authorization context. `authorize` and `requirePermission` stay real.
vi.mock('../core/middlewares/auth.middleware.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    authenticate: (req, _res, next) => {
      req.user = state.user;
      next();
    },
  };
});

const { InvitationService } = await import(
  '../modules/auth/services/invitation.service.js'
);
const { errorHandler } = await import(
  '../core/middlewares/error.middleware.js'
);
const adminRouter = (await import('../modules/auth/routes/admin.routes.js'))
  .default;

const app = express();
app.use(express.json());
app.use('/api/admin', adminRouter);
app.use(errorHandler);

const STUDENT = {
  id: 'role-user',
  name: 'USER',
  description: 'Student',
};
const ADMIN_ROLE = {
  id: 'role-admin',
  name: 'ADMIN',
  description: 'Platform administrator',
};
const TEACHER_ROLE = {
  id: 'role-teacher',
  name: 'TEACHER',
  description: 'Professor',
};
const SUPERADMIN_ROLE = {
  id: 'role-superadmin',
  name: 'SUPERADMIN',
  description: 'Super administrator',
};

const STUDENT_EMAIL = 'student@example.com';
const TEACHER_A = 'teacher-a';
const TEACHER_B = 'teacher-b';
const ADMIN_USER = 'admin-1';
const SUPER_USER = 'super-1';

/** Builds the authorization context `authenticate` would have produced. */
function actor(roles, permissions = [], userId = 'actor-1') {
  return { userId, roles, role: roles[0] ?? null, permissions };
}

const invite = (
  role,
  inviterRoles,
  userId = 'actor-1',
  email = STUDENT_EMAIL,
) =>
  InvitationService.createInvitation(
    userId,
    email,
    role.id,
    actor(inviterRoles, [], userId),
  );

/** Recorded calls for one model and one operation. */
const callsFor = (model, op) =>
  dbMock.calls.filter((call) => call.model === model && call.op === op);

/** The argument object the last query on `model` handed to the client. */
const argsFor = (model, op) => callsFor(model, op).at(-1)?.args;

/** The `where` the last query on `model` handed to the database. */
const whereFor = (model, op) => argsFor(model, op)?.where;

/** Seeds an inviter row carrying secrets the response must never expose. */
function ensureInviter(id) {
  if (dbMock.store.User.some((user) => user.id === id)) return;
  dbMock.store.User.push({
    id,
    name: `Inviter ${id}`,
    email: `${id}@staff.example.com`,
    password: 'ARGON2-HASH-DO-NOT-LEAK',
    temporaryPasswordHash: 'TEMP-HASH-DO-NOT-LEAK',
    mfaSecret: 'MFA-SECRET-DO-NOT-LEAK',
  });
}

function ensureRole(id, name) {
  if (dbMock.store.UserRole.some((role) => role.id === id)) return;
  dbMock.store.UserRole.push({ id, name, description: `${name} role` });
}

let seededAt = 0;

function seedInvitation({
  id,
  invitedById,
  roleName = 'USER',
  status = 'PENDING',
  email = `invitee-${id}@example.com`,
}) {
  ensureInviter(invitedById);
  const roleId = `role-${roleName.toLowerCase()}`;
  ensureRole(roleId, roleName);

  seededAt += 1;

  const row = {
    id,
    email,
    status,
    invitedById,
    // `token` is the raw value the invitee would hold; `tokenHash` is all the
    // database ever stores (AA-3), so the service looks rows up by the digest.
    token: `tok-${id}`,
    tokenHash: hashToken(`tok-${id}`),
    roleId,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    createdAt: new Date(Date.now() + seededAt),
  };
  dbMock.store.TeamInvitation.push(row);
  return row;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.user = null;
  dbMock.calls.length = 0;
  for (const table of Object.values(dbMock.store)) table.length = 0;

  // Role fixtures replace the per-test `userRole.findUnique.mockResolvedValue`:
  // the service now selects the invited role by id, so the row it reads is the
  // fixture itself.
  dbMock.store.UserRole.push(
    STUDENT,
    ADMIN_ROLE,
    TEACHER_ROLE,
    SUPERADMIN_ROLE,
  );

  emailMock.sendTeamInvitation.mockResolvedValue(undefined);
  auditMock.log.mockResolvedValue(undefined);
  policyMock.assertPasswordNotBreached.mockResolvedValue({
    checked: true,
    breachCount: 0,
  });
});

describe('invitation creation rules', () => {
  it('lets the professor (TEACHER) invite a student', async () => {
    const created = await invite(STUDENT, ['TEACHER']);

    expect(created).toBeDefined();
    expect(callsFor('TeamInvitation', 'create')).toHaveLength(1);

    const createData = callsFor('TeamInvitation', 'create')[0].args.data;

    // AA-3: the row stores a SHA-256 digest, never the raw token.
    expect(createData.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.hasOwn(createData, 'token')).toBe(false);

    // v7 write shape: the row is wrapped in `data`.
    expect(createData).toEqual({
      email: STUDENT_EMAIL,
      roleId: STUDENT.id,
      tokenHash: createData.tokenHash,
      expiresAt: expect.any(Date),
      invitedById: 'actor-1',
    });
    // The digest is what the e-mailed link would hash to, so the invitation
    // that was just created is still acceptable with the raw token the caller
    // never sees.
    expect(created.tokenHash).toBe(createData.tokenHash);
    expect(created).not.toHaveProperty('token');
    // The nested `role` relation returned the full role row; it is attached
    // by assembly now, without a nested include.
    expect(created.role).toEqual(STUDENT);
    expect(created.status).toBe('PENDING');
  });

  it('refuses a TEACHER inviting an ADMIN', async () => {
    await expect(invite(ADMIN_ROLE, ['TEACHER'])).rejects.toThrow(
      'A teacher may only invite student accounts.',
    );
    expect(callsFor('TeamInvitation', 'create')).toHaveLength(0);
  });

  it('refuses a TEACHER inviting another TEACHER', async () => {
    await expect(invite(TEACHER_ROLE, ['TEACHER'])).rejects.toThrow(
      'Only a superadmin can invite a TEACHER.',
    );
    expect(callsFor('TeamInvitation', 'create')).toHaveLength(0);
  });

  it('refuses a TEACHER inviting a SUPERADMIN', async () => {
    await expect(invite(SUPERADMIN_ROLE, ['TEACHER'])).rejects.toThrow(
      'Only a superadmin can invite a SUPERADMIN.',
    );
    expect(callsFor('TeamInvitation', 'create')).toHaveLength(0);
  });

  it('still lets an ADMIN invite a student', async () => {
    await expect(invite(STUDENT, ['ADMIN'])).resolves.toBeDefined();
    expect(callsFor('TeamInvitation', 'create')).toHaveLength(1);
  });

  it('still lets a SUPERADMIN invite an ADMIN and a TEACHER', async () => {
    // Distinct recipients: the duplicate-pending guard is real, so the same
    // address twice in a row is refused by the service (the fake applies the
    // PENDING default the database would). The role rule is what is asserted.
    await expect(
      invite(ADMIN_ROLE, ['SUPERADMIN'], 'actor-1', 'new-admin@example.com'),
    ).resolves.toBeDefined();

    await expect(
      invite(
        TEACHER_ROLE,
        ['SUPERADMIN'],
        'actor-1',
        'new-teacher@example.com',
      ),
    ).resolves.toBeDefined();

    expect(callsFor('TeamInvitation', 'create')).toHaveLength(2);
  });

  it('refuses to invite an existing platform administrator', async () => {
    dbMock.store.User.push({ id: 'existing-admin', email: STUDENT_EMAIL });
    dbMock.store.UserRoleAssignment.push({
      id: 'asg-1',
      userId: 'existing-admin',
      roleId: ADMIN_ROLE.id,
      assignedAt: new Date(),
    });

    await expect(invite(STUDENT, ['ADMIN'])).rejects.toThrow(
      'This user already has a platform administrative role.',
    );
    expect(callsFor('TeamInvitation', 'create')).toHaveLength(0);
  });
});

/**
 * The duplicate-pending guard is the one branch the distinct-recipient fixtures
 * above step around, so it is pinned here on its own: the same address twice,
 * the exact rejection, and the `status = PENDING AND expiresAt > now` boundary.
 */
describe('duplicate pending invitations', () => {
  /** Runs createInvitation and returns the rejection instead of throwing. */
  const attempt = (role, inviterRoles) =>
    invite(role, inviterRoles).catch((error) => error);

  it('rejects a second invitation for an address that already has a live one', async () => {
    seedInvitation({
      id: 'existing',
      invitedById: ADMIN_USER,
      email: STUDENT_EMAIL,
    });

    const error = await attempt(STUDENT, ['ADMIN']);

    expect(error).toBeInstanceOf(AppError);
    expect(error.statusCode).toBe(400);
    expect(error.message).toBe(
      'An active invitation already exists for this email address.',
    );
    expect(callsFor('TeamInvitation', 'create')).toHaveLength(0);
  });

  it('reports it as an operational error, not as a unique-constraint 409', async () => {
    seedInvitation({
      id: 'existing',
      invitedById: ADMIN_USER,
      email: STUDENT_EMAIL,
    });

    const error = await attempt(STUDENT, ['ADMIN']);

    expect(error.statusCode).not.toBe(409);
    expect(error.isOperational).toBe(true);
    expect(error.code).toBe(null);
  });

  it('filters the check on email, status PENDING and expiresAt > now', async () => {
    seedInvitation({
      id: 'existing',
      invitedById: ADMIN_USER,
      email: STUDENT_EMAIL,
    });

    await attempt(STUDENT, ['ADMIN']);

    // v7: { where: { email, status: 'PENDING', expiresAt: { gt: now } } }
    expect(whereFor('TeamInvitation', 'findFirst')).toEqual({
      email: STUDENT_EMAIL,
      status: 'PENDING',
      expiresAt: { gt: expect.any(Date) },
    });
  });

  it('allows a new invitation once the earlier one expired', async () => {
    const stale = seedInvitation({
      id: 'stale',
      invitedById: ADMIN_USER,
      email: STUDENT_EMAIL,
    });
    stale.expiresAt = new Date(Date.now() - 60_000);

    await expect(invite(STUDENT, ['ADMIN'])).resolves.toBeDefined();
    expect(callsFor('TeamInvitation', 'create')).toHaveLength(1);
  });

  it('still blocks when the earlier invitation expires in the future', async () => {
    const almost = seedInvitation({
      id: 'almost',
      invitedById: ADMIN_USER,
      email: STUDENT_EMAIL,
    });
    almost.expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await expect(invite(STUDENT, ['ADMIN'])).rejects.toThrow(
      'An active invitation already exists for this email address.',
    );
  });

  it.each([
    'ACCEPTED',
    'REVOKED',
    'EXPIRED',
  ])('allows a new invitation once the earlier one is %s', async (status) => {
    seedInvitation({
      id: `existing-${status}`,
      invitedById: ADMIN_USER,
      email: STUDENT_EMAIL,
      status,
    });

    await expect(invite(STUDENT, ['ADMIN'])).resolves.toBeDefined();
    expect(callsFor('TeamInvitation', 'create')).toHaveLength(1);
  });
});

describe('listing is scoped to the invitations the caller created', () => {
  beforeEach(() => {
    seedInvitation({ id: 'own', invitedById: TEACHER_A });
    seedInvitation({ id: 'other-teacher', invitedById: TEACHER_B });
    seedInvitation({
      id: 'by-admin',
      invitedById: ADMIN_USER,
      roleName: 'ADMIN',
    });
    seedInvitation({
      id: 'by-superadmin',
      invitedById: SUPER_USER,
      roleName: 'TEACHER',
    });
  });

  it('shows a TEACHER only its own invitations', async () => {
    const rows = await InvitationService.listInvitations(
      {},
      actor(['TEACHER'], [], TEACHER_A),
    );

    expect(rows.map((row) => row.id)).toEqual(['own']);
  });

  it("hides another teacher's invitation from a TEACHER", async () => {
    const ids = (
      await InvitationService.listInvitations(
        {},
        actor(['TEACHER'], [], TEACHER_A),
      )
    ).map((row) => row.id);

    expect(ids).not.toContain('other-teacher');
  });

  it('hides ADMIN and SUPERADMIN invitations from a TEACHER', async () => {
    const ids = (
      await InvitationService.listInvitations(
        {},
        actor(['TEACHER'], [], TEACHER_A),
      )
    ).map((row) => row.id);

    expect(ids).not.toContain('by-admin');
    expect(ids).not.toContain('by-superadmin');
  });

  it('scopes the query itself, not just the response, for a TEACHER', async () => {
    await InvitationService.listInvitations(
      {},
      actor(['TEACHER'], [], TEACHER_A),
    );

    expect(whereFor('TeamInvitation', 'findMany')).toEqual({
      invitedById: TEACHER_A,
    });
  });

  it('still shows every invitation to an ADMIN', async () => {
    const rows = await InvitationService.listInvitations(
      {},
      actor(['ADMIN'], [], ADMIN_USER),
    );

    expect(rows.map((row) => row.id).sort()).toEqual([
      'by-admin',
      'by-superadmin',
      'other-teacher',
      'own',
    ]);
  });

  it('still shows every invitation to a SUPERADMIN', async () => {
    const rows = await InvitationService.listInvitations(
      {},
      actor(['SUPERADMIN'], [], SUPER_USER),
    );

    expect(rows).toHaveLength(dbMock.store.TeamInvitation.length);
  });

  it('issues no predicate at all when a platform admin sends no filters', async () => {
    await InvitationService.listInvitations(
      {},
      actor(['ADMIN'], [], ADMIN_USER),
    );

    // The clean no-filter form: the statement is `SELECT ... ORDER BY
    // "createdAt" DESC` with no WHERE clause.
    const query = argsFor('TeamInvitation', 'findMany');
    expect(Object.hasOwn(query, 'where')).toBe(false);
    expect(query.orderBy).toEqual({ createdAt: 'desc' });
    expect(callsFor('TeamInvitation', 'findMany')).toHaveLength(1);
  });

  it('attaches invitedBy with only the three columns v7 selected', async () => {
    const rows = await InvitationService.listInvitations(
      {},
      actor(['SUPERADMIN'], [], SUPER_USER),
    );

    const row = rows.find((entry) => entry.id === 'own');
    expect(row.invitedBy).toEqual({
      id: TEACHER_A,
      name: `Inviter ${TEACHER_A}`,
      email: `${TEACHER_A}@staff.example.com`,
    });
    // The credential-leak guard: the whole user row would have returned the
    // password and MFA secret too.
    expect(row.invitedBy).not.toHaveProperty('password');
    expect(row.invitedBy).not.toHaveProperty('temporaryPasswordHash');
    expect(row.invitedBy).not.toHaveProperty('mfaSecret');
    expect(Object.keys(row.invitedBy).sort()).toEqual(['email', 'id', 'name']);
    expect(row.role).toEqual({ id: STUDENT.id, name: STUDENT.name });
  });

  it('orders newest first', async () => {
    const rows = await InvitationService.listInvitations(
      {},
      actor(['SUPERADMIN'], [], SUPER_USER),
    );

    expect(rows.map((row) => row.id)).toEqual([
      'by-superadmin',
      'by-admin',
      'other-teacher',
      'own',
    ]);
    expect(argsFor('TeamInvitation', 'findMany').orderBy).toEqual({
      createdAt: 'desc',
    });
  });

  it('filters by status and by a case-insensitive email substring', async () => {
    const rows = await InvitationService.listInvitations(
      { status: 'PENDING', email: 'INVITEE-OTH' },
      actor(['ADMIN'], [], ADMIN_USER),
    );

    expect(rows.map((row) => row.id)).toEqual(['other-teacher']);
  });

  it('replaces the role of an ACCEPTED invitation with the invitee primary role', async () => {
    const accepted = seedInvitation({
      id: 'accepted',
      invitedById: TEACHER_A,
      status: 'ACCEPTED',
    });
    dbMock.store.User.push({ id: 'u-invitee', email: accepted.email });
    dbMock.store.UserRoleAssignment.push({
      id: 'asg-accepted',
      userId: 'u-invitee',
      roleId: ADMIN_ROLE.id,
      assignedAt: new Date(),
    });

    const rows = await InvitationService.listInvitations(
      {},
      actor(['ADMIN'], [], ADMIN_USER),
    );

    const row = rows.find((entry) => entry.id === 'accepted');
    // The nested select exposed `{ id, name }`, so `summarizeRole` produced a
    // null description; the assembly must keep exactly that shape.
    expect(row.role).toEqual({
      id: ADMIN_ROLE.id,
      name: ADMIN_ROLE.name,
      description: null,
    });
  });

  it('updates the rows through the route for the professor too', async () => {
    state.user = actor(['TEACHER'], ['invitations:read'], TEACHER_A);

    const res = await request(app).get('/api/admin/invites');

    expect(res.status).toBe(200);
    expect(res.body.data.map((row) => row.id)).toEqual(['own']);
  });

  it('answers with no invitation at all when the actor is missing', async () => {
    const rows = await InvitationService.listInvitations({}, null);

    expect(rows).toEqual([]);
    expect(whereFor('TeamInvitation', 'findMany')).toEqual({
      invitedById: null,
    });
  });
});

describe('revocation is scoped to the invitations the caller created', () => {
  it('lets a TEACHER revoke its own pending invitation', async () => {
    seedInvitation({ id: 'own', invitedById: TEACHER_A });

    await InvitationService.revokeInvitation(
      'own',
      TEACHER_A,
      actor(['TEACHER'], [], TEACHER_A),
    );

    expect(
      dbMock.store.TeamInvitation.find((row) => row.id === 'own').status,
    ).toBe('REVOKED');
    // v7 write shape: `where` selects the row and `data` carries the change.
    const update = callsFor('TeamInvitation', 'update')[0];
    expect(update.args.data).toEqual({ status: 'REVOKED' });
    expect(update.args.where).toEqual({ id: 'own' });
  });

  it("refuses to revoke another teacher's invitation and leaves it intact", async () => {
    seedInvitation({ id: 'other-teacher', invitedById: TEACHER_B });

    await expect(
      InvitationService.revokeInvitation(
        'other-teacher',
        TEACHER_A,
        actor(['TEACHER'], [], TEACHER_A),
      ),
    ).rejects.toThrow('Invitation not found.');

    expect(
      dbMock.store.TeamInvitation.find((row) => row.id === 'other-teacher')
        .status,
    ).toBe('PENDING');
  });

  it('refuses to revoke an ADMIN-created invitation and leaves it intact', async () => {
    seedInvitation({
      id: 'by-admin',
      invitedById: ADMIN_USER,
      roleName: 'ADMIN',
    });

    await expect(
      InvitationService.revokeInvitation(
        'by-admin',
        TEACHER_A,
        actor(['TEACHER'], [], TEACHER_A),
      ),
    ).rejects.toThrow('Invitation not found.');

    expect(
      dbMock.store.TeamInvitation.find((row) => row.id === 'by-admin').status,
    ).toBe('PENDING');
  });

  it('refuses to revoke a SUPERADMIN-created invitation and leaves it intact', async () => {
    seedInvitation({
      id: 'by-superadmin',
      invitedById: SUPER_USER,
      roleName: 'TEACHER',
    });

    await expect(
      InvitationService.revokeInvitation(
        'by-superadmin',
        TEACHER_A,
        actor(['TEACHER'], [], TEACHER_A),
      ),
    ).rejects.toThrow('Invitation not found.');

    expect(
      dbMock.store.TeamInvitation.find((row) => row.id === 'by-superadmin')
        .status,
    ).toBe('PENDING');
  });

  it('does not reveal that a foreign invitation exists', async () => {
    seedInvitation({ id: 'other-teacher', invitedById: TEACHER_B });

    const foreign = await InvitationService.revokeInvitation(
      'other-teacher',
      TEACHER_A,
      actor(['TEACHER'], [], TEACHER_A),
    ).catch((error) => error);
    const unknown = await InvitationService.revokeInvitation(
      'no-such-id',
      TEACHER_A,
      actor(['TEACHER'], [], TEACHER_A),
    ).catch((error) => error);

    expect(foreign.statusCode).toBe(404);
    expect(foreign.message).toBe(unknown.message);
    expect(foreign.statusCode).toBe(unknown.statusCode);
  });

  it('still lets an ADMIN revoke an invitation created by somebody else', async () => {
    seedInvitation({ id: 'other-teacher', invitedById: TEACHER_B });

    await InvitationService.revokeInvitation(
      'other-teacher',
      ADMIN_USER,
      actor(['ADMIN'], [], ADMIN_USER),
    );

    expect(
      dbMock.store.TeamInvitation.find((row) => row.id === 'other-teacher')
        .status,
    ).toBe('REVOKED');
  });

  it('still lets a SUPERADMIN revoke an invitation created by somebody else', async () => {
    seedInvitation({ id: 'by-admin', invitedById: ADMIN_USER });

    await InvitationService.revokeInvitation(
      'by-admin',
      SUPER_USER,
      actor(['SUPERADMIN'], [], SUPER_USER),
    );

    expect(
      dbMock.store.TeamInvitation.find((row) => row.id === 'by-admin').status,
    ).toBe('REVOKED');
  });

  it('serves the same isolation through the DELETE route', async () => {
    seedInvitation({ id: 'own', invitedById: TEACHER_A });
    seedInvitation({ id: 'other-teacher', invitedById: TEACHER_B });
    state.user = actor(['TEACHER'], ['invitations:write'], TEACHER_A);

    expect((await request(app).delete('/api/admin/invites/own')).status).toBe(
      200,
    );
    expect(
      (await request(app).delete('/api/admin/invites/other-teacher')).status,
    ).toBe(404);
    expect(
      dbMock.store.TeamInvitation.find((row) => row.id === 'other-teacher')
        .status,
    ).toBe('PENDING');
  });
});

describe('preserved invitation validation and lifecycle', () => {
  it('refuses to revoke an invitation that is not pending', async () => {
    seedInvitation({
      id: 'accepted',
      invitedById: TEACHER_A,
      status: 'ACCEPTED',
    });

    await expect(
      InvitationService.revokeInvitation(
        'accepted',
        TEACHER_A,
        actor(['TEACHER'], [], TEACHER_A),
      ),
    ).rejects.toThrow("Cannot revoke an invitation with status 'ACCEPTED'.");
  });

  it('answers 404 for an unknown invitation id', async () => {
    await expect(
      InvitationService.revokeInvitation(
        'no-such-id',
        TEACHER_A,
        actor(['TEACHER'], [], TEACHER_A),
      ),
    ).rejects.toThrow('Invitation not found.');
  });

  it('keeps the status check for an ADMIN as well', async () => {
    seedInvitation({
      id: 'accepted',
      invitedById: TEACHER_A,
      status: 'ACCEPTED',
    });

    await expect(
      InvitationService.revokeInvitation(
        'accepted',
        ADMIN_USER,
        actor(['ADMIN'], [], ADMIN_USER),
      ),
    ).rejects.toThrow("Cannot revoke an invitation with status 'ACCEPTED'.");
  });
});

describe('accepting an invitation', () => {
  it('grants the role and marks the invitation accepted inside one transaction', async () => {
    const invitation = seedInvitation({ id: 'own', invitedById: TEACHER_A });
    dbMock.store.User.push({ id: 'u-invitee', email: invitation.email });

    const result = await InvitationService.acceptInvitation(
      invitation.token,
      'u-invitee',
    );

    expect(result).toEqual({ roleName: 'USER' });

    const upsert = callsFor('UserRoleAssignment', 'upsert')[0];
    expect(upsert.via).toBe('tx');
    // Composite unique, named the Prisma default way.
    expect(upsert.args.where).toEqual({
      userId_roleId: { userId: 'u-invitee', roleId: STUDENT.id },
    });
    expect(upsert.args.create).toEqual({
      userId: 'u-invitee',
      roleId: STUDENT.id,
      assignedById: TEACHER_A,
    });
    expect(upsert.args.update).toEqual({});

    const statusUpdate = callsFor('TeamInvitation', 'update')[0];
    expect(statusUpdate.via).toBe('tx');
    expect(statusUpdate.args.data).toEqual({ status: 'ACCEPTED' });
    expect(invitation.status).toBe('ACCEPTED');
  });

  it('rejects an invitation whose token matches no row', async () => {
    await expect(
      InvitationService.acceptInvitation('tok-unknown', 'u-invitee'),
    ).rejects.toThrow('Invitation is invalid or has expired.');
  });

  it('rejects an invitation that expired', async () => {
    const invitation = seedInvitation({ id: 'stale', invitedById: TEACHER_A });
    invitation.expiresAt = new Date(Date.now() - 60_000);

    await expect(
      InvitationService.acceptInvitation(invitation.token, 'u-invitee'),
    ).rejects.toThrow('Invitation is invalid or has expired.');
  });

  it('rejects an invitation addressed to another email', async () => {
    const invitation = seedInvitation({ id: 'own', invitedById: TEACHER_A });
    dbMock.store.User.push({ id: 'u-other', email: 'someone@example.com' });

    await expect(
      InvitationService.acceptInvitation(invitation.token, 'u-other'),
    ).rejects.toThrow('This invitation was sent to a different email address.');
  });
});

describe('expireStaleInvitations', () => {
  it('expires only the pending rows whose deadline passed and returns the count', async () => {
    const stale = seedInvitation({ id: 'stale', invitedById: TEACHER_A });
    stale.expiresAt = new Date(Date.now() - 60_000);
    const fresh = seedInvitation({ id: 'fresh', invitedById: TEACHER_A });
    const accepted = seedInvitation({
      id: 'accepted',
      invitedById: TEACHER_A,
      status: 'ACCEPTED',
    });
    accepted.expiresAt = new Date(Date.now() - 60_000);

    await expect(InvitationService.expireStaleInvitations()).resolves.toBe(1);

    expect(stale.status).toBe('EXPIRED');
    expect(fresh.status).toBe('PENDING');
    expect(accepted.status).toBe('ACCEPTED');
    expect(argsFor('TeamInvitation', 'updateMany').data).toEqual({
      status: 'EXPIRED',
    });
    expect(whereFor('TeamInvitation', 'updateMany')).toEqual({
      status: 'PENDING',
      expiresAt: { lt: expect.any(Date) },
    });
  });
});

describe('POST /api/admin/invites is permission-gated, not ADMIN-gated', () => {
  const post = (email = STUDENT_EMAIL) =>
    request(app).post('/api/admin/invites').send({ email, roleId: STUDENT.id });

  it('admits the professor holding invitations:write', async () => {
    state.user = actor(['TEACHER'], ['invitations:write']);

    expect((await post()).status).toBe(201);
  });

  it('rejects a TEACHER without invitations:write', async () => {
    state.user = actor(['TEACHER'], []);

    expect((await post()).status).toBe(403);
  });

  it('still admits ADMIN and SUPERADMIN', async () => {
    // Distinct recipients so the duplicate-pending guard is not what answers.
    state.user = actor(['ADMIN']);
    expect((await post('admin-invite@example.com')).status).toBe(201);

    state.user = actor(['SUPERADMIN']);
    expect((await post('superadmin-invite@example.com')).status).toBe(201);
  });

  it('does not grant the professor platform-administration access', async () => {
    state.user = actor(['TEACHER'], ['invitations:read', 'invitations:write']);

    expect((await request(app).get('/api/admin/users')).status).toBe(403);
    expect((await request(app).get('/api/admin/audit-logs')).status).toBe(403);
  });

  it('gates listing on invitations:read', async () => {
    state.user = actor(['TEACHER'], ['invitations:read']);
    expect((await request(app).get('/api/admin/invites')).status).toBe(200);

    state.user = actor(['TEACHER'], ['invitations:write']);
    expect((await request(app).get('/api/admin/invites')).status).toBe(403);
  });
});

/**
 * The public completion path: the one place in the product that creates an
 * account without a pre-existing session.
 *
 * Everything here is asserted against the real service and the real `where`
 * objects - the fake evaluates them - so a regression in the ownership or
 * single-use logic fails as a wrong database effect, not merely as a changed
 * argument shape.
 */
describe('completing an invitation creates the account from the invitation', () => {
  const PASSWORD = 'Str0ng-Passphrase!23';

  const complete = (token, password = PASSWORD, extra = {}) =>
    InvitationService.completeInvitation({
      token,
      password,
      actor: { ipAddress: '203.0.113.7', userAgent: 'vitest' },
      ...extra,
    });

  const accountFor = (email) =>
    dbMock.store.User.find((user) => user.email === email);

  it('creates an active, verified account with a hashed password', async () => {
    const invitation = seedInvitation({
      id: 'complete-1',
      invitedById: 'actor-1',
      roleName: 'USER',
      email: 'newcomer@example.com',
    });

    const result = await complete(invitation.token);

    expect(result).toEqual({ roleName: 'USER' });

    const created = accountFor('newcomer@example.com');
    expect(created).toBeDefined();
    expect(created.isActive).toBe(true);
    expect(created.emailVerified).toBeInstanceOf(Date);

    // The plaintext never reaches the row: it is hashed, and the hash is not
    // the password.
    expect(created.password).not.toBe(PASSWORD);
    expect(created.password.length).toBeGreaterThan(32);
  });

  it('grants the role the invitation carries, attributed to the inviter', async () => {
    const invitation = seedInvitation({
      id: 'complete-2',
      invitedById: 'actor-1',
      roleName: 'TEACHER',
      email: 'teacher-new@example.com',
    });

    await complete(invitation.token);

    const created = accountFor('teacher-new@example.com');
    const grant = callsFor('UserRoleAssignment', 'upsert')[0].args;

    expect(grant.create).toEqual({
      userId: created.id,
      roleId: 'role-teacher',
      assignedById: 'actor-1',
    });
    // A-1-g: accepting adds a role and never replaces the set.
    expect(grant.update).toEqual({});
  });

  it('marks the invitation accepted exactly once, conditionally', async () => {
    const invitation = seedInvitation({
      id: 'complete-3',
      invitedById: 'actor-1',
    });

    await complete(invitation.token);

    // The guard is part of the write, so two concurrent callers cannot both
    // consume it: the second `updateMany` matches zero rows.
    expect(whereFor('TeamInvitation', 'updateMany')).toEqual({
      id: invitation.id,
      status: 'PENDING',
      expiresAt: { gt: expect.any(Date) },
    });
    expect(invitation.status).toBe('ACCEPTED');
  });

  it('consumes the token, so a second completion fails and writes nothing', async () => {
    const invitation = seedInvitation({
      id: 'complete-4',
      invitedById: 'actor-1',
      email: 'once@example.com',
    });

    await complete(invitation.token);

    await expect(complete(invitation.token)).rejects.toThrow(
      'Invitation is invalid or has expired.',
    );

    // Exactly one account, so replay created nothing.
    expect(
      dbMock.store.User.filter((user) => user.email === 'once@example.com'),
    ).toHaveLength(1);
    expect(callsFor('User', 'create')).toHaveLength(1);
  });

  it('takes the address and the role from the row, ignoring request fields', async () => {
    const invitation = seedInvitation({
      id: 'complete-5',
      invitedById: 'actor-1',
      roleName: 'USER',
      email: 'stored@example.com',
    });

    // A caller trying to choose its own privileges.
    await complete(invitation.token, PASSWORD, {
      email: 'attacker@evil.example',
      roleId: 'role-superadmin',
      role: 'SUPERADMIN',
    });

    expect(accountFor('stored@example.com')).toBeDefined();
    expect(accountFor('attacker@evil.example')).toBeUndefined();

    const grant = callsFor('UserRoleAssignment', 'upsert')[0].args;
    expect(grant.create.roleId).toBe('role-user');
  });

  it('refuses when the address already has an account, and changes nothing', async () => {
    const invitation = seedInvitation({
      id: 'complete-6',
      invitedById: 'actor-1',
      email: 'existing@example.com',
    });

    dbMock.store.User.push({
      id: 'existing-user',
      email: 'existing@example.com',
      password: 'EXISTING-HASH-DO-NOT-OVERWRITE',
      isActive: true,
    });

    await expect(complete(invitation.token)).rejects.toMatchObject({
      statusCode: 409,
      code: 'INVITATION_ACCOUNT_EXISTS',
    });

    // The whole point: the public endpoint can never reset a password.
    expect(accountFor('existing@example.com').password).toBe(
      'EXISTING-HASH-DO-NOT-OVERWRITE',
    );
    expect(callsFor('User', 'create')).toHaveLength(0);
    expect(invitation.status).toBe('PENDING');
  });

  it('detects the existing account regardless of letter case', async () => {
    const invitation = seedInvitation({
      id: 'complete-7',
      invitedById: 'actor-1',
      email: 'mixed@example.com',
    });

    dbMock.store.User.push({
      id: 'mixed-user',
      email: 'Mixed@Example.COM',
      password: 'EXISTING-HASH',
      isActive: true,
    });

    await expect(complete(invitation.token)).rejects.toMatchObject({
      code: 'INVITATION_ACCOUNT_EXISTS',
    });
    expect(callsFor('User', 'create')).toHaveLength(0);
  });

  it('refuses an expired invitation', async () => {
    const invitation = seedInvitation({
      id: 'complete-8',
      invitedById: 'actor-1',
      email: 'late@example.com',
    });
    invitation.expiresAt = new Date(Date.now() - 1000);

    await expect(complete(invitation.token)).rejects.toThrow(
      'Invitation is invalid or has expired.',
    );
    expect(accountFor('late@example.com')).toBeUndefined();
  });

  it('refuses an invitation that is no longer pending', async () => {
    const invitation = seedInvitation({
      id: 'complete-9',
      invitedById: 'actor-1',
      status: 'REVOKED',
      email: 'revoked@example.com',
    });

    await expect(complete(invitation.token)).rejects.toThrow(
      'Invitation is invalid or has expired.',
    );
    expect(accountFor('revoked@example.com')).toBeUndefined();
  });

  it('refuses an unknown token without writing anything', async () => {
    await expect(complete('not-a-real-token')).rejects.toThrow(
      'Invitation is invalid or has expired.',
    );

    expect(callsFor('User', 'create')).toHaveLength(0);
    expect(callsFor('UserRoleAssignment', 'upsert')).toHaveLength(0);
  });

  it('refuses a non-string token before touching the database', async () => {
    await expect(complete(undefined)).rejects.toThrow(
      'Invitation is invalid or has expired.',
    );
    await expect(complete(1234)).rejects.toThrow(
      'Invitation is invalid or has expired.',
    );
    expect(dbMock.calls).toHaveLength(0);
  });

  it('leaves the invitation usable when the password is refused', async () => {
    const invitation = seedInvitation({
      id: 'complete-10',
      invitedById: 'actor-1',
      email: 'retry@example.com',
    });

    policyMock.assertPasswordNotBreached.mockRejectedValueOnce(
      new AppError('This password appeared in a known data breach.', 400),
    );

    await expect(
      complete(invitation.token, 'Breached-Password!1'),
    ).rejects.toThrow('This password appeared in a known data breach.');

    // The breach check runs BEFORE consumption, so a rejected password does not
    // burn the link.
    expect(invitation.status).toBe('PENDING');
    expect(accountFor('retry@example.com')).toBeUndefined();

    // The invitee can retry with a different password.
    await complete(invitation.token, 'Different-Passphrase!42');
    expect(accountFor('retry@example.com')).toBeDefined();
  });

  it('returns the role name only, never the token, the digest or the address', async () => {
    const invitation = seedInvitation({
      id: 'complete-11',
      invitedById: 'actor-1',
      email: 'quiet@example.com',
    });

    const result = await complete(invitation.token);
    const serialized = JSON.stringify(result);

    expect(Object.keys(result)).toEqual(['roleName']);
    expect(serialized).not.toContain(invitation.token);
    expect(serialized).not.toContain(invitation.tokenHash);
    expect(serialized).not.toContain('quiet@example.com');
  });

  it('issues no session and writes only to the invitation, user and grant', async () => {
    const invitation = seedInvitation({
      id: 'complete-12',
      invitedById: 'actor-1',
      email: 'sessionless@example.com',
    });

    await complete(invitation.token);

    // No RefreshToken delegate exists on the fake, so any attempt to mint a
    // session would have thrown. Assert the write surface explicitly anyway:
    // the reads (the role lookup, the existing-account probe) are not writes.
    const WRITE_OPS = new Set([
      'create',
      'update',
      'updateMany',
      'upsert',
      'delete',
      'deleteMany',
    ]);
    const written = new Set(
      dbMock.calls
        .filter((call) => WRITE_OPS.has(call.op))
        .map((call) => call.model),
    );

    // `Profile` is written in the same transaction as the account: an invited
    // user without one reached `Profile not found` on every authenticated read,
    // so the screen they landed on redirected them back to sign-in.
    expect([...written].sort()).toEqual([
      'Profile',
      'TeamInvitation',
      'User',
      'UserRoleAssignment',
    ]);

    // Still no session: the acceptance issues no token of any kind. The invited
    // account is the one carrying the invitation's address, and it now owns a
    // profile row keyed to it.
    const invited = dbMock.store.User.find(
      (row) => row.email === 'sessionless@example.com',
    );
    const profiles = dbMock.store.Profile.filter(
      (row) => row.userId === invited.id,
    );
    expect(profiles).toHaveLength(1);
  });

  it('audits the acceptance without recording the token', async () => {
    const invitation = seedInvitation({
      id: 'complete-13',
      invitedById: 'actor-1',
      email: 'audited@example.com',
    });

    await complete(invitation.token);

    expect(auditMock.log).toHaveBeenCalledTimes(1);

    const entry = auditMock.log.mock.calls[0][0];
    expect(entry.action).toBe('INVITE_ACCEPTED');
    expect(entry.ipAddress).toBe('203.0.113.7');
    expect(entry.details).toEqual({
      role: 'USER',
      invitationId: invitation.id,
    });
    expect(JSON.stringify(entry)).not.toContain(invitation.token);
  });
});

describe('GET-style status lookup for the acceptance page', () => {
  it('reports a pending invitation and its role', async () => {
    const invitation = seedInvitation({
      id: 'status-1',
      invitedById: 'actor-1',
      roleName: 'USER',
      email: 'pending@example.com',
    });

    await expect(
      InvitationService.getInvitationStatus(invitation.token),
    ).resolves.toEqual({ state: 'pending', roleName: 'USER' });
  });

  it('reports that an account already exists, without naming it', async () => {
    const invitation = seedInvitation({
      id: 'status-2',
      invitedById: 'actor-1',
      roleName: 'TEACHER',
      email: 'taken@example.com',
    });

    dbMock.store.User.push({
      id: 'taken-user',
      email: 'Taken@Example.com',
      password: 'HASH',
      isActive: true,
    });

    const status = await InvitationService.getInvitationStatus(
      invitation.token,
    );

    expect(status).toEqual({ state: 'account_exists', roleName: 'TEACHER' });
    // Nothing that identifies the account may cross.
    expect(JSON.stringify(status)).not.toContain('taken-user');
    expect(JSON.stringify(status)).not.toContain('taken@example.com');
  });

  it('reports an expired invitation', async () => {
    const invitation = seedInvitation({
      id: 'status-3',
      invitedById: 'actor-1',
      email: 'old@example.com',
    });
    invitation.expiresAt = new Date(Date.now() - 1000);

    await expect(
      InvitationService.getInvitationStatus(invitation.token),
    ).resolves.toEqual({ state: 'expired' });
  });

  it('names revoked and accepted invitations precisely', async () => {
    const revoked = seedInvitation({
      id: 'status-4',
      invitedById: 'actor-1',
      status: 'REVOKED',
    });
    const accepted = seedInvitation({
      id: 'status-5',
      invitedById: 'actor-1',
      status: 'ACCEPTED',
    });

    // A terminal state is reported as itself, not collapsed into `invalid`:
    // "already accepted" and "revoked" need different copy on the page.
    await expect(
      InvitationService.getInvitationStatus(revoked.token),
    ).resolves.toEqual({ state: 'revoked' });
    await expect(
      InvitationService.getInvitationStatus(accepted.token),
    ).resolves.toEqual({ state: 'accepted' });
  });

  it('reports an unknown or malformed token as invalid and never consumes it', async () => {
    await expect(
      InvitationService.getInvitationStatus('nope'),
    ).resolves.toEqual({ state: 'invalid' });
    await expect(
      InvitationService.getInvitationStatus(undefined),
    ).resolves.toEqual({ state: 'invalid' });

    expect(callsFor('TeamInvitation', 'updateMany')).toHaveLength(0);
    expect(callsFor('TeamInvitation', 'update')).toHaveLength(0);
    expect(callsFor('TeamInvitation', 'delete')).toHaveLength(0);
  });
});
