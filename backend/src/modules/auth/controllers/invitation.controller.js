import { InvitationService } from '../services/invitation.service.js';

export class InvitationController {
  /**
   * POST /api/admin/invites
   * Create and send a team invitation.
   */
  static async createInvitation(req, res, next) {
    try {
      const { email, roleId } = req.body;
      const inviterId = req.user.userId;

      const invitation = await InvitationService.createInvitation(
        inviterId,
        email,
        roleId,
        req.user,
      );

      res.status(201).json({
        status: 'success',
        data: invitation,
        message: 'Invitation sent successfully.',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/admin/invites
   * List invitations. Supports ?status= and ?email= filters.
   * Phase 5.4: a TEACHER sees only the invitations it created; ADMIN/SUPERADMIN
   * see all.
   */
  static async listInvitations(req, res, next) {
    try {
      const { status, email } = req.query;
      const invitations = await InvitationService.listInvitations(
        { status, email },
        req.user,
      );

      res.json({ status: 'success', data: invitations });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/admin/invites/:id
   * Revoke a pending invitation.
   * Phase 5.4: a TEACHER may revoke only the invitations it created; a foreign
   * invitation answers 404, identical to an unknown id.
   */
  static async revokeInvitation(req, res, next) {
    try {
      const { id } = req.params;
      const actorId = req.user.userId;
      await InvitationService.revokeInvitation(id, actorId, req.user);

      res.json({
        status: 'success',
        message: 'Invitation revoked successfully.',
      });
    } catch (error) {
      next(error);
    }
  }
}
