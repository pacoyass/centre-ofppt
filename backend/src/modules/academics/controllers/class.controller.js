import { UnauthorizedError } from '../../../core/errors/errors.js';
import { parseListQuery } from '../schemas/class.schemas.js';
import {
  toClassDetailDTO,
  toClassListDTO,
  toClassSummaryDTO,
} from '../serializers/class.serializer.js';
import { ClassService } from '../services/class.service.js';

/**
 * Class HTTP layer — `api_contracts.md` § 2.
 *
 * Responsibilities stop at: read the acting teacher from `req.user`, hand the
 * validated input to `ClassService`, serialize the result, respond. No business
 * rule and no query lives here.
 *
 * Identity always comes from `req.user.userId` (populated by `authenticate`),
 * never from a body field or a path segment, so a caller cannot act on behalf of
 * another teacher. Ownership for the `:classId` routes was already proven by the
 * mounted `loadOwnedClass` guard, which is why the service receives
 * `req.domain.classGroup` instead of re-deriving it from the URL.
 */
export class ClassController {
  /**
   * `GET /api/classes`
   *
   * The query was already validated by the route's `validate()` middleware, but
   * Express 5 query values are getter-based and cannot be written back, so the
   * typed options are re-derived from the same schema. `parseListQuery` raises
   * the identical `400` shape, so this is not a second, divergent validation
   * path.
   */
  static async listClasses(req, res, next) {
    try {
      const teacherId = ClassController.requireTeacherId(req);
      const options = parseListQuery(req.query);

      const page = await ClassService.listClasses({ teacherId, ...options });

      return res.json({ status: 'success', data: toClassListDTO(page) });
    } catch (error) {
      return next(error);
    }
  }

  /** `GET /api/classes/:classId` — owned class plus counters and roster. */
  static async getClass(req, res, next) {
    try {
      const teacherId = ClassController.requireTeacherId(req);

      // `req.params.classId` has been ownership-proven by `loadOwnedClass`;
      // reading the id off the loaded row keeps that proof attached to the value.
      const classId = req.domain?.classGroup?.id ?? req.params.classId;
      const classGroup = await ClassService.getClassDetail({
        teacherId,
        classId,
      });

      return res.json({
        status: 'success',
        data: { class: toClassDetailDTO(classGroup) },
      });
    } catch (error) {
      return next(error);
    }
  }

  /** `POST /api/classes` — 201 with the created class. */
  static async createClass(req, res, next) {
    try {
      const teacherId = ClassController.requireTeacherId(req);

      const created = await ClassService.createClass({
        teacherId,
        data: req.body,
        actor: { ipAddress: req.ip, userAgent: req.get('user-agent') },
      });

      return res.status(201).json({
        status: 'success',
        data: { class: toClassSummaryDTO(created) },
      });
    } catch (error) {
      return next(error);
    }
  }

  /** `PATCH /api/classes/:classId` — 200 with the updated class. */
  static async updateClass(req, res, next) {
    try {
      const teacherId = ClassController.requireTeacherId(req);

      const updated = await ClassService.updateClass({
        teacherId,
        classGroup: req.domain?.classGroup,
        data: req.body,
        actor: { ipAddress: req.ip, userAgent: req.get('user-agent') },
      });

      return res.json({
        status: 'success',
        data: { class: toClassSummaryDTO(updated) },
      });
    } catch (error) {
      return next(error);
    }
  }

  /** `POST /api/classes/:classId/archive` — idempotent, 200 with current state. */
  static async archiveClass(req, res, next) {
    try {
      const teacherId = ClassController.requireTeacherId(req);

      const archived = await ClassService.archiveClass({
        teacherId,
        classGroup: req.domain?.classGroup,
        actor: { ipAddress: req.ip, userAgent: req.get('user-agent') },
      });

      return res.json({
        status: 'success',
        data: { class: toClassSummaryDTO(archived) },
      });
    } catch (error) {
      return next(error);
    }
  }

  /** `POST /api/classes/:classId/restore` — 200, or `409 CLASS_NOT_ARCHIVED`. */
  static async restoreClass(req, res, next) {
    try {
      const teacherId = ClassController.requireTeacherId(req);

      const restored = await ClassService.restoreClass({
        teacherId,
        classGroup: req.domain?.classGroup,
        actor: { ipAddress: req.ip, userAgent: req.get('user-agent') },
      });

      return res.json({
        status: 'success',
        data: { class: toClassSummaryDTO(restored) },
      });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * Reads the acting teacher's id, refusing an anonymous request.
   *
   * `authenticate` always sets it; this guard exists so a handler can never fall
   * through to an unscoped query if that ever changed.
   *
   * @param {import('express').Request} req
   * @returns {string}
   */
  static requireTeacherId(req) {
    const teacherId = req.user?.userId;

    if (typeof teacherId !== 'string' || teacherId.length === 0) {
      throw new UnauthorizedError(
        'An authenticated teacher is required',
        'AUTH_MISSING',
      );
    }

    return teacherId;
  }
}
