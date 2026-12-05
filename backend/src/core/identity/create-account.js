import { AppError } from '../errors/errors.js';

/**
 * The one way an account comes into existence.
 *
 * Every path that creates a `User` — invitation acceptance, student provisioning,
 * seed, test routes — writes the same three rows, and every one of them used to
 * decide that for itself. Two did it correctly; the invitation path omitted the
 * profile for months, and the student path still does
 * (`docs/architecture/account_provisioning_contract.md`).
 *
 * ## The contract: `User` + `Profile` + `UserRoleAssignment`
 *
 * Not "every table with a `userId` column". The rows that matter are the ones
 * without which authentication, authorization, or the first role page fail:
 *
 * - `User` — the account;
 * - `Profile` — `GET /api/users/profile` reads it on every guarded layout, and
 *   without it the read answered `400`, which sent the caller back to the sign-in
 *   page they had just come from;
 * - `UserRoleAssignment` — routing (`getPostLoginUrl`) and every
 *   `requirePermission`.
 *
 * Everything else is deliberately absent. A `RefreshToken` minted at registration
 * would be a session before any login; an `Account` row would claim an OAuth link
 * that does not exist, and `loginWithOAuth` matches on exactly that row. See § 2.3
 * of the contract for the full list and the reason for each.
 *
 * ## Why `tx` is mandatory
 *
 * A helper that opens its own transaction cannot be composed, and
 * `provisionStudent` must run inside its caller's transaction — the import path
 * provisions a whole chunk of rows atomically (BR-3.23a). Taking `tx` as a
 * required argument is what lets that rule keep holding while this function
 * becomes the single write path.
 *
 * @param {object} params
 * @param {object} params.tx a Prisma transaction client. Required.
 * @param {string} params.email
 * @param {string|null} [params.name]
 * @param {string|null} [params.passwordHash] a usable credential, or `null` when
 *   the account is provisioned with a one-time password instead.
 * @param {string|null} [params.temporaryPasswordHash] marks a mandatory
 *   first-login setup as still pending.
 * @param {string} params.roleId the role to grant. Resolved by the caller — every
 *   current caller already holds an id, and passing a name would add a second
 *   lookup and a second way to fail.
 * @param {string|null} [params.assignedById] who granted the role.
 * @param {Date|null} [params.emailVerified] `null` leaves the account unverified.
 * @param {boolean} [params.isActive]
 * @returns {Promise<object>} the created `User` row
 * @throws {AppError} when a required argument is missing (a programmer error)
 */
export async function createAccount({
  tx,
  email,
  name = null,
  passwordHash = null,
  temporaryPasswordHash = null,
  roleId,
  assignedById = null,
  emailVerified = new Date(),
  isActive = true,
} = {}) {
  requireArgument(tx, 'tx');
  requireArgument(email, 'email');
  requireArgument(roleId, 'roleId');

  const user = await tx.user.create({
    data: {
      email,
      name,
      password: passwordHash,
      temporaryPasswordHash,
      isActive,
      emailVerified,
    },
  });

  // The row whose absence caused this module to exist. It is created here rather
  // than by the caller: anything a caller can forget independently will be
  // forgotten independently.
  await tx.profile.create({ data: { userId: user.id } });

  // `upsert`, not `create`: the invitation path re-grants idempotently so a
  // replayed acceptance cannot fail on a duplicate, and the empty `update` keeps
  // the original assigner intact. `@@unique([userId, roleId])` makes it exact.
  await tx.userRoleAssignment.upsert({
    where: { userId_roleId: { userId: user.id, roleId } },
    create: { userId: user.id, roleId, assignedById },
    update: {},
  });

  return user;
}

/**
 * Rejects a missing required argument.
 *
 * These are programmer errors, not request errors: a caller that omits `tx` or
 * `roleId` has a bug, and `isOperational: false` says so to the error handler.
 *
 * @param {unknown} value
 * @param {string} field
 */
function requireArgument(value, field) {
  const missing =
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.length === 0);

  if (missing) {
    throw new AppError(
      `createAccount requires \`${field}\``,
      500,
      false,
      'ACCOUNT_PROVISIONING_INVALID',
    );
  }
}
