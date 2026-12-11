import prisma from '../config/prisma.js';
import { logger } from './logger.js';

/**
 * Canonical set of audit actions for this platform.
 * Add new actions here as the application grows.
 */
export const AuditAction = {
  // Authentication
  LOGIN_SUCCESS: 'LOGIN_SUCCESS',
  LOGIN_FAILURE: 'LOGIN_FAILURE',
  LOGOUT: 'LOGOUT',
  REGISTER_SUCCESS: 'REGISTER_SUCCESS',
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',

  // Token Management
  REFRESH_SUCCESS: 'REFRESH_SUCCESS',
  REFRESH_REUSE_DETECTION: 'REFRESH_REUSE_DETECTION',
  SESSION_REVOKED: 'SESSION_REVOKED',

  // Account & Profile
  UPDATE_PROFILE: 'UPDATE_PROFILE',
  UPDATE_PASSWORD: 'UPDATE_PASSWORD',
  PASSWORD_CHANGE: 'PASSWORD_CHANGE',
  DELETE_ACCOUNT: 'DELETE_ACCOUNT',
  DATA_EXPORTED: 'DATA_EXPORTED',

  // MFA & Passkeys
  MFA_ENABLED: 'MFA_ENABLED',
  MFA_DISABLED: 'MFA_DISABLED',
  MFA_RECOVERY_REQUESTED: 'MFA_RECOVERY_REQUESTED',
  MFA_RECOVERY_COMPLETED: 'MFA_RECOVERY_COMPLETED',
  MANAGE_PASSKEY: 'MANAGE_PASSKEY',

  // Security Events
  SUSPICIOUS_ACTIVITY: 'SUSPICIOUS_ACTIVITY',
  UNAUTHORIZED_ACCESS: 'UNAUTHORIZED_ACCESS',
  NEW_DEVICE_DETECTED: 'NEW_DEVICE_DETECTED',

  // RBAC & User Management (Admin)
  UPDATE_ROLE: 'UPDATE_ROLE',
  PERMISSION_GRANTED: 'PERMISSION_GRANTED',
  PERMISSION_REVOKED: 'PERMISSION_REVOKED',
  REMOVE_MEMBER: 'REMOVE_MEMBER',
  UPDATE_MEMBER: 'UPDATE_MEMBER',
  USER_DEACTIVATED: 'USER_DEACTIVATED',
  USER_ACTIVATED: 'USER_ACTIVATED',

  // Team Invitations
  USER_INVITED: 'USER_INVITED',
  INVITE_ACCEPTED: 'INVITE_ACCEPTED',
  INVITE_REVOKED: 'INVITE_REVOKED',

  // Administrative reminders. Named for the operation, never for its outcome:
  // `details.outcome` carries `queued`, `unavailable` or `enqueue_failed`, so a
  // single action covers both a reminder that was accepted by the queue and one
  // that was refused. Naming these `..._SENT` would assert a delivery this
  // platform cannot observe - the worker performs the send.
  MFA_REMINDER_REQUESTED: 'MFA_REMINDER_REQUESTED',
  VERIFICATION_RESEND_REQUESTED: 'VERIFICATION_RESEND_REQUESTED',

  // Academic — assessment lifecycle. `details` carries the identifier and the
  // fields that changed, never a question body or a student's answer.
  ASSESSMENT_CREATED: 'ASSESSMENT_CREATED',
  ASSESSMENT_UPDATED: 'ASSESSMENT_UPDATED',
  ASSESSMENT_PUBLISHED: 'ASSESSMENT_PUBLISHED',
  ASSESSMENT_CLOSED: 'ASSESSMENT_CLOSED',
  ASSESSMENT_ARCHIVED: 'ASSESSMENT_ARCHIVED',
  ASSESSMENT_RESTORED: 'ASSESSMENT_RESTORED',
  /// The row is gone after this, so the audit entry is the only remaining record
  /// that the assessment existed. `details` therefore carries its identifier and
  /// its title, which no foreign key can supply afterwards.
  ASSESSMENT_DELETED: 'ASSESSMENT_DELETED',

  // Academic — draft questions. `details` carries the identifier and the type,
  // never a prompt body or an accepted answer.
  QUESTION_CREATED: 'QUESTION_CREATED',
  QUESTION_UPDATED: 'QUESTION_UPDATED',
  QUESTION_DELETED: 'QUESTION_DELETED',

  // Academic — class lifecycle (BR-1.4 / BR-1.5 / BR-1.7 / BR-1.9)
  CLASS_CREATED: 'CLASS_CREATED',
  CLASS_UPDATED: 'CLASS_UPDATED',
  CLASS_ARCHIVED: 'CLASS_ARCHIVED',
  CLASS_RESTORED: 'CLASS_RESTORED',

  // Academic — student provisioning, profile correction and first-login setup
  // (BR-2.14 / BR-3.22 / `api_contracts.md` § 3). No action's `details` may carry
  // a credential, a hash or a plaintext password: the audit trail records that
  // something happened, not secrets.
  STUDENT_CREATED: 'STUDENT_CREATED',
  STUDENT_UPDATED: 'STUDENT_UPDATED',
  STUDENT_SETUP_COMPLETED: 'STUDENT_SETUP_COMPLETED',

  // Academic — enrollment lifecycle (BR-2.2 / BR-2.9 / BR-2.14). `details` may
  // carry the identifiers the enrollment connects; it must never carry a
  // credential, a hash or a plaintext password.
  ENROLLMENT_CREATED: 'ENROLLMENT_CREATED',

  // Academic — enrollment lifecycle transitions (BR-2.3). One action per
  // operation, mirroring `CLASS_ARCHIVED`/`CLASS_RESTORED`. A request that
  // changes nothing writes no row of any of these.
  ENROLLMENT_WITHDRAWN: 'ENROLLMENT_WITHDRAWN',
  ENROLLMENT_COMPLETED: 'ENROLLMENT_COMPLETED',
  ENROLLMENT_REACTIVATED: 'ENROLLMENT_REACTIVATED',

  // Academic — attempt lifecycle (BR-5.1 / BR-5.2). `details` carries the
  // identifiers the attempt connects and its ordinal; it must never carry an
  // answer, a score, a breakdown or any submission content.
  ATTEMPT_STARTED: 'ATTEMPT_STARTED',
  /**
   * Submission produced a score. `details` carries the attempt id, the score and
   * the engine version only; the per-answer breakdown lives on `AnswerGrade`,
   * where appeals and teacher review read it.
   */
  ATTEMPT_GRADED: 'ATTEMPT_GRADED',
  // Publishing a version's results changes what students may see, not a score
  // (BR-7.2). Written only when the transaction actually published something:
  // a repeat call that publishes nothing is not an event.
  RESULT_PUBLISHED: 'RESULT_PUBLISHED',
  // Appeals. `APPEAL_SUBMITTED` is the student's act; `APPEAL_DECIDED` covers
  // both terminal outcomes, with `details.status` naming which one (BR-8.9).
  // Written after the commit, never on a rollback.
  APPEAL_SUBMITTED: 'APPEAL_SUBMITTED',
  APPEAL_DECIDED: 'APPEAL_DECIDED',
  // The student took the appeal back while it was still `SUBMITTED`. Its own
  // action: withdrawing changes no grade and is not a decision (BR-8.6).
  APPEAL_WITHDRAWN: 'APPEAL_WITHDRAWN',
};

/**
 * The actions an administrator performs on identities and access.
 *
 * Used by the SUPERADMIN console's "Recent administrative operations" panel -
 * `GET /api/admin/audit-logs?scope=administrative` - so that panel shows
 * administration rather than the sign-in stream. The Audit Logs page reads the
 * same table with no scope and still shows every event.
 *
 * Deliberately excluded, with the reason each one is not an administration:
 * - Authentication and sessions (`LOGIN_SUCCESS`, `LOGIN_FAILURE`, `LOGOUT`,
 *   `REGISTER_SUCCESS`, `REFRESH_*`, `ACCOUNT_LOCKED`, `NEW_DEVICE_DETECTED`,
 *   `SESSION_REVOKED`): who signed in is not an operation performed on the
 *   platform, and these dominate the table.
 * - Self-service account maintenance (`UPDATE_PROFILE`, `UPDATE_PASSWORD`,
 *   `PASSWORD_CHANGE`, `MFA_*`, `MANAGE_PASSKEY`, `DATA_EXPORTED`): the account
 *   holder acting on their own account, not an administrator.
 * - Academic operations (`CLASS_*`, `STUDENT_*`, `ENROLLMENT_*`): teacher-owned
 *   work, reported by the academic surfaces; this console reports none of it.
 * - `SUSPICIOUS_ACTIVITY` and `UNAUTHORIZED_ACCESS`: detections rather than
 *   operations. The console's Security panel reports failed logins and blocked
 *   identities, and Audit Logs carries the detail.
 *
 * Adding an action to `AuditAction` does not add it here: membership is a
 * decision about what the panel means, not a side effect of the taxonomy.
 */
export const ADMINISTRATIVE_AUDIT_ACTIONS = Object.freeze([
  AuditAction.UPDATE_ROLE,
  AuditAction.PERMISSION_GRANTED,
  AuditAction.PERMISSION_REVOKED,
  AuditAction.REMOVE_MEMBER,
  AuditAction.UPDATE_MEMBER,
  AuditAction.USER_DEACTIVATED,
  AuditAction.USER_ACTIVATED,
  AuditAction.USER_INVITED,
  AuditAction.INVITE_ACCEPTED,
  AuditAction.INVITE_REVOKED,
  AuditAction.DELETE_ACCOUNT,
  // A reminder is an administrator acting on someone else's identity: it writes
  // mail on the platform's behalf, which is exactly what this panel reports.
  AuditAction.MFA_REMINDER_REQUESTED,
  AuditAction.VERIFICATION_RESEND_REQUESTED,
]);

export class AuditService {
  /**
   * Writes one audit row.
   *
   * By default an insert failure is logged and swallowed. Auditing is a
   * side-effect, so a login or a profile update must not fail because the audit
   * table is unavailable; every existing caller relies on that.
   *
   * `options.strict` opts a single call out of it, per call and never per
   * module: the failure is still logged with its action so the diagnostic is not
   * lost, and the original error is then rethrown, so a caller's transaction
   * aborts instead of committing a change that left no audit trail. Three
   * callers opt in today, each one a path whose row must not exist without its
   * ledger entry: enrollment lifecycle transitions (`enrollment.service.js`),
   * attempt creation (`attempt.service.js`) and assessment closure
   * (`assessment.service.js`).
   *
   * @param {object} data audit row fields (`userId`, `action`, `details`, ...)
   * @param {object} [tx] transaction client; the global client is used otherwise
   * @param {{ strict?: boolean }} [options] `strict` rethrows instead of swallowing
   * @returns {Promise<void>}
   * @throws the original insertion error when `options.strict` is set
   */
  static async log(data, tx, options = {}) {
    const { strict = false } = options;
    // The v7 client exposes camelCase model delegates on BOTH the root client
    // and a transaction context, so one expression serves both call shapes.
    // `create()` takes its row under the `data:` wrapper.
    const client = tx || prisma;
    try {
      await client.auditLog.create({
        data: {
          userId: data.userId,
          action: data.action,
          ipAddress: data.ipAddress,
          userAgent: data.userAgent,
          details: data.details || {},
        },
      });
      logger.info(
        `[Audit] ${data.action} - User: ${data.userId || 'Anonymous'}`,
      );
    } catch (error) {
      logger.error('[Audit] Failed to create audit log entry', error);

      if (strict) throw error;
    }
  }
}
