import { UnauthorizedError } from '../../../core/errors/errors.js';
import {
  parseRosterQuery,
  parseStudentListQuery,
} from '../schemas/student.schemas.js';
import {
  toClassRosterDTO,
  toEnrollmentSummaryDTO,
  toStudentDetailDTO,
  toStudentListDTO,
  toStudentSummaryDTO,
} from '../serializers/student.serializer.js';
import { StudentService } from '../services/student.service.js';

/**
 * Student endpoints — `api_contracts.md` § 3.
 *
 * The controller stays thin on purpose: identity comes from the verified
 * session, the service owns every rule, and the response is shaped by the
 * serializer. In particular, this class is the only place a plaintext
 * temporary password is ever placed into a payload — once, on the `201`.
 */
export class StudentController {
  /**
   * `POST /api/students` — create one student account inside a class.
   */
  static async createStudent(req, res, next) {
    try {
      const teacherId = StudentController.requireTeacherId(req);

      const result = await StudentService.createStudent({
        teacherId,
        data: req.body,
        actor: {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      // BR-3.25a **[C]** — the one-time credential view "is not cacheable: the
      // same `Cache-Control: no-store` treatment the project already applies to
      // one-time secrets". This body carries `temporaryPassword` in plaintext,
      // so no cache — proxy, browser or disk — may retain it.
      //
      // Set before the response on every outcome, matching
      // `import.controller.js` L139-144: the credential is `null` when it was
      // emailed, and a header applied conditionally is a header that eventually
      // gets forgotten on one branch.
      res.set('Cache-Control', 'no-store');
      res.set('Pragma', 'no-cache');

      return res.status(201).json({
        status: 'success',
        data: {
          student: toStudentSummaryDTO(result.profile),
          enrollment: toEnrollmentSummaryDTO(result.enrollment),
          // The one-time credential. It is present only when the teacher has to
          // hand it over in person — no address on file, or the provider
          // refused the message — and `null` once it was emailed. It is never
          // readable again from any endpoint.
          temporaryPassword: result.temporaryPassword,
          credentials: {
            emailed: result.credentialsEmailed,
            emailOnFile: result.emailOnFile,
            requiresEmailAtSetup: result.requiresEmailAtSetup,
          },
        },
      });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `GET /api/classes/:classId/students` — one page of an owned class roster.
   *
   * The class arrives on `req.domain.classGroup`, already ownership-proven by
   * `loadOwnedClass`, so the handler never re-derives it from the URL. The
   * service re-checks it and scopes every query by it.
   */
  static async listOwnedStudents(req, res, next) {
    try {
      const teacherId = StudentController.requireTeacherId(req);
      // `validate()` cannot write `req.query` back, so the controller re-parses
      // through the same envelope and fails through the same factory.
      const options = parseStudentListQuery(req.query);

      const page = await StudentService.listOwnedStudents({
        teacherId,
        options,
      });

      return res.json({ status: 'success', data: toStudentListDTO(page) });
    } catch (error) {
      return next(error);
    }
  }

  static async listClassRoster(req, res, next) {
    try {
      const teacherId = StudentController.requireTeacherId(req);
      const options = parseRosterQuery(req.query);

      const page = await StudentService.listClassRoster({
        teacherId,
        classGroup: req.domain?.classGroup,
        options,
      });

      return res.json({ status: 'success', data: toClassRosterDTO(page) });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `GET /api/students/:studentProfileId` — one owned student in detail.
   *
   * The profile arrives on `req.domain.student`, already ownership-proven and
   * already narrowed to this teacher's classes by `loadOwnedStudent`, so the
   * handler never re-derives the boundary from the URL. The response is the
   * documented envelope: profile, enrollments and summary.
   */
  static async getStudent(req, res, next) {
    try {
      const teacherId = StudentController.requireTeacherId(req);

      const detail = await StudentService.getStudent({
        teacherId,
        student: req.domain?.student,
      });

      return res.json({ status: 'success', data: toStudentDetailDTO(detail) });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `PATCH /api/students/:studentProfileId` — correct name and/or notes.
   *
   * The same `req.domain.student` proof as the read, and the same `404` for a
   * foreign student: an update request cannot discover a profile the caller
   * could not read. The body is already validated and stripped by
   * `updateStudentSchema`, so `req.body` holds at most the three editable fields.
   */
  static async updateStudent(req, res, next) {
    try {
      const teacherId = StudentController.requireTeacherId(req);

      const updated = await StudentService.updateStudent({
        teacherId,
        student: req.domain?.student,
        data: req.body,
        actor: {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.json({
        status: 'success',
        data: { student: toStudentSummaryDTO(updated) },
      });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * Resolves the acting teacher from the verified session.
   *
   * Mirrors `ClassController.requireTeacherId` so a request that reached the
   * handler without `authenticate` fails the same way it does for classes.
   */
  static requireTeacherId(req) {
    if (!req.user?.userId) {
      throw new UnauthorizedError(
        'An authenticated teacher is required',
        'AUTH_MISSING',
      );
    }
    return req.user.userId;
  }
}
