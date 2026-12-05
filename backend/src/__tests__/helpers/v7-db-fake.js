/**
 * In-memory Prisma ORM 7 client stand-in for DB-free suites.
 *
 * It reproduces the v7 surface these suites assert against: one call per
 * statement with a single argument object (`where`, `select`, `include`,
 * `orderBy`, `skip`, `take`, `data`, `create`/`update`), object-shaped
 * projections, `{ count }` from the bulk terminals, and both the array and the
 * callback form of `$transaction`.
 *
 * Every statement is pushed onto `state.calls` as
 * `{ model, op, where, select, include, data, orderBy, skip, take }`, against
 * the *model* name (`User`) rather than the delegate name (`user`), so a suite
 * can seed `state.store.User` and assert `callsFor('User', 'findUnique')`.
 *
 * `state.failOn({ model, op, args })` may return an Error: it is thrown when
 * that statement runs, which is how the rollback and rotation tests simulate a
 * failing write without a database.
 */
export function createV7DbFake(state = {}) {
  if (!state.store) state.store = {};
  if (!state.calls) state.calls = [];

  const { store, calls } = state;

  /** Delegate name on the client -> Prisma model name. */
  const STORE_KEY = {
    account: 'Account',
    activityLog: 'ActivityLog',
    assessmentVersionClass: 'AssessmentVersionClass',
    auditLog: 'AuditLog',
    authenticator: 'Authenticator',
    blacklistedToken: 'BlacklistedToken',
    classGroup: 'ClassGroup',
    device: 'Device',
    enrollment: 'Enrollment',
    mfaRecoveryCode: 'MfaRecoveryCode',
    notification: 'Notification',
    passwordResetToken: 'PasswordResetToken',
    permission: 'Permission',
    profile: 'Profile',
    pushSubscription: 'PushSubscription',
    refreshToken: 'RefreshToken',
    rolePermission: 'RolePermission',
    securityBlacklist: 'SecurityBlacklist',
    session: 'Session',
    studentProfile: 'StudentProfile',
    user: 'User',
    userDevice: 'UserDevice',
    userRole: 'UserRole',
    userRoleAssignment: 'UserRoleAssignment',
    verificationToken: 'VerificationToken',
  };

  const rowsOf = (model) => {
    store[model] ??= [];
    return store[model];
  };

  const same = (left, right) => {
    if (left instanceof Date && right instanceof Date) {
      return left.getTime() === right.getTime();
    }
    if (left instanceof Date || right instanceof Date) {
      return Number(left) === Number(right);
    }
    return left === right;
  };

  const isPlainObject = (value) =>
    value !== null &&
    typeof value === 'object' &&
    !(value instanceof Date) &&
    !Array.isArray(value);

  /**
   * Evaluates a v7 `where` object against one row: scalars compare by value,
   * `not`/`in`/`notIn`/`gt`/`gte`/`lt`/`lte`/`contains` are honoured, `AND`/
   * `OR`/`NOT` recurse, and an object condition on a relation recurses into the
   * related row when the fixture carries it inline.
   */
  const matches = (row, where) => {
    if (!where) return true;
    if (!row) return false;

    return Object.entries(where).every(([field, condition]) => {
      if (field === 'AND') {
        return [].concat(condition).every((part) => matches(row, part));
      }
      if (field === 'OR') {
        return [].concat(condition).some((part) => matches(row, part));
      }
      if (field === 'NOT') {
        return ![].concat(condition).some((part) => matches(row, part));
      }

      const value = row[field];

      if (condition instanceof Date) return same(value, condition);

      if (!isPlainObject(condition)) return same(value, condition);

      const keys = Object.keys(condition);
      const isOperator = keys.every((key) =>
        [
          'not',
          'in',
          'notIn',
          'gt',
          'gte',
          'lt',
          'lte',
          'contains',
          'startsWith',
          'endsWith',
          'equals',
        ].includes(key),
      );

      if (!isOperator) {
        // Relation filter (`classGroup: { teacherId }`) — recurse when the
        // fixture nests the related row, otherwise report no match.
        return isPlainObject(value) ? matches(value, condition) : false;
      }

      return keys.every((key) => {
        const target = condition[key];
        if (key === 'not') return !same(value, target);
        if (key === 'in') return target.some((entry) => same(value, entry));
        if (key === 'notIn') {
          return !target.some((entry) => same(value, entry));
        }
        if (key === 'equals') return same(value, target);
        if (key === 'contains') {
          return String(value ?? '')
            .toLowerCase()
            .includes(String(target).toLowerCase());
        }
        if (key === 'startsWith') {
          return String(value ?? '')
            .toLowerCase()
            .startsWith(String(target).toLowerCase());
        }
        if (key === 'endsWith') {
          return String(value ?? '')
            .toLowerCase()
            .endsWith(String(target).toLowerCase());
        }

        const left = value instanceof Date ? value.getTime() : value;
        const right = target instanceof Date ? target.getTime() : target;
        if (key === 'gt') return left > right;
        if (key === 'gte') return left >= right;
        if (key === 'lt') return left < right;
        return left <= right;
      });
    });
  };

  /**
   * A v7 `select` keeps the columns flagged true. A nested object entry is a
   * relation: the fixture's inline value is copied through, so suites that do
   * not model relations simply see `undefined` instead of a crash.
   */
  const project = (row, select) => {
    if (!select) return { ...row };

    return Object.fromEntries(
      Object.entries(select)
        .filter(([, wanted]) => Boolean(wanted))
        .map(([column]) => [column, row[column]]),
    );
  };

  /**
   * Declared to-one relations, resolved by key lookup instead of being copied
   * from the fixture. Prisma returns `null` for a missing to-one relation, and
   * production code branches on exactly that, so this has to be real.
   */
  const RELATIONS = {
    StudentProfile: {
      user: { model: 'User', foreignKey: 'id', localKey: 'userId' },
    },
    User: {
      studentProfile: {
        model: 'StudentProfile',
        foreignKey: 'userId',
        localKey: 'id',
      },
    },
    Enrollment: {
      studentProfile: {
        model: 'StudentProfile',
        foreignKey: 'id',
        localKey: 'studentProfileId',
      },
      classGroup: {
        model: 'ClassGroup',
        foreignKey: 'id',
        localKey: 'classGroupId',
      },
    },
    UserRoleAssignment: {
      role: { model: 'UserRole', foreignKey: 'id', localKey: 'roleId' },
      user: { model: 'User', foreignKey: 'id', localKey: 'userId' },
    },
  };

  const findRelated = (row, model, field) => {
    const spec = RELATIONS[model]?.[field];
    if (!spec) return row[field];
    const related = rowsOf(spec.model).find(
      (candidate) => candidate[spec.foreignKey] === row[spec.localKey],
    );
    return related ?? null;
  };

  /** Applies `select` and `include`, resolving each declared relation. */
  const resolveRow = (row, model, args = {}) => {
    if (!row) return row;

    const out = args.select ? project(row, args.select) : { ...row };

    for (const [field, wanted] of Object.entries(args.select ?? {})) {
      if (!wanted || typeof wanted !== 'object') continue;
      const related = findRelated(row, model, field);
      const nestedModel = RELATIONS[model]?.[field]?.model ?? field;
      out[field] = related ? resolveRow(related, nestedModel, wanted) : null;
    }

    for (const [field, wanted] of Object.entries(args.include ?? {})) {
      if (!wanted) continue;
      const related = findRelated(row, model, field);
      const nestedModel = RELATIONS[model]?.[field]?.model ?? field;
      out[field] = related
        ? resolveRow(
            related,
            nestedModel,
            typeof wanted === 'object' ? wanted : {},
          )
        : null;
    }

    return out;
  };

  const orderEntries = (orderBy) => {
    if (!orderBy) return [];
    return Array.isArray(orderBy) ? orderBy : [orderBy];
  };

  const sortRows = (rows, orderBy) => {
    const entries = orderEntries(orderBy);
    if (entries.length === 0) return rows;

    const fieldValue = (row, field) => {
      const raw = row[field];
      return raw instanceof Date ? raw.getTime() : raw;
    };

    return [...rows].sort((left, right) => {
      for (const entry of entries) {
        const [field, direction] = Object.entries(entry)[0];
        const a = fieldValue(left, field);
        const b = fieldValue(right, field);
        if (a === b) continue;
        return (a < b ? -1 : 1) * (direction === 'desc' ? -1 : 1);
      }
      return 0;
    });
  };

  const selectRows = (model, args = {}) => {
    const matched = rowsOf(model).filter((row) => matches(row, args.where));
    const sorted = sortRows(matched, args.orderBy);
    const skipped = args.skip ? sorted.slice(args.skip) : sorted;
    const taken = args.take ? skipped.slice(0, args.take) : skipped;
    return taken.map((row) => resolveRow(row, model, args));
  };

  const perform = (model, op, args, run) => {
    calls.push({
      model,
      op,
      where: args?.where,
      select: args?.select,
      include: args?.include,
      data: args?.data,
      create: args?.create,
      update: args?.update,
      orderBy: args?.orderBy,
      skip: args?.skip,
      take: args?.take,
    });

    const failure = state.failOn?.({ model, op, args });
    if (failure) throw failure;

    return run();
  };

  /**
   * Defers a statement until it is awaited. Suites build transaction statements
   * before handing the array to `$transaction`, and the rollback assertions
   * require that nothing touched the store before the snapshot was taken.
   */
  const deferred = (run) => {
    let promise;
    const settle = () => {
      promise ??= Promise.resolve().then(run);
      return promise;
    };

    return {
      // A thenable by design: the statement runs only when the service awaits
      // it, which is what makes the rollback snapshot meaningful.
      // biome-ignore lint/suspicious/noThenProperty: intentional thenable
      then(onFulfilled, onRejected) {
        return settle().then(onFulfilled, onRejected);
      },
      catch(onRejected) {
        return settle().then(undefined, onRejected);
      },
      finally(onFinally) {
        return settle().then(
          (value) => {
            onFinally();
            return value;
          },
          (error) => {
            onFinally();
            throw error;
          },
        );
      },
    };
  };

  const write = (model, op, args, run) =>
    deferred(() => perform(model, op, args, run));

  const modelApi = (model) => ({
    findUnique: (args = {}) =>
      deferred(() =>
        perform(model, 'findUnique', args, () => {
          const row = rowsOf(model).find((entry) => matches(entry, args.where));
          return row ? resolveRow(row, model, args) : null;
        }),
      ),

    findFirst: (args = {}) =>
      deferred(() =>
        perform(model, 'findFirst', args, () => {
          const row = rowsOf(model).find((entry) => matches(entry, args.where));
          return row ? resolveRow(row, model, args) : null;
        }),
      ),

    findMany: (args = {}) =>
      deferred(() =>
        perform(model, 'findMany', args, () => selectRows(model, args)),
      ),

    count: (args = {}) =>
      deferred(() =>
        perform(
          model,
          'count',
          args,
          () => rowsOf(model).filter((row) => matches(row, args.where)).length,
        ),
      ),

    create: (args = {}) =>
      write(model, 'create', args, () => {
        const rows = rowsOf(model);
        const row = { id: `${model}-${rows.length + 1}`, ...(args.data ?? {}) };
        rows.push(row);
        return resolveRow(row, model, args);
      }),

    createMany: (args = {}) =>
      write(model, 'createMany', args, () => {
        const rows = rowsOf(model);
        const inserted = [].concat(args.data ?? []);
        for (const entry of inserted) {
          rows.push({ id: `${model}-${rows.length + 1}`, ...entry });
        }
        return { count: inserted.length };
      }),

    update: (args = {}) =>
      write(model, 'update', args, () => {
        const row = rowsOf(model).find((entry) => matches(entry, args.where));
        if (!row) {
          const error = new Error(`${model} row not found`);
          error.code = 'P2025';
          throw error;
        }
        Object.assign(row, args.data ?? {});
        return resolveRow(row, model, args);
      }),

    updateMany: (args = {}) =>
      write(model, 'updateMany', args, () => {
        const affected = rowsOf(model).filter((row) =>
          matches(row, args.where),
        );
        for (const row of affected) Object.assign(row, args.data ?? {});
        return { count: affected.length };
      }),

    upsert: (args = {}) =>
      write(model, 'upsert', args, () => {
        const rows = rowsOf(model);
        const row = rows.find((entry) => matches(entry, args.where));
        if (row) {
          Object.assign(row, args.update ?? {});
          return resolveRow(row, model, args);
        }
        const created = {
          id: `${model}-${rows.length + 1}`,
          ...(args.create ?? {}),
        };
        rows.push(created);
        return project(created, args.select);
      }),

    delete: (args = {}) =>
      write(model, 'delete', args, () => {
        const rows = rowsOf(model);
        const index = rows.findIndex((entry) => matches(entry, args.where));
        if (index === -1) {
          const error = new Error(`${model} row not found`);
          error.code = 'P2025';
          throw error;
        }
        return project(rows.splice(index, 1)[0], args.select);
      }),

    deleteMany: (args = {}) =>
      write(model, 'deleteMany', args, () => {
        const rows = rowsOf(model);
        const removed = rows.filter((row) => matches(row, args.where));
        const kept = rows.filter((row) => !matches(row, args.where));
        rows.length = 0;
        rows.push(...kept);
        return { count: removed.length };
      }),
  });

  const snapshot = () =>
    Object.fromEntries(
      Object.entries(store).map(([model, rows]) => [
        model,
        rows.map((row) => ({ ...row })),
      ]),
    );

  const restore = (saved) => {
    for (const model of Object.keys(store)) delete store[model];
    for (const [model, rows] of Object.entries(saved)) store[model] = rows;
  };

  const transaction = (input) => {
    const saved = snapshot();
    const run =
      typeof input === 'function'
        ? () => input(prisma)
        : () => Promise.all(input);

    return run().catch((error) => {
      restore(saved);
      throw error;
    });
  };

  const prisma = new Proxy(
    {},
    {
      get: (_target, property) => {
        if (typeof property !== 'string') return undefined;
        if (property === '$transaction') return transaction;
        if (property === '$disconnect' || property === '$connect') {
          return async () => undefined;
        }
        // Keep the client from looking thenable.
        if (property === 'then') return undefined;
        return modelApi(STORE_KEY[property] ?? property);
      },
    },
  );

  return { prisma, store, calls };
}
