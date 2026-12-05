import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Focused coverage for `AdminService` on Prisma ORM 7.
 *
 * Every test drives the service against an in-memory v7 fake, so the query
 * shape itself is asserted: the `where` criteria (including the
 * `contains`/`mode: 'insensitive'` search), `orderBy` keys, `skip`/`take`, the
 * columns passed to `select`, the writes issued inside `$transaction`, and the
 * `count` terminals.
 *
 * The fake reproduces the v7 client surface — `findUnique`/`findFirst`/
 * `findMany`/`count`/`create`/`createMany`/`update`/`updateMany`/`delete`/
 * `deleteMany`/`upsert`, callback `$transaction`, `include`, `select`, and
 * P2025 on a write that matched no row — so a regression to the ORM 8 chain
 * (`db.orm.public.X`, `.where(...)`, `.all()`, `.aggregate(...)`) fails here
 * instead of in production.
 */
const v7 = vi.hoisted(() => ({ store: {}, calls: [] }));

vi.mock('../core/config/prisma.js', () => {
  /**
   * Store key behind each delegate, so a test can seed and read rows by model
   * name (`v7.store.User`) while the service calls `prisma.user`.
   */
  const STORE_KEY = {
    user: 'User',
    userRole: 'UserRole',
    userRoleAssignment: 'UserRoleAssignment',
    userDevice: 'UserDevice',
    securityBlacklist: 'SecurityBlacklist',
    auditLog: 'AuditLog',
    refreshToken: 'RefreshToken',
    permission: 'Permission',
    rolePermission: 'RolePermission',
  };

  /**
   * Relations `include` can resolve: `relation -> [target, fk, toMany]`.
   *
   * `toMany: true` means the FK lives on the target row (`UserDevice.userId`);
   * `false` means it lives on the source row (`AuditLog.userId`). Resolving the
   * relation — rather than ignoring `include` — is what makes the projection
   * the service asks for observable, including the fact that a related user
   * carries only `name` and `email`.
   */
  const RELATIONS = {
    User: { devices: ['UserDevice', 'userId', true] },
    AuditLog: { user: ['User', 'userId', false] },
  };

  const rowsOf = (model) => {
    v7.store[model] ??= [];
    return v7.store[model];
  };

  const record = (model, op, args = {}) => {
    v7.calls.push({
      model,
      op,
      where: args.where,
      data: args.data,
      select: args.select,
      orderBy: args.orderBy,
      skip: args.skip,
      take: args.take,
      include: args.include,
    });
  };

  const asNumber = (value) => (value instanceof Date ? value.getTime() : value);

  const sameValue = (left, right) => {
    if (left instanceof Date && right instanceof Date) {
      return left.getTime() === right.getTime();
    }
    if (left instanceof Date || right instanceof Date) {
      return Number(left) === Number(right);
    }
    return left === right;
  };

  const ordered = (actual, expected, operator) => {
    if (actual === null || actual === undefined) return false;
    const left = asNumber(actual);
    const right = asNumber(expected);
    if (operator === 'lt') return left < right;
    if (operator === 'lte') return left <= right;
    if (operator === 'gt') return left > right;
    return left >= right;
  };

  const contains = (actual, expected, insensitive) => {
    if (actual === null || actual === undefined) return false;
    const haystack = String(actual);
    const needle = String(expected);
    return insensitive
      ? haystack.toLowerCase().includes(needle.toLowerCase())
      : haystack.includes(needle);
  };

  /**
   * Every key that means "operator" rather than "field on a related row".
   * `some`/`none`/`every` are the relation quantifiers; the rest are scalar.
   */
  const OPERATORS = new Set([
    'equals',
    'not',
    'in',
    'notIn',
    'lt',
    'lte',
    'gt',
    'gte',
    'contains',
    'startsWith',
    'mode',
    'some',
    'none',
    'every',
  ]);

  /** One field condition: a scalar, `null`, a `Date`, or an operator object. */
  const matchField = (row, field, condition) => {
    if (field === 'AND') return condition.every((entry) => matches(row, entry));
    if (field === 'OR') return condition.some((entry) => matches(row, entry));
    if (field === 'NOT') {
      const entries = Array.isArray(condition) ? condition : [condition];
      return !entries.some((entry) => matches(row, entry));
    }

    const actual = row[field];

    // `where: { field: null }` is `IS NULL`, so an absent key matches too.
    if (condition === null) return actual === null || actual === undefined;
    if (condition instanceof Date) return sameValue(actual, condition);

    if (typeof condition === 'object') {
      // A condition object is either operators on this field, or a nested object
      // to descend into. Relations need the second form: `role: { name: 'ADMIN' }`
      // is a row on the other side, not an operator named "name". Deciding by
      // operator name keeps `{ contains: 'x' }` and `{ name: 'ADMIN' }` apart
      // without a schema.
      const keys = Object.keys(condition);

      if (!keys.every((key) => OPERATORS.has(key))) {
        const nested = actual ?? {};
        return keys.every((key) => matchField(nested, key, condition[key]));
      }

      return keys.every((operator) => {
        const expected = condition[operator];

        // `mode` qualifies `contains`/`startsWith`; it is not an operator.
        if (operator === 'mode') return true;

        // Relation quantifiers, for `roleAssignments: { some: ... }` and friends.
        const related = Array.isArray(actual) ? actual : [];
        if (operator === 'some')
          return related.some((row) => matches(row, expected));
        if (operator === 'none')
          return !related.some((row) => matches(row, expected));
        if (operator === 'every')
          return related.every((row) => matches(row, expected));

        switch (operator) {
          case 'equals':
            return expected === null
              ? actual === null || actual === undefined
              : sameValue(actual, expected);
          case 'not':
            return expected === null
              ? actual !== null && actual !== undefined
              : !sameValue(actual, expected);
          case 'in':
            return expected.some((value) => sameValue(actual, value));
          case 'notIn':
            return !expected.some((value) => sameValue(actual, value));
          case 'lt':
          case 'lte':
          case 'gt':
          case 'gte':
            return ordered(actual, expected, operator);
          case 'contains':
            return contains(actual, expected, condition.mode === 'insensitive');
          case 'startsWith':
            return contains(actual, expected, condition.mode === 'insensitive');
          default:
            throw new Error(
              `prisma-fake: unsupported operator "${operator}" on "${field}"`,
            );
        }
      });
    }

    return sameValue(actual, condition);
  };

  const matches = (row, where) => {
    if (where === undefined || where === null) return true;
    return Object.entries(where).every(([field, condition]) =>
      matchField(row, field, condition),
    );
  };

  const sortRows = (rows, orderBy) => {
    const keys = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];
    if (keys.length === 0) return [...rows];

    return [...rows].sort((left, right) => {
      for (const key of keys) {
        for (const [field, direction] of Object.entries(key)) {
          const a = asNumber(left[field]);
          const b = asNumber(right[field]);
          if (a === b) continue;
          // `NULLS LAST`, as PostgreSQL orders an ascending sort.
          if (a === null || a === undefined) return 1;
          if (b === null || b === undefined) return -1;
          const base = a < b ? -1 : 1;
          return direction === 'desc' ? -base : base;
        }
      }
      return 0;
    });
  };

  const project = (row, select) => {
    if (!row || !select) return row;
    const projected = {};
    for (const [field, included] of Object.entries(select)) {
      if (included) projected[field] = row[field];
    }
    return projected;
  };

  const applyInclude = (model, row, include) => {
    if (!include) return row;
    const enriched = { ...row };

    for (const [name, spec] of Object.entries(include)) {
      if (spec === false) continue;
      const relation = RELATIONS[model]?.[name];
      if (!relation) {
        throw new Error(
          `prisma-fake: relation "${model}.${name}" is not modelled`,
        );
      }

      const [target, foreignKey, toMany] = relation;

      if (toMany) {
        let related = rowsOf(target).filter((candidate) =>
          sameValue(candidate[foreignKey], row.id),
        );
        related = sortRows(related, spec.orderBy);
        if (spec.skip) related = related.slice(spec.skip);
        if (spec.take !== undefined) related = related.slice(0, spec.take);
        enriched[name] = related.map((candidate) =>
          project(candidate, spec.select),
        );
      } else {
        const related = rowsOf(target).find((candidate) =>
          sameValue(candidate.id, row[foreignKey]),
        );
        enriched[name] = related ? project(related, spec.select) : null;
      }
    }

    return enriched;
  };

  /** What the v7 client raises when `update`/`delete` match no row. */
  const missingRecord = (model) => {
    const error = new Error(
      `An operation failed because it depends on one or more records that were required but not found. No record was found for a ${model}.`,
    );
    error.code = 'P2025';
    return error;
  };

  const modelApi = (model) => {
    const key = STORE_KEY[model] ?? model;

    const read = (args) => {
      let rows = rowsOf(key).filter((row) => matches(row, args.where));
      rows = sortRows(rows, args.orderBy);
      if (args.skip) rows = rows.slice(args.skip);
      if (args.take !== undefined) rows = rows.slice(0, args.take);
      return rows;
    };

    return {
      async findMany(args = {}) {
        record(key, 'findMany', args);
        return read(args).map((row) =>
          project(applyInclude(key, row, args.include), args.select),
        );
      },
      async findUnique(args = {}) {
        record(key, 'findUnique', args);
        const row = rowsOf(key).find((candidate) =>
          matches(candidate, args.where),
        );
        if (!row) return null;
        return project(applyInclude(key, row, args.include), args.select);
      },
      async findFirst(args = {}) {
        record(key, 'findFirst', args);
        const [row] = read(args);
        if (!row) return null;
        return project(applyInclude(key, row, args.include), args.select);
      },
      async count(args = {}) {
        record(key, 'count', args);
        return rowsOf(key).filter((row) => matches(row, args.where)).length;
      },
      async create(args = {}) {
        record(key, 'create', args);
        const rows = rowsOf(key);
        const row = { id: `fake-${rows.length + 1}`, ...args.data };
        rows.push(row);
        return project(row, args.select);
      },
      async createMany(args = {}) {
        record(key, 'createMany', args);
        const rows = rowsOf(key);
        const payload = args.data ?? [];
        const inserted = [];
        for (const data of payload) {
          if (args.skipDuplicates) {
            const duplicate = rows.some((row) =>
              Object.entries(data).every(([field, value]) =>
                sameValue(row[field], value),
              ),
            );
            if (duplicate) continue;
          }
          const row = { id: `fake-${rows.length + 1}`, ...data };
          rows.push(row);
          inserted.push(row);
        }
        return { count: inserted.length };
      },
      async update(args = {}) {
        record(key, 'update', args);
        const row = rowsOf(key).find((candidate) =>
          matches(candidate, args.where),
        );
        if (!row) throw missingRecord(key);
        Object.assign(row, args.data ?? {});
        return project(applyInclude(key, row, args.include), args.select);
      },
      async updateMany(args = {}) {
        record(key, 'updateMany', args);
        const affected = rowsOf(key).filter((row) => matches(row, args.where));
        for (const row of affected) Object.assign(row, args.data ?? {});
        return { count: affected.length };
      },
      async delete(args = {}) {
        record(key, 'delete', args);
        const rows = rowsOf(key);
        const index = rows.findIndex((candidate) =>
          matches(candidate, args.where),
        );
        if (index === -1) throw missingRecord(key);
        return rows.splice(index, 1)[0];
      },
      async deleteMany(args = {}) {
        record(key, 'deleteMany', args);
        const rows = rowsOf(key);
        const removed = rows.filter((row) => matches(row, args.where));
        const kept = rows.filter((row) => !matches(row, args.where));
        rows.length = 0;
        rows.push(...kept);
        return { count: removed.length };
      },
      async upsert(args = {}) {
        record(key, 'upsert', args);
        const rows = rowsOf(key);
        const row = rows.find((candidate) => matches(candidate, args.where));
        if (row) {
          Object.assign(row, args.update ?? {});
          return row;
        }
        const created = { id: `fake-${rows.length + 1}`, ...args.create };
        rows.push(created);
        return created;
      },
    };
  };

  /**
   * Callback transaction. Rows are snapshotted on entry: if the callback throws
   * the snapshot is restored and the error re-thrown, so a test can prove every
   * statement ran inside the callback and that a failure leaves nothing behind.
   */
  const transaction = async (input) => {
    v7.calls.push({ op: 'transaction' });
    if (typeof input !== 'function') {
      throw new Error(
        'prisma-fake: only the callback form of $transaction is modelled',
      );
    }

    const snapshot = Object.fromEntries(
      Object.entries(v7.store).map(([model, rows]) => [
        model,
        rows.map((row) => ({ ...row })),
      ]),
    );

    try {
      const result = await input(prisma);
      return result;
    } catch (error) {
      for (const model of Object.keys(v7.store)) delete v7.store[model];
      for (const [model, rows] of Object.entries(snapshot)) {
        v7.store[model] = rows;
      }
      throw error;
    } finally {
      // Closes the callback's call window, so `txOps()` reports the statements
      // issued *inside* the transaction and not the reads issued after it.
      v7.calls.push({ op: 'transaction-end' });
    }
  };

  const prisma = new Proxy(
    {},
    {
      get: (_target, property) => {
        if (typeof property !== 'string') return undefined;
        if (property === '$transaction') return transaction;
        // Keep the fake from looking thenable.
        if (property === 'then') return undefined;
        return modelApi(property);
      },
    },
  );

  return { default: prisma };
});

vi.mock('../core/utils/audit.service.js', async () => {
  // The administrative action list is taken from the real module: the test that
  // asserts the scope's membership must exercise the list that ships, not a
  // hand-written copy that can drift from it.
  const actual = await vi.importActual('../core/utils/audit.service.js');
  return {
    AuditService: { log: vi.fn().mockResolvedValue(undefined) },
    AuditAction: {
      UPDATE_ROLE: 'UPDATE_ROLE',
      REMOVE_MEMBER: 'REMOVE_MEMBER',
      UPDATE_MEMBER: 'UPDATE_MEMBER',
    },
    ADMINISTRATIVE_AUDIT_ACTIONS: actual.ADMINISTRATIVE_AUDIT_ACTIONS,
  };
});

const { AdminService } = await import(
  '../modules/auth/services/admin.service.js'
);
const { parseUserListFilters } = await import(
  '../modules/auth/services/platform-users.service.js'
);
const { AuditService } = await import('../core/utils/audit.service.js');

const PASSWORD_HASH = '$argon2id$v=19$m=65536,t=3,p=4$hash-that-must-not-leak';
const MFA_SECRET = 'MFA-SECRET-THAT-MUST-NOT-LEAK';
const TEMPORARY_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$temporary-hash-that-must-not-leak';

const day = (offset) => new Date(Date.now() - offset * 24 * 60 * 60 * 1000);

/**
 * The UTC calendar day a timestamp belongs to, exactly the way
 * `buildSignupSeries` derives its bucket key (`toISOString().split('T')[0]`).
 *
 * Tests that assert on a day bucket derive their expectation through this
 * helper from the same `Date` they seeded, so the expectation and the row can
 * never be a clock tick apart.
 */
const utcDay = (value) => value.toISOString().split('T')[0];

function seed(model, ...rows) {
  v7.store[model] ??= [];
  v7.store[model].push(...rows);
}

function reset() {
  for (const model of Object.keys(v7.store)) delete v7.store[model];
  v7.calls.length = 0;
  vi.clearAllMocks();
}

/** `${model}.${op}` for every statement, in issue order. */
const ops = () =>
  v7.calls
    .filter((call) => call.model)
    .map((call) => `${call.model}.${call.op}`);

const txOps = () => {
  const index = v7.calls.findIndex((call) => call.op === 'transaction');
  if (index === -1) return [];

  const end = v7.calls.findIndex(
    (call, position) => position > index && call.op === 'transaction-end',
  );

  return v7.calls
    .slice(index + 1, end === -1 ? undefined : end)
    .filter((call) => call.model)
    .map((call) => `${call.model}.${call.op}`);
};

const readCall = (model, op) =>
  v7.calls.find((call) => call.model === model && call.op === op);

const userRow = (overrides = {}) => ({
  id: 'u1',
  name: 'Alice Martin',
  email: 'alice@example.org',
  password: PASSWORD_HASH,
  mfaSecret: MFA_SECRET,
  temporaryPasswordHash: TEMPORARY_PASSWORD_HASH,
  phone: '+212600000000',
  emailPreferences: { productUpdates: true },
  failedLoginAttempts: 3,
  isActive: true,
  mfaEnabled: false,
  mfaRecoveryPending: false,
  deviceTrackingEnabled: true,
  emailVerified: null,
  lockUntil: null,
  deletedAt: null,
  createdAt: day(1),
  updatedAt: day(0.5),
  ...overrides,
});

const roleRow = (id, name) => ({
  id,
  name,
  description: `${name} role`,
  isSystem: false,
});

beforeEach(reset);

describe('AdminService.toSafeUser', () => {
  it('emits only the approved fields', () => {
    const safe = AdminService.toSafeUser(userRow({ id: 'u1' }));

    expect(Object.keys(safe).sort()).toEqual([
      'createdAt',
      'email',
      'emailVerified',
      'id',
      'isActive',
      'mfaEnabled',
      'name',
    ]);
  });

  it('keeps credentials, the temporary password hash and telemetry out', () => {
    const safe = AdminService.toSafeUser(userRow());

    for (const field of [
      'password',
      'mfaSecret',
      'temporaryPasswordHash',
      'phone',
      'emailPreferences',
      'failedLoginAttempts',
      'lockUntil',
      'deletedAt',
      'deviceTrackingEnabled',
      'mfaRecoveryPending',
      'updatedAt',
      'devices',
    ]) {
      expect(field in safe).toBe(false);
    }

    const serialized = JSON.stringify(safe);
    expect(serialized).not.toContain(TEMPORARY_PASSWORD_HASH);
    expect(serialized).not.toContain(PASSWORD_HASH);
    expect(serialized).not.toContain(MFA_SECRET);
  });

  it('returns a nullish input unchanged', () => {
    expect(AdminService.toSafeUser(null)).toBeNull();
    expect(AdminService.toSafeUser(undefined)).toBeUndefined();
  });
});

describe('AdminService.getUsers', () => {
  it('translates the search into a case-insensitive contains on name and email', async () => {
    seed('User', userRow({ id: 'u1' }), userRow({ id: 'u2', name: 'Bob' }));

    await AdminService.getUsers(1, 10, { search: 'alice' });

    const statement = readCall('User', 'findMany');
    // The search criterion is one conjunct; the other is the live-account
    // filter every user list carries.
    expect(statement.where.AND).toHaveLength(2);
    expect(statement.where.AND[0].OR).toEqual([
      { name: { contains: 'alice', mode: 'insensitive' } },
      { email: { contains: 'alice', mode: 'insensitive' } },
    ]);
    expect(statement.where.AND[1]).toEqual({ deletedAt: null });
  });

  it('excludes soft-deleted accounts from the page and from the total', async () => {
    seed(
      'User',
      userRow({ id: 'u1' }),
      userRow({ id: 'u2', email: 'gone@example.org', deletedAt: day(0.5) }),
    );

    const result = await AdminService.getUsers(1, 10);

    // `deleteAccount` keeps the row and stamps `deletedAt`, so a list of users
    // must filter it: the deleted account is the only difference between the
    // list and the counts the platform publishes.
    expect(result.users.map((user) => user.id)).toEqual(['u1']);
    expect(result.pagination.total).toBe(1);
    expect(readCall('User', 'findMany').where).toEqual({ deletedAt: null });
    // The count carries the same predicate, so the page and its total agree.
    expect(readCall('User', 'count').where).toEqual({ deletedAt: null });
  });

  it('matches case-insensitively on name and email', async () => {
    seed(
      'User',
      userRow({ id: 'u1', name: 'Alice Martin', email: 'alice@example.org' }),
      userRow({ id: 'u2', name: 'Bob Stone', email: 'bob@example.org' }),
      userRow({ id: 'u3', name: 'Carol', email: 'CAROL@EXAMPLE.ORG' }),
    );

    const byName = await AdminService.getUsers(1, 10, { search: 'ALICE' });
    expect(byName.users.map((user) => user.id)).toEqual(['u1']);

    const byEmail = await AdminService.getUsers(1, 10, {
      search: 'example.org',
    });
    expect(byEmail.users.map((user) => user.id).sort()).toEqual([
      'u1',
      'u2',
      'u3',
    ]);
  });

  it('counts with the same predicate so pagination.total matches the filter', async () => {
    seed(
      'User',
      userRow({ id: 'u1', name: 'Alice' }),
      // The search is `OR` on name and email, so the rows carry distinct
      // addresses: only the two Alices may match 'alice'.
      userRow({ id: 'u2', name: 'Bob', email: 'bob@example.org' }),
      userRow({
        id: 'u3',
        name: 'Alice Cooper',
        email: 'cooper@example.org',
      }),
    );

    const result = await AdminService.getUsers(1, 10, { search: 'alice' });

    expect(result.users).toHaveLength(2);
    expect(result.pagination).toEqual({
      total: 2,
      pages: 1,
      page: 1,
      limit: 10,
    });
    // The total is a `count` terminal carrying the same predicate as the read.
    expect(readCall('User', 'count').where).toEqual(
      readCall('User', 'findMany').where,
    );
  });

  it('applies orderBy createdAt desc, skip and take', async () => {
    seed(
      'User',
      userRow({ id: 'old', createdAt: day(30) }),
      userRow({ id: 'mid', createdAt: day(10) }),
      userRow({ id: 'new', createdAt: day(1) }),
    );

    const page = await AdminService.getUsers(2, 1);
    expect(page.users.map((user) => user.id)).toEqual(['mid']);

    const all = await AdminService.getUsers(1, 10);
    expect(all.users.map((user) => user.id)).toEqual(['new', 'mid', 'old']);

    const statements = v7.calls.filter(
      (call) => call.model === 'User' && call.op === 'findMany',
    );

    // One read per call, in order: `getUsers(2, 1)` then `getUsers(1, 10)`.
    expect(statements).toHaveLength(2);
    expect(statements[0].orderBy).toEqual({ createdAt: 'desc' });
    expect(statements[0].skip).toBe(1);
    expect(statements[0].take).toBe(1);
    expect(statements[1].orderBy).toEqual({ createdAt: 'desc' });
    expect(statements[1].skip).toBe(0);
    expect(statements[1].take).toBe(10);
  });

  it('filters on live accounts when the search is empty', async () => {
    seed('User', userRow({ id: 'u1' }));

    await AdminService.getUsers(1, 10, {});

    // No search term means no search criterion, but never "every row": a
    // soft-deleted account stays out of the list and out of its total.
    expect(readCall('User', 'findMany').where).toEqual({ deletedAt: null });
  });

  it('keeps the credentials and the temporary password hash out of the payload', async () => {
    seed('User', userRow({ id: 'u1' }));

    const result = await AdminService.getUsers(1, 10);
    const user = result.users[0];

    expect(user.password).toBeUndefined();
    expect(user.mfaSecret).toBeUndefined();
    expect(user.temporaryPasswordHash).toBeUndefined();
    expect(user.phone).toBeUndefined();
    expect(user.deviceTrackingEnabled).toBeUndefined();

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(PASSWORD_HASH);
    expect(serialized).not.toContain(MFA_SECRET);
    expect(serialized).not.toContain(TEMPORARY_PASSWORD_HASH);
  });

  it('derives isPlatformBanned and the latest device from an include', async () => {
    seed(
      'User',
      userRow({ id: 'u1' }),
      userRow({ id: 'u2', email: 'b@x.org' }),
    );
    seed(
      'UserDevice',
      {
        id: 'd-old',
        userId: 'u1',
        lastIp: '10.0.0.1',
        fingerprint: 'fp-old',
        lastLoginAt: day(5),
      },
      {
        id: 'd-new',
        userId: 'u1',
        lastIp: '10.0.0.9',
        fingerprint: 'fp-new',
        lastLoginAt: day(1),
      },
      {
        id: 'd-banned',
        userId: 'u2',
        lastIp: '10.0.0.66',
        fingerprint: 'fp-banned',
        lastLoginAt: day(2),
      },
    );
    seed('SecurityBlacklist', { id: 'b1', value: 'fp-banned' });

    const result = await AdminService.getUsers(1, 10);
    const alice = result.users.find((user) => user.id === 'u1');
    const bob = result.users.find((user) => user.id === 'u2');

    expect(alice.lastIp).toBe('10.0.0.9');
    expect(alice.fingerprint).toBe('fp-new');
    expect(alice.isPlatformBanned).toBe(false);
    // `devices` is dropped from the list payload after the latest one is read.
    expect('devices' in alice).toBe(true);
    expect(alice.devices).toBeUndefined();
    expect(bob.isPlatformBanned).toBe(true);

    // The include asks for one device, newest login first.
    const statement = readCall('User', 'findMany');
    expect(statement.include).toEqual({
      devices: { orderBy: { lastLoginAt: 'desc' }, take: 1 },
    });
  });

  it('resolves the role set through the assignment table', async () => {
    seed('User', userRow({ id: 'u1' }));
    seed('UserRole', roleRow('r-user', 'USER'), roleRow('r-admin', 'ADMIN'));
    seed(
      'UserRoleAssignment',
      { id: 'a1', userId: 'u1', roleId: 'r-user' },
      { id: 'a2', userId: 'u1', roleId: 'r-admin' },
    );

    const [user] = (await AdminService.getUsers(1, 10)).users;

    expect(user.roles.sort()).toEqual(['ADMIN', 'USER']);
    expect(user.role).toBe('ADMIN');
    expect(user.roleId).toBe('r-admin');
    expect(user.roleAssignments).toBeUndefined();
    // No permission tree is attached, so the union stays empty.
    expect(user.permissions).toEqual([]);
  });
});

describe('AdminService.getUsers filters', () => {
  const withRoles = (id, names) =>
    userRow({
      id,
      roleAssignments: names.map((name) => ({ role: { name } })),
    });

  it('narrows the query and the total together, so the total is the match count', async () => {
    seed(
      'User',
      userRow({ id: 'on', mfaEnabled: true }),
      userRow({ id: 'off', mfaEnabled: false }),
    );

    const result = await AdminService.getUsers(1, 10, { mfaEnabled: false });

    expect(result.users.map((user) => user.id)).toEqual(['off']);
    // The whole point of filtering in the query: the total describes the
    // filtered set, not the page and not the platform.
    expect(result.pagination.total).toBe(1);
    expect(readCall('User', 'count').where).toEqual(
      readCall('User', 'findMany').where,
    );
  });

  it('filters on isActive', async () => {
    seed(
      'User',
      userRow({ id: 'on', isActive: true }),
      userRow({ id: 'off', isActive: false }),
    );

    const result = await AdminService.getUsers(1, 10, { isActive: false });

    expect(result.users.map((user) => user.id)).toEqual(['off']);
  });

  it('reads emailVerified as the timestamp it is, not as a boolean', async () => {
    seed(
      'User',
      userRow({ id: 'yes', emailVerified: day(1) }),
      userRow({ id: 'no', emailVerified: null }),
    );

    const verified = await AdminService.getUsers(1, 10, {
      emailVerified: true,
    });
    expect(verified.users.map((user) => user.id)).toEqual(['yes']);

    const unverified = await AdminService.getUsers(1, 10, {
      emailVerified: false,
    });
    expect(unverified.users.map((user) => user.id)).toEqual(['no']);

    // Testing the column as a boolean would match nothing: every row holds
    // either a Date or null, never true or false. Both criteria are named
    // explicitly, in the order the two reads above issued them.
    const statements = v7.calls.filter(
      (call) => call.model === 'User' && call.op === 'findMany',
    );
    expect(statements[0].where.AND[0]).toEqual({
      emailVerified: { not: null },
    });
    expect(statements[1].where.AND[0]).toEqual({ emailVerified: null });
  });

  it('filters on the primary role, not on any role held', async () => {
    seed(
      'User',
      withRoles('plain-admin', ['ADMIN']),
      // Holds ADMIN as well, but SUPERADMIN outranks it, so the Role column
      // reads SUPERADMIN and an ADMIN filter must not return this account.
      withRoles('also-super', ['ADMIN', 'SUPERADMIN']),
      withRoles('teacher', ['TEACHER']),
    );

    const result = await AdminService.getUsers(1, 10, { roleName: 'ADMIN' });

    expect(result.users.map((user) => user.id)).toEqual(['plain-admin']);
  });

  it('shows an account with no assignments under USER, because the column does', async () => {
    seed(
      'User',
      withRoles('roleless', []),
      withRoles('explicit-user', ['USER']),
      withRoles('admin', ['ADMIN']),
    );

    const result = await AdminService.getUsers(1, 10, { roleName: 'USER' });

    // `getPrimaryRole([])` is null and the console labels that USER, so an
    // account with no assignment is displayed as USER and must be matched.
    expect(result.users.map((user) => user.id)).toEqual([
      'roleless',
      'explicit-user',
    ]);
  });

  it('combines filters as conjuncts rather than alternatives', async () => {
    seed(
      'User',
      userRow({ id: 'match', isActive: true, mfaEnabled: false }),
      userRow({ id: 'wrong-mfa', isActive: true, mfaEnabled: true }),
      userRow({ id: 'wrong-active', isActive: false, mfaEnabled: false }),
    );

    const result = await AdminService.getUsers(1, 10, {
      isActive: true,
      mfaEnabled: false,
    });

    expect(result.users.map((user) => user.id)).toEqual(['match']);
    expect(readCall('User', 'findMany').where.AND).toHaveLength(3);
  });

  it('treats an unusable filter value as no filter, never as false', () => {
    // The boundary: a malformed filter must widen the list, not silently return
    // a subset behind a page that looks filtered.
    expect(parseUserListFilters({ mfaEnabled: 'yes' }).mfaEnabled).toBeNull();
    expect(parseUserListFilters({ isActive: '' }).isActive).toBeNull();
    expect(parseUserListFilters({}).mfaEnabled).toBeNull();
    expect(parseUserListFilters({ roleName: '' }).roleName).toBeNull();

    // The two values that do mean something keep meaning it.
    expect(parseUserListFilters({ mfaEnabled: 'false' }).mfaEnabled).toBe(
      false,
    );
    expect(parseUserListFilters({ emailVerified: 'true' }).emailVerified).toBe(
      true,
    );
  });

  it('ignores a filter argument that is not an object', async () => {
    // `usersWhere` reads only a plain object. A bare string exposes
    // `String.prototype.search` - a truthy function - and would build a
    // criterion matching nothing: an empty list for a caller's mistake.
    seed('User', userRow({ id: 'u1' }));

    const result = await AdminService.getUsers(1, 10, 'alice');

    expect(result.users.map((user) => user.id)).toEqual(['u1']);
    expect(readCall('User', 'findMany').where).toEqual({ deletedAt: null });
  });
});

describe('AdminService.listAllUsers', () => {
  it('keeps the device array and the temporary password hash out of the payload', async () => {
    seed('User', userRow({ id: 'u1' }));
    seed(
      'UserDevice',
      ...Array.from({ length: 7 }, (_, index) => ({
        id: `d${index}`,
        userId: 'u1',
        lastIp: `10.0.0.${index}`,
        fingerprint: `fp${index}`,
        lastLoginAt: day(10 - index),
      })),
    );

    const [user] = (await AdminService.listAllUsers(1, 10)).users;

    // The include still reads five devices so the newest telemetry can be
    // derived, but the rows themselves never reach the response.
    expect('devices' in user).toBe(false);
    expect(user.devices).toBeUndefined();
    expect(user.temporaryPasswordHash).toBeUndefined();
    expect(JSON.stringify(user)).not.toContain(TEMPORARY_PASSWORD_HASH);

    // Newest login first: `d6` has the smallest `day()` offset.
    expect(user.lastIp).toBe('10.0.0.6');
    expect(user.fingerprint).toBe('fp6');

    expect(readCall('User', 'findMany').include).toEqual({
      devices: { orderBy: { lastLoginAt: 'desc' }, take: 5 },
    });
  });

  it('flags a user whose device IP is blacklisted', async () => {
    seed('User', userRow({ id: 'u1' }));
    seed('UserDevice', {
      id: 'd1',
      userId: 'u1',
      lastIp: '192.0.2.7',
      fingerprint: 'fp1',
      lastLoginAt: day(1),
    });
    seed('SecurityBlacklist', { id: 'b1', value: '192.0.2.7' });

    const [user] = (await AdminService.listAllUsers(1, 10)).users;
    expect(user.isPlatformBanned).toBe(true);
  });
});

describe('AdminService.updateUserRole', () => {
  const actor = { userId: 'admin-1', roles: ['ADMIN'] };
  const superActor = { userId: 'root-1', roles: ['SUPERADMIN'] };

  function seedRoleSwap() {
    seed('User', userRow({ id: 'u1', email: 'alice@example.org' }));
    seed('UserRole', roleRow('r-user', 'USER'), roleRow('r-admin', 'ADMIN'));
    seed('UserRoleAssignment', { id: 'a1', userId: 'u1', roleId: 'r-user' });
  }

  it('replaces the assignment set inside a callback transaction', async () => {
    seedRoleSwap();

    const result = await AdminService.updateUserRole(
      'u1',
      'r-admin',
      'admin-1',
      actor,
    );

    expect(v7.calls.some((call) => call.op === 'transaction')).toBe(true);
    expect(txOps()).toEqual([
      'UserRoleAssignment.deleteMany',
      'UserRoleAssignment.create',
    ]);
    expect(v7.store.UserRoleAssignment).toHaveLength(1);
    expect(v7.store.UserRoleAssignment[0].roleId).toBe('r-admin');
    expect(v7.store.UserRoleAssignment[0].assignedById).toBe('admin-1');

    expect(result.roles).toEqual(['ADMIN']);
    expect(result.role).toBe('ADMIN');
    expect(result.password).toBeUndefined();
  });

  it('lets a superadmin assign the SUPERADMIN role', async () => {
    seedRoleSwap();
    seed('UserRole', roleRow('r-super', 'SUPERADMIN'));

    const result = await AdminService.updateUserRole(
      'u1',
      'r-super',
      'root-1',
      superActor,
    );

    expect(result.role).toBe('SUPERADMIN');
    expect(v7.store.UserRoleAssignment).toHaveLength(1);
    expect(v7.store.UserRoleAssignment[0].roleId).toBe('r-super');
  });

  it('audits the previous and the new role set', async () => {
    seedRoleSwap();

    await AdminService.updateUserRole('u1', 'r-admin', 'admin-1', actor);

    expect(AuditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'admin-1',
        action: 'UPDATE_ROLE',
        details: expect.objectContaining({
          targetUserId: 'u1',
          targetUserEmail: 'alice@example.org',
          newPlatformRoles: ['ADMIN'],
          previousRoles: ['USER'],
        }),
      }),
    );
  });

  it('refuses a privileged role to a non-superadmin actor', async () => {
    seedRoleSwap();
    seed('UserRole', roleRow('r-super', 'SUPERADMIN'));

    await expect(
      AdminService.updateUserRole('u1', 'r-super', 'admin-1', actor),
    ).rejects.toThrow('Only a superadmin can assign the SUPERADMIN role');
    expect(v7.store.UserRoleAssignment).toHaveLength(1);
  });

  it('refuses to modify a superadmin unless the actor is one', async () => {
    seedRoleSwap();
    seed('UserRole', roleRow('r-super', 'SUPERADMIN'));
    seed('UserRoleAssignment', { id: 'a2', userId: 'u1', roleId: 'r-super' });

    await expect(
      AdminService.updateUserRole('u1', 'r-admin', 'admin-1', actor),
    ).rejects.toThrow('Only a superadmin can modify a superadmin');
  });

  it('reports an unknown role and an unknown user with their errors', async () => {
    seedRoleSwap();

    await expect(
      AdminService.updateUserRole('u1', 'r-missing', 'admin-1', actor),
    ).rejects.toThrow('Global Role r-missing not found');

    await expect(
      AdminService.updateUserRole('u-missing', 'r-admin', 'admin-1', actor),
    ).rejects.toThrow("User 'u-missing' not found");
  });
});

describe('AdminService.assignUserRole', () => {
  const actor = { userId: 'admin-1', roles: ['ADMIN'] };

  it('adds a role and keeps the existing ones', async () => {
    seed('User', userRow({ id: 'u1' }));
    seed('UserRole', roleRow('r-user', 'USER'), roleRow('r-admin', 'ADMIN'));
    seed('UserRoleAssignment', { id: 'a1', userId: 'u1', roleId: 'r-user' });

    const result = await AdminService.assignUserRole(
      'u1',
      'r-admin',
      'admin-1',
      actor,
    );

    expect(v7.store.UserRoleAssignment).toHaveLength(2);
    expect(result.roles.sort()).toEqual(['ADMIN', 'USER']);
    expect(AuditService.log).toHaveBeenCalledTimes(1);
  });

  it('is idempotent: an existing assignment writes nothing', async () => {
    seed('User', userRow({ id: 'u1' }));
    seed('UserRole', roleRow('r-admin', 'ADMIN'));
    seed('UserRoleAssignment', { id: 'a1', userId: 'u1', roleId: 'r-admin' });

    const result = await AdminService.assignUserRole(
      'u1',
      'r-admin',
      'admin-1',
      actor,
    );

    expect(ops()).not.toContain('UserRoleAssignment.create');
    expect(AuditService.log).not.toHaveBeenCalled();
    expect(result.roles).toEqual(['ADMIN']);
  });

  it('looks the assignment up by equality, not by a compound whereUnique', async () => {
    seed('User', userRow({ id: 'u1' }));
    seed('UserRole', roleRow('r-admin', 'ADMIN'));
    seed('UserRoleAssignment', { id: 'a1', userId: 'u1', roleId: 'r-admin' });

    await AdminService.assignUserRole('u1', 'r-admin', 'admin-1', actor);

    const lookup = readCall('UserRoleAssignment', 'findFirst');
    expect(lookup.where).toEqual({ userId: 'u1', roleId: 'r-admin' });
  });
});

describe('AdminService.removeUserRole', () => {
  const actor = { userId: 'admin-1', roles: ['ADMIN'] };

  it('deletes only the requested assignment', async () => {
    seed('User', userRow({ id: 'u1' }));
    seed('UserRole', roleRow('r-user', 'USER'), roleRow('r-admin', 'ADMIN'));
    seed(
      'UserRoleAssignment',
      { id: 'a1', userId: 'u1', roleId: 'r-user' },
      { id: 'a2', userId: 'u1', roleId: 'r-admin' },
    );

    const result = await AdminService.removeUserRole(
      'u1',
      'r-admin',
      'admin-1',
      actor,
    );

    expect(v7.store.UserRoleAssignment).toHaveLength(1);
    expect(v7.store.UserRoleAssignment[0].roleId).toBe('r-user');
    expect(result.roles).toEqual(['USER']);
  });

  it('refuses to leave the account with no role', async () => {
    seed('User', userRow({ id: 'u1' }));
    seed('UserRole', roleRow('r-user', 'USER'));
    seed('UserRoleAssignment', { id: 'a1', userId: 'u1', roleId: 'r-user' });

    await expect(
      AdminService.removeUserRole('u1', 'r-user', 'admin-1', actor),
    ).rejects.toThrow(
      'Cannot remove the last role assignment; assign another role first',
    );
    expect(v7.store.UserRoleAssignment).toHaveLength(1);
  });

  it('refuses to strip a privileged role without a superadmin actor', async () => {
    seed('User', userRow({ id: 'u1' }));
    seed('UserRole', roleRow('r-teacher', 'TEACHER'));
    seed(
      'UserRoleAssignment',
      { id: 'a1', userId: 'u1', roleId: 'r-teacher' },
      { id: 'a2', userId: 'u1', roleId: 'r-user' },
    );

    await expect(
      AdminService.removeUserRole('u1', 'r-teacher', 'admin-1', actor),
    ).rejects.toThrow('Only a superadmin can remove the TEACHER role');
  });
});

describe('AdminService.removeMember', () => {
  it('downgrades the account to USER inside a transaction', async () => {
    seed('User', userRow({ id: 'u1' }));
    seed('UserRole', roleRow('r-user', 'USER'), roleRow('r-admin', 'ADMIN'));
    seed('UserRoleAssignment', { id: 'a1', userId: 'u1', roleId: 'r-admin' });

    const result = await AdminService.removeMember('u1', 'admin-1');

    expect(txOps()).toEqual([
      'UserRoleAssignment.deleteMany',
      'UserRoleAssignment.create',
    ]);
    expect(v7.store.UserRoleAssignment[0].roleId).toBe('r-user');
    expect(result.roles).toEqual(['USER']);
    expect(AuditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'REMOVE_MEMBER',
        details: expect.objectContaining({
          context: 'platform_access_revocation',
        }),
      }),
    );
  });

  it('fails loudly when the default USER role is missing', async () => {
    seed('User', userRow({ id: 'u1' }));

    await expect(AdminService.removeMember('u1', 'admin-1')).rejects.toThrow(
      'Default USER role not found in system.',
    );
  });

  it('reports an unknown user without touching the assignment table', async () => {
    seed('UserRole', roleRow('r-user', 'USER'));

    await expect(
      AdminService.removeMember('u-missing', 'admin-1'),
    ).rejects.toThrow("User 'u-missing' not found");
    expect(ops()).not.toContain('UserRoleAssignment.deleteMany');
  });
});

describe('AdminService.updateMember', () => {
  it('returns only the five selected columns', async () => {
    seed('User', userRow({ id: 'u1' }));

    const updated = await AdminService.updateMember(
      'u1',
      { name: 'Alicia', isActive: false },
      'admin-1',
    );

    expect(updated).toEqual({
      id: 'u1',
      name: 'Alicia',
      email: 'alice@example.org',
      isActive: false,
      createdAt: expect.any(Date),
    });
    expect(updated.password).toBeUndefined();
    expect(v7.store.User[0].name).toBe('Alicia');
    expect(AuditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'UPDATE_MEMBER',
        details: expect.objectContaining({
          updatedFields: ['name', 'isActive'],
        }),
      }),
    );

    const statement = readCall('User', 'update');
    expect(statement.select).toEqual({
      id: true,
      name: true,
      email: true,
      isActive: true,
      createdAt: true,
    });
  });

  it('translates the P2025 of a missing row into the 404', async () => {
    await expect(
      AdminService.updateMember('u-missing', { name: 'x' }, 'admin-1'),
    ).rejects.toThrow("User 'u-missing' not found");
    expect(AuditService.log).not.toHaveBeenCalled();
  });
});

describe('AdminService.getRoles', () => {
  it('orders roles by name ascending', async () => {
    seed(
      'UserRole',
      roleRow('r1', 'USER'),
      roleRow('r2', 'ADMIN'),
      roleRow('r3', 'TEACHER'),
    );

    const roles = await AdminService.getRoles();
    expect(roles.map((role) => role.name)).toEqual([
      'ADMIN',
      'TEACHER',
      'USER',
    ]);
    expect(readCall('UserRole', 'findMany').orderBy).toEqual({ name: 'asc' });
  });
});

describe('AdminService.getAuditLogs', () => {
  it('narrows the related user to name and email only', async () => {
    seed('User', userRow({ id: 'u1' }));
    seed('AuditLog', {
      id: 'log1',
      userId: 'u1',
      action: 'LOGIN',
      createdAt: day(1),
    });

    const result = await AdminService.getAuditLogs(1, 20);

    expect(result.logs).toHaveLength(1);
    expect(result.logs[0].user).toEqual({
      name: 'Alice Martin',
      email: 'alice@example.org',
    });
    expect(Object.keys(result.logs[0].user).sort()).toEqual(['email', 'name']);
    expect(JSON.stringify(result)).not.toContain(PASSWORD_HASH);
    expect(result.pagination.total).toBe(1);
  });

  it('paginates with skip and take', async () => {
    seed(
      'AuditLog',
      ...Array.from({ length: 5 }, (_, index) => ({
        id: `log${index}`,
        userId: null,
        action: 'LOGIN',
        createdAt: day(index),
      })),
    );

    const result = await AdminService.getAuditLogs(2, 2);

    expect(result.logs.map((log) => log.id)).toEqual(['log2', 'log3']);
    expect(result.pagination).toEqual({
      total: 5,
      pages: 3,
      page: 2,
      limit: 2,
    });

    const statement = readCall('AuditLog', 'findMany');
    expect(statement.orderBy).toEqual({ createdAt: 'desc' });
    expect(statement.skip).toBe(2);
    expect(statement.take).toBe(2);
  });

  it('reads the whole trail when no scope is asked for', async () => {
    seed(
      'AuditLog',
      { id: 'log1', userId: null, action: 'LOGIN_SUCCESS', createdAt: day(1) },
      { id: 'log2', userId: null, action: 'UPDATE_ROLE', createdAt: day(2) },
    );

    const result = await AdminService.getAuditLogs(1, 20);

    expect(readCall('AuditLog', 'findMany').where).toBeUndefined();
    expect(readCall('AuditLog', 'count').where).toBeUndefined();
    expect(result.logs.map((log) => log.action).sort()).toEqual([
      'LOGIN_SUCCESS',
      'UPDATE_ROLE',
    ]);
  });

  it('narrows the administrative scope to operations on identities and access', async () => {
    seed(
      'AuditLog',
      { id: 'log1', userId: null, action: 'LOGIN_SUCCESS', createdAt: day(1) },
      { id: 'log2', userId: null, action: 'UPDATE_ROLE', createdAt: day(2) },
      { id: 'log3', userId: null, action: 'CLASS_CREATED', createdAt: day(3) },
      {
        id: 'log4',
        userId: null,
        action: 'USER_DEACTIVATED',
        createdAt: day(4),
      },
    );

    const result = await AdminService.getAuditLogs(1, 20, 'administrative');

    // Sign-in noise and teacher-owned academic work are out; administration is in.
    expect(result.logs.map((log) => log.action).sort()).toEqual([
      'UPDATE_ROLE',
      'USER_DEACTIVATED',
    ]);

    const statement = readCall('AuditLog', 'findMany');
    expect(statement.where.action.in).toContain('UPDATE_ROLE');
    expect(statement.where.action.in).toContain('INVITE_REVOKED');
    expect(statement.where.action.in).not.toContain('LOGIN_SUCCESS');
    expect(statement.where.action.in).not.toContain('CLASS_CREATED');
    expect(statement.where.action.in).not.toContain('REFRESH_SUCCESS');
  });

  it('counts the scoped set, not the table, so the total describes the page', async () => {
    seed(
      'AuditLog',
      { id: 'log1', userId: null, action: 'LOGIN_SUCCESS', createdAt: day(1) },
      { id: 'log2', userId: null, action: 'LOGIN_SUCCESS', createdAt: day(2) },
      {
        id: 'log3',
        userId: null,
        action: 'PERMISSION_GRANTED',
        createdAt: day(3),
      },
    );

    const result = await AdminService.getAuditLogs(1, 20, 'administrative');

    expect(result.pagination.total).toBe(1);
    expect(readCall('AuditLog', 'count').where.action.in).toEqual(
      readCall('AuditLog', 'findMany').where.action.in,
    );
  });

  it('treats an unknown scope as no scope rather than hiding events', async () => {
    seed('AuditLog', {
      id: 'log1',
      userId: null,
      action: 'LOGIN_SUCCESS',
      createdAt: day(1),
    });

    const result = await AdminService.getAuditLogs(1, 20, 'typo');

    expect(readCall('AuditLog', 'findMany').where).toBeUndefined();
    expect(result.logs).toHaveLength(1);
  });
});

describe('AdminService.getStats', () => {
  /**
   * Seeds the fixture and returns the exact signup instants it used.
   *
   * Returning them is what keeps the `signupsByDay` expectation deterministic.
   * `day(offset)` is relative to `Date.now()`, so the day a seeded row falls in
   * depends on the wall clock at seed time: a second `new Date()` in the
   * assertion can straddle UTC midnight and disagree with the service, which
   * buckets (correctly) by each row's own UTC date.
   *
   * @returns {{ u1: Date, u2: Date, u3: Date }} the timestamps written to the
   *   store, keyed by user id. `u3` is soft-deleted and therefore outside the
   *   signup window.
   */
  function seedStats() {
    const signupAt = {
      u1: day(0.1),
      u2: day(0.2),
      u3: day(0.3),
    };

    seed(
      'User',
      userRow({
        id: 'u1',
        emailVerified: new Date(),
        mfaEnabled: true,
        createdAt: signupAt.u1,
      }),
      userRow({
        id: 'u2',
        email: 'bob@example.org',
        name: 'Bob',
        isActive: false,
        lockUntil: new Date(Date.now() + 60_000),
        createdAt: signupAt.u2,
      }),
      userRow({
        id: 'u3',
        email: 'gone@example.org',
        deletedAt: day(0.5),
        createdAt: signupAt.u3,
      }),
      // A lock that has already expired: it must not be counted, and this is the
      // only row that says so. With just the future-dated lock on `u2`, dropping
      // the `lockUntil > now` comparison still produced the same total. Dated
      // outside every signup window and inactive, so it moves the population
      // counts and nothing else.
      userRow({
        id: 'u4',
        email: 'past@example.org',
        name: 'Past Lock',
        isActive: false,
        lockUntil: day(2),
        createdAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000),
      }),
    );
    seed('UserRole', roleRow('r-admin', 'ADMIN'));
    seed('UserRoleAssignment', { id: 'a1', userId: 'u1', roleId: 'r-admin' });
    seed(
      'AuditLog',
      { id: 'l1', action: 'LOGIN_FAIL', createdAt: day(0.1) },
      { id: 'l2', action: 'login_fail', createdAt: day(0.2) },
      { id: 'l3', action: 'LOGIN_SUCCESS', createdAt: day(0.3) },
      { id: 'l4', action: 'LOGIN_FAIL', createdAt: day(5) },
    );

    seed(
      'RefreshToken',
      { id: 't1', expiresAt: new Date(Date.now() + 60_000) },
      { id: 't2', expiresAt: new Date(Date.now() - 60_000) },
    );

    return signupAt;
  }

  it('counts each bucket through count terminals', async () => {
    seedStats();

    const stats = await AdminService.getStats();

    expect(stats.totalUsers).toBe(4);
    expect(stats.liveUsers).toBe(3);
    expect(stats.activeUsers).toBe(1);
    expect(stats.inactiveUsers).toBe(2);
    // The invariant every consumer depends on: the live population is exactly
    // the active bucket plus the inactive one. The soft-deleted `u3` is in
    // `totalUsers` only, which is why that figure must never be labelled "the
    // accounts that exist".
    expect(stats.liveUsers).toBe(stats.activeUsers + stats.inactiveUsers);
    // u2 holds a future lock and u4 an expired one: only the first counts.
    expect(stats.lockedUsers).toBe(1);
    expect(stats.emailVerified).toBe(1);
    expect(stats.mfaEnabled).toBe(1);
    expect(stats.mfaAdoptionRate).toBe(25);
    expect(stats.newUsers24h).toBe(2);
    expect(stats.newUsers7d).toBe(2);
    expect(stats.newUsers30d).toBe(2);
    expect(stats.activeSessions).toBe(1);
    // Two `count` terminals remain: the failed-login audit count and the
    // live-session refresh-token count. The ten `User.count` calls this used to
    // make are gone -- every account bucket now comes from a single
    // `User.findMany`, which is why the console stopped rendering this endpoint
    // as an N+1 query. The bucket assertions above are what verify the
    // arithmetic; this only pins the shape they are read from.
    expect(ops().filter((op) => op.endsWith('.count'))).toHaveLength(2);
    expect(ops().filter((op) => op === 'User.count')).toHaveLength(0);
    expect(ops().filter((op) => op === 'User.findMany')).toHaveLength(3);
  });

  it('filters failed logins with a case-insensitive contains and a cutoff', async () => {
    seedStats();

    const stats = await AdminService.getStats();
    expect(stats.failedLogins24h).toBe(2);

    const statement = v7.calls.find(
      (call) =>
        call.model === 'AuditLog' &&
        call.op === 'count' &&
        call.where?.action !== undefined,
    );
    expect(statement.where.action).toEqual({
      contains: 'FAIL',
      mode: 'insensitive',
    });
    expect(statement.where.createdAt.gte).toBeInstanceOf(Date);
  });

  it('builds signupsByDay from the rows, ascending, day-bucketed', async () => {
    const signupAt = seedStats();

    const stats = await AdminService.getStats();

    // Derived from the exact instants seeded above, never from a second reading
    // of the clock. Only the two live rows are in the 30-day window (`u3` is
    // soft-deleted), and they share a UTC day except in the small window where
    // `day(0.1)` and `day(0.2)` straddle midnight — which is precisely why the
    // expectation is built from the rows instead of from today's date.
    const seeds = [signupAt.u1, signupAt.u2];
    const expectedDates = [...new Set(seeds.map(utcDay))].sort();
    const expected = expectedDates.map((date) => ({
      date,
      count: seeds.filter((value) => utcDay(value) === date).length,
    }));

    expect(stats.signupsByDay).toEqual(expected);
    // Both live rows are counted, no day is invented, and the order is ascending.
    expect(
      stats.signupsByDay.reduce((total, bucket) => total + bucket.count, 0),
    ).toBe(2);
    expect(stats.signupsByDay.map((bucket) => bucket.date)).toEqual(
      [...expectedDates].sort(),
    );

    // The 30-day window is read as rows, not aggregated in SQL.
    const window = v7.calls.find(
      (call) =>
        call.model === 'User' &&
        call.op === 'findMany' &&
        call.select !== undefined &&
        Object.keys(call.select).length === 1 &&
        call.select.createdAt === true,
    );
    expect(window).toBeDefined();
    expect(window.where).toEqual({
      createdAt: { gte: expect.any(Date) },
      deletedAt: null,
    });
  });

  it('buckets a signup by its own UTC day across UTC midnight', async () => {
    // Two rows one millisecond apart, on opposite sides of the current UTC
    // midnight: the same elapsed distance from "now" is irrelevant, because the
    // bucket is the row's own UTC calendar day. This expectation holds at every
    // hour of the day, including 00:00-04:48 UTC where `day(0.1)` and `day(0.2)`
    // split into different buckets.
    const startOfUtcDay = new Date();
    startOfUtcDay.setUTCHours(0, 0, 0, 0);
    const endOfPreviousDay = new Date(startOfUtcDay.getTime() - 1);

    seed(
      'User',
      userRow({ id: 'prev', createdAt: endOfPreviousDay }),
      userRow({
        id: 'today',
        email: 'today@example.org',
        createdAt: startOfUtcDay,
      }),
    );

    const stats = await AdminService.getStats();

    expect(stats.signupsByDay).toEqual([
      { date: utcDay(endOfPreviousDay), count: 1 },
      { date: utcDay(startOfUtcDay), count: 1 },
    ]);
    // Distinct buckets, ascending: the previous day first, the current day last.
    expect(utcDay(endOfPreviousDay)).not.toBe(utcDay(startOfUtcDay));
    expect(stats.signupsByDay[0].date < stats.signupsByDay[1].date).toBe(true);
  });

  it('keeps the recentUsers shape and resolves the role from assignments', async () => {
    seedStats();

    const stats = await AdminService.getStats();
    const [recent] = stats.recentUsers;

    expect(recent.id).toBe('u1');
    expect(recent.role).toBe('ADMIN');
    expect('userRole' in recent).toBe(true);
    expect(recent.userRole).toBeUndefined();
    expect(recent.roleAssignments).toBeUndefined();
    expect(recent.password).toBeUndefined();
  });

  it('narrows recentActivity to name and email on the related user', async () => {
    seedStats();

    const stats = await AdminService.getStats();
    expect(stats.recentActivity).toHaveLength(4);
    for (const entry of stats.recentActivity) {
      expect(JSON.stringify(entry)).not.toContain(PASSWORD_HASH);
    }
  });
});
