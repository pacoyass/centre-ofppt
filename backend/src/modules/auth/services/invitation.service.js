import crypto from 'node:crypto';
import { config } from '../../../core/config/index.js';
import prisma from '../../../core/config/prisma.js';
import {
  AppError,
  BadRequestError,
  ConflictError,
} from '../../../core/errors/errors.js';
import { createAccount } from '../../../core/identity/create-account.js';
import {
  isPrivilegedRole,
  roleAssignmentInclude,
  roleContextFromUser,
  toRoleNames,
} from '../../../core/security/roles.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';
import { hashPassword, hashToken } from '../../../core/utils/auth.js';
import { EmailService } from '../../../core/utils/email.service.js';
import { assertPasswordNotBreached } from '../../../core/utils/password-policy.js';

/** Roles that administrate invitations without ownership limits. */
const PLATFORM_ADMIN_ROLES = ['ADMIN', 'SUPERADMIN'];

/** Scalar columns the nested `invitedBy` relation exposes. */
const INVITED_BY_SELECT = { id: true, name: true, email: true };

/** Scalar columns the nested invitation `role` relation exposes. */
const INVITE_ROLE_SELECT = { id: true, name: true };

/** Scalar columns of a `user_role_assignments` row. */
const ROLE_ASSIGNMENT_SELECT = {
  id: true,
  userId: true,
  roleId: true,
  assignedAt: true,
  assignedById: true,
};

/** Unique, defined entries, preserving first-seen order. */
const uniqueIds = (values) => [...new Set(values.filter(Boolean))];

/** Indexes rows by `id`. */
const byId = (rows) => new Map(rows.map((row) => [row.id, row]));

/**
 * Phase 5.4: invitation ownership.
 *
 * The inviter identity always comes from the authenticated context
 * (`req.user`), never from a request body or query parameter, so a caller
 * cannot claim another user's invitations by supplying an id.
 */
function actorUserId(actor) {
  return typeof actor === 'string' ? actor : (actor?.userId ?? null);
}

function isPlatformAdmin(actor) {
  return toRoleNames(actor).some((name) => PLATFORM_ADMIN_ROLES.includes(name));
}

/**
 * ADMIN and SUPERADMIN manage every invitation; every other role manages only
 * the invitations it created itself.
 */
function canManageInvitation(actor, invitation) {
  if (isPlatformAdmin(actor)) return true;
  const userId = actorUserId(actor);
  return Boolean(userId) && invitation.invitedById === userId;
}

/**
 * Attaches the `invitedBy` and `role` relations to a page of invitations.
 *
 * Both are projected onto exactly the columns the nested relation selects
 * expose - never the whole user row, which would carry `password`,
 * `temporaryPasswordHash` and the MFA columns into the HTTP response.
 *
 * Query count is constant (two), never one per invitation.
 *
 * @param {Array<object>} invitations rows read from `team_invitations`
 * @returns {Promise<Array<object>>} the same rows with `invitedBy` and `role`
 */
async function attachInviterAndRole(invitations) {
  const inviterIds = uniqueIds(invitations.map((row) => row.invitedById));
  const roleIds = uniqueIds(invitations.map((row) => row.roleId));

  const [inviters, roles] = await Promise.all([
    inviterIds.length === 0
      ? []
      : prisma.user.findMany({
          where: { id: { in: inviterIds } },
          select: INVITED_BY_SELECT,
        }),
    roleIds.length === 0
      ? []
      : prisma.userRole.findMany({
          where: { id: { in: roleIds } },
          select: INVITE_ROLE_SELECT,
        }),
  ]);

  const inviterById = byId(inviters);
  const roleById = byId(roles);

  return invitations.map((invitation) => {
    const inviter = inviterById.get(invitation.invitedById) ?? null;
    const role = roleById.get(invitation.roleId) ?? null;

    return {
      ...invitation,
      // A nullable relation: v7 returned `null` when the row was absent.
      invitedBy: inviter
        ? { id: inviter.id, name: inviter.name, email: inviter.email }
        : null,
      role: role ? { id: role.id, name: role.name } : null,
    };
  });
}

/**
 * Replaces the invitation `role` with the invitee's primary role once the
 * invitation has been accepted.
 *
 * A `user.findFirst` with a nested `roleAssignments -> role` select was the
 * v7 read. The users, their assignments and the assigned roles are read in
 * three bulk queries and joined here. The assembled `roleAssignments` keeps
 * the nested-include shape (`{ ...assignment, role }`), so
 * `roleContextFromUser` is unchanged.
 *
 * @param {Array<object>} invitations relation-attached invitation rows
 * @returns {Promise<Array<object>>} the same rows, ACCEPTED ones re-roled
 */
async function attachAcceptedRole(invitations) {
  const accepted = invitations.filter((row) => row.status === 'ACCEPTED');
  if (accepted.length === 0) return invitations;

  const emails = [...new Set(accepted.map((row) => row.email))];

  const users = await prisma.user.findMany({
    where: { email: { in: emails } },
    select: { id: true, email: true },
  });

  const userIds = uniqueIds(users.map((user) => user.id));

  const assignments =
    userIds.length === 0
      ? []
      : await prisma.userRoleAssignment.findMany({
          where: { userId: { in: userIds } },
          select: ROLE_ASSIGNMENT_SELECT,
        });

  const roleIds = uniqueIds(assignments.map((assignment) => assignment.roleId));

  const roles =
    roleIds.length === 0
      ? []
      : await prisma.userRole.findMany({
          where: { id: { in: roleIds } },
          select: INVITE_ROLE_SELECT,
        });

  const roleById = byId(roles);

  /** userId -> `[{ ...assignment, role: { id, name } }]` */
  const assignmentsByUserId = new Map();
  for (const assignment of assignments) {
    const role = roleById.get(assignment.roleId) ?? null;
    const list = assignmentsByUserId.get(assignment.userId) ?? [];
    list.push({
      ...assignment,
      role: role ? { id: role.id, name: role.name } : null,
    });
    assignmentsByUserId.set(assignment.userId, list);
  }

  // `findFirst` by email: `email` is unique, so the first row wins, as before.
  const userByEmail = new Map();
  for (const user of users) {
    if (!userByEmail.has(user.email)) userByEmail.set(user.email, user);
  }

  /** email -> authorization context of that user */
  const roleContextByEmail = new Map();
  for (const [email, user] of userByEmail) {
    roleContextByEmail.set(
      email,
      roleContextFromUser({
        ...user,
        roleAssignments: assignmentsByUserId.get(user.id) ?? [],
      }),
    );
  }

  return invitations.map((invitation) => {
    if (invitation.status !== 'ACCEPTED') return invitation;

    const roleContext = roleContextByEmail.get(invitation.email) ?? null;
    if (roleContext?.primaryRole) {
      return { ...invitation, role: roleContext.primaryRole };
    }
    return invitation;
  });
}

export class InvitationService {
  /**
   * Creates a team invitation and sends an email to the recipient.
   * The invitee will be assigned the given role upon accepting.
   */
  static async createInvitation(inviterId, email, roleId, inviterRole) {
    // Validate the target role exists
    const role = await prisma.userRole.findUnique({ where: { id: roleId } });
    if (!role) {
      throw new AppError('Invalid role selected for invitation.', 400);
    }

    const inviterRoles = toRoleNames(inviterRole);
    const inviterIsPlatformAdmin =
      inviterRoles.includes('ADMIN') || inviterRoles.includes('SUPERADMIN');

    if (!inviterRoles.includes('SUPERADMIN') && isPrivilegedRole(role.name)) {
      throw new AppError(`Only a superadmin can invite a ${role.name}.`, 403);
    }

    // Phase 5.3: a professor provisions student accounts only. The check above
    // does not cover this, because ADMIN is deliberately absent from
    // PRIVILEGED_ROLES - without this guard a TEACHER could mint an ADMIN.
    if (!inviterIsPlatformAdmin && role.name !== 'USER') {
      throw new AppError('A teacher may only invite student accounts.', 403);
    }

    // If user already exists, prevent redundant admin invitations
    const existingUser = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        roleAssignments: roleAssignmentInclude,
      },
    });
    if (existingUser) {
      const currentRoles = toRoleNames(existingUser.roleAssignments);
      if (currentRoles.some((name) => ['ADMIN', 'SUPERADMIN'].includes(name))) {
        throw new AppError(
          'This user already has a platform administrative role.',
          400,
        );
      }
    }

    // Block duplicate pending invitations
    const pending = await prisma.teamInvitation.findFirst({
      where: {
        email,
        status: 'PENDING',
        expiresAt: { gt: new Date() },
      },
    });

    if (pending) {
      throw new AppError(
        'An active invitation already exists for this email address.',
        400,
      );
    }

    // AA-3: the raw token is minted here, placed in the acceptance URL below,
    // and then dropped. Only its SHA-256 digest is persisted, so the row can
    // neither be replayed nor read out of the database into a working link.
    const rawToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000); // 48 hours

    const created = await prisma.teamInvitation.create({
      data: {
        email,
        roleId,
        tokenHash: hashToken(rawToken),
        expiresAt,
        invitedById: inviterId,
      },
    });

    // The row read above for the privilege checks IS that same full
    // `user_roles` row, so attaching it reproduces the nested relation without
    // a second query.
    //
    // `created` carries `tokenHash`, never a token: the digest is returned to
    // the caller along with the rest of the row, which is harmless, whereas the
    // raw token below would be a usable credential in an HTTP response.
    const invitation = { ...created, role };

    const inviteLink = `${config.appUrl}/auth/invite/accept?token=${rawToken}`;
    // The invitation row exists from here on. Reporting a delivery failure as an
    // error would invite the inviter to create a second invitation for the same
    // address; the audit entry below still records that one was created.
    await EmailService.bestEffort('team invitation', () =>
      EmailService.sendTeamInvitation(email, role.name, inviteLink, inviterId),
    );

    await AuditService.log({
      userId: inviterId,
      action: AuditAction.USER_INVITED,
      details: { invitedEmail: email, role: role.name },
    });

    return invitation;
  }

  /**
   * Lists invitations, newest first.
   *
   * Phase 5.4: `actor` is the authenticated context. A platform admin sees
   * every invitation; any other caller is scoped to the invitations it created.
   * A missing actor resolves to `invitedById IS NULL`, which matches no row
   * because the column is non-nullable - the query fails closed rather than
   * exposing the whole table.
   */
  static async listInvitations(filters = {}, actor = null) {
    const where = {};

    if (filters.status) {
      where.status = filters.status;
    }
    // `{ contains, mode: 'insensitive' }` is an unanchored ILIKE.
    if (filters.email) {
      where.email = { contains: filters.email, mode: 'insensitive' };
    }
    if (!isPlatformAdmin(actor)) {
      const ownerId = actorUserId(actor);
      where.invitedById = ownerId ?? null;
    }

    // With no filter the statement is `SELECT ... ORDER BY "createdAt" DESC`
    // with no WHERE clause, so `where` is only applied when there is something
    // to filter on.
    const query = { orderBy: { createdAt: 'desc' } };
    if (Object.keys(where).length > 0) query.where = where;

    const invitations = await prisma.teamInvitation.findMany(query);

    const withRelations = await attachInviterAndRole(invitations);
    return attachAcceptedRole(withRelations);
  }

  /**
   * Revokes a pending invitation. Only PENDING invitations can be revoked.
   *
   * Phase 5.4: only the inviter (or a platform admin) may revoke. An invitation
   * the caller does not own is reported as not-found - the identical response to
   * an unknown id - so this endpoint cannot be used to probe whether another
   * user's invitation exists. The ownership test runs before the status check so
   * a foreign non-pending invitation is not distinguishable either.
   */
  static async revokeInvitation(invitationId, actorId, actor = null) {
    const invite = await prisma.teamInvitation.findUnique({
      where: { id: invitationId },
    });

    if (!invite || !canManageInvitation(actor ?? actorId, invite)) {
      throw new AppError('Invitation not found.', 404);
    }

    if (invite.status !== 'PENDING') {
      throw new AppError(
        `Cannot revoke an invitation with status '${invite.status}'.`,
        400,
      );
    }

    const revoked = await prisma.teamInvitation.update({
      where: { id: invitationId },
      data: { status: 'REVOKED' },
    });

    await AuditService.log({
      userId: actorId,
      action: AuditAction.INVITE_REVOKED,
      details: { invitedEmail: invite.email, invitationId },
    });

    return revoked;
  }

  /**
   * Accepts an invitation. Assigns the role to the authenticated user.
   * The logged-in user's email must match the invitation's target email.
   *
   * AA-3: the presented token is hashed before the lookup, because only the
   * digest is stored. The contract is otherwise unchanged - the caller still
   * passes the raw token it was given.
   */
  static async acceptInvitation(token, userId) {
    if (!token || typeof token !== 'string') {
      throw new BadRequestError('Invitation is invalid or has expired.');
    }

    const invitationRow = await prisma.teamInvitation.findUnique({
      where: { tokenHash: hashToken(token) },
    });

    if (
      invitationRow?.status !== 'PENDING' ||
      invitationRow.expiresAt < new Date()
    ) {
      throw new AppError('Invitation is invalid or has expired.', 400);
    }

    // Only `role.name` is read (the audit detail and the return value); the
    // full role row is kept on `invite`, exactly as the nested `role`
    // relation did.
    const inviteRole = await prisma.userRole.findUnique({
      where: { id: invitationRow.roleId },
    });
    const invite = { ...invitationRow, role: inviteRole };

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new AppError('User not found.', 404);

    if (user.email.toLowerCase() !== invite.email.toLowerCase()) {
      throw new AppError(
        'This invitation was sent to a different email address.',
        403,
      );
    }

    // A-1-g: accepting an invitation ADDS the role; it never strips roles the
    // account already holds (unique (userId, roleId) keeps this idempotent).
    //
    // The role grant is written first and the invitation is only marked
    // ACCEPTED after it succeeds; a failure on the second statement rolls the
    // grant back. Every statement uses `tx`, never the outer client.
    await prisma.$transaction(async (tx) => {
      // `userId_roleId` is the default name of the schema's unnamed
      // `@@unique([userId, roleId])` on UserRoleAssignment.
      await tx.userRoleAssignment.upsert({
        where: { userId_roleId: { userId, roleId: invite.roleId } },
        create: {
          userId,
          roleId: invite.roleId,
          assignedById: invite.invitedById,
        },
        // Deliberately empty: re-accepting an invitation must not rewrite the
        // original assigner.
        update: {},
      });

      await tx.teamInvitation.update({
        where: { id: invite.id },
        data: { status: 'ACCEPTED' },
      });
    });

    await AuditService.log({
      userId,
      action: AuditAction.INVITE_ACCEPTED,
      details: { role: invite.role.name, invitationId: invite.id },
    });

    return { roleName: invite.role.name };
  }

  /**
   * Reports what an invitee's link currently means. Read-only: it never
   * consumes, mutates or expires anything.
   *
   * The raw token is hashed before the lookup, so a caller can learn nothing
   * about a digest it does not already hold. The answer is deliberately
   * minimal - a state, plus the role label only while the invitation is still
   * actionable. The target address, the invitation id, the role id and the
   * digest itself are never returned.
   *
   * `account_exists` is reachable only with a valid, unexpired, PENDING token,
   * so this cannot be used to test whether an arbitrary address has an account:
   * obtaining the token already requires control of that mailbox.
   *
   * @param {string} token raw invitation token from the acceptance URL
   * @returns {Promise<{ state: string, roleName?: string }>}
   */
  static async getInvitationStatus(token) {
    if (!token || typeof token !== 'string') return { state: 'invalid' };

    const invitation = await prisma.teamInvitation.findUnique({
      where: { tokenHash: hashToken(token) },
      select: {
        email: true,
        status: true,
        expiresAt: true,
        roleId: true,
      },
    });

    if (!invitation) return { state: 'invalid' };
    if (invitation.status === 'ACCEPTED') return { state: 'accepted' };
    if (invitation.status === 'REVOKED') return { state: 'revoked' };
    if (invitation.status === 'EXPIRED') return { state: 'expired' };
    if (invitation.status !== 'PENDING') return { state: 'invalid' };

    // A PENDING row past its deadline is expired even before the sweep job has
    // relabelled it - the completion endpoint applies the same rule.
    if (invitation.expiresAt <= new Date()) return { state: 'expired' };

    const existing = await prisma.user.findFirst({
      where: { email: { equals: invitation.email, mode: 'insensitive' } },
      select: { id: true },
    });

    // The role is loaded by id rather than through a nested include, so the
    // invitee's identity and the granted role stay two explicit reads.
    const role = await prisma.userRole.findUnique({
      where: { id: invitation.roleId },
      select: { name: true },
    });

    return {
      state: existing ? 'account_exists' : 'pending',
      roleName: role?.name ?? null,
    };
  }

  /**
   * Completes an invitation for a first-time invitee: creates the account,
   * grants the invitation's role and consumes the invitation in one
   * transaction.
   *
   * Public by design - the invitee has no session, which is precisely the gap
   * the authenticated `acceptInvitation` above cannot close. Identity therefore
   * comes from the invitation row alone: the address and the role are read from
   * it and never from the request. No session is issued here either, so the
   * invitee signs in normally afterwards and MFA and session policy are
   * untouched.
   *
   * An address that already has an account is a conflict, never a takeover: the
   * existing password is not read, rewritten or reset. Those invitees use the
   * authenticated endpoint, where the email-match check applies.
   *
   * @param {object} params
   * @param {string} params.token raw invitation token
   * @param {string} params.password the password the invitee chose
   * @param {{ ipAddress?: string, userAgent?: string }} [params.actor]
   * @returns {Promise<{ roleName: string }>}
   */
  static async completeInvitation({ token, password, actor } = {}) {
    if (!token || typeof token !== 'string') {
      throw new BadRequestError('Invitation is invalid or has expired.');
    }

    const now = new Date();
    const invitationRow = await prisma.teamInvitation.findUnique({
      where: { tokenHash: hashToken(token) },
    });

    // Two different reasons share one message on purpose: telling a caller
    // which one applies would confirm that a token exists.
    if (!invitationRow) {
      throw new BadRequestError('Invitation is invalid or has expired.');
    }

    if (invitationRow.status !== 'PENDING' || invitationRow.expiresAt <= now) {
      throw new BadRequestError('Invitation is invalid or has expired.');
    }

    // Everything that defines the new account comes from the row.
    const { email, roleId, invitedById, id: invitationId } = invitationRow;

    const inviteRole = await prisma.userRole.findUnique({
      where: { id: roleId },
    });
    if (!inviteRole)
      throw new BadRequestError('Invitation is invalid or has expired.');

    // Case-insensitive: an account stored as `A@example.com` must block
    // `a@example.com` rather than let a second row through on a case difference.
    const existing = await prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictError(
        'An account already exists for this email address. Sign in to accept the invitation.',
        'INVITATION_ACCOUNT_EXISTS',
      );
    }

    // Before any write, and before the single-use token is consumed, so a
    // refused password leaves the invitation intact and the invitee can retry
    // immediately - the same ordering `resetPassword` uses.
    await assertPasswordNotBreached(password);

    // Argon2 is CPU-bound and must not hold the transaction open.
    const passwordHash = await hashPassword(password);

    let created;

    try {
      created = await prisma.$transaction(async (tx) => {
        // The conditional update IS the consumption point: two concurrent
        // completions cannot both match a PENDING row, and a lost race aborts
        // before any account is written.
        const consumed = await tx.teamInvitation.updateMany({
          where: {
            id: invitationId,
            status: 'PENDING',
            expiresAt: { gt: now },
          },
          data: { status: 'ACCEPTED' },
        });

        if (consumed.count !== 1) {
          throw new BadRequestError('Invitation is invalid or has expired.');
        }

        // The account, its profile and its role grant come from the one primitive
        // every creation path uses (`core/identity/create-account.js`). Holding
        // the token proves control of the mailbox, so the address counts as
        // verified and the account as active — the primitive's defaults, which
        // this path would otherwise have to keep in sync by hand.
        const user = await createAccount({
          tx,
          email,
          passwordHash,
          roleId,
          assignedById: invitedById,
        });

        return user;
      });
    } catch (error) {
      // The pre-check cannot be atomic with the insert. The only unique column
      // this statement can violate is `email`, so a unique-constraint failure
      // here *is* the existing-account case.
      if (error?.code === 'P2002') {
        throw new ConflictError(
          'An account already exists for this email address. Sign in to accept the invitation.',
          'INVITATION_ACCOUNT_EXISTS',
        );
      }

      throw error;
    }

    await AuditService.log({
      userId: created.id,
      action: AuditAction.INVITE_ACCEPTED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      // The role and the invitation id only - never the token, never the digest.
      details: { role: inviteRole.name, invitationId },
    });

    return { roleName: inviteRole.name };
  }

  /**
   * Marks expired invitations as EXPIRED. Can be run as a scheduled job.
   */
  static async expireStaleInvitations() {
    const result = await prisma.teamInvitation.updateMany({
      where: { status: 'PENDING', expiresAt: { lt: new Date() } },
      data: { status: 'EXPIRED' },
    });

    return result.count;
  }
}
