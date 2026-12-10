import { UnauthorizedError } from '../../../core/errors/errors.js';
import {
  currentDefinitionHash,
  PacketTracerService,
} from '../services/packet-tracer.service.js';

/**
 * Packet Tracer endpoints.
 *
 * Thin on purpose, like every other controller here: identity comes from the
 * verified session, the service owns every rule, and nothing reads an owner from
 * the request.
 *
 * ## What a teacher can and cannot see
 *
 * The responses carry measurements — item counts, percentages, per-check
 * verdicts — because those are what let a teacher fix a topology. They carry no
 * filesystem path, no adapter log line and no stack trace: an artifact's location
 * is not a teacher's business, and a path in an error message is a path in a
 * screenshot.
 */
export class PacketTracerController {
  /**
   * `GET /api/packet-tracer/templates` — the templates a teacher may choose.
   */
  static async listTemplates(_req, res, next) {
    try {
      const templates = await PacketTracerService.listTemplates();
      return res.json({ status: 'success', data: { templates } });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `GET /api/assessments/:assessmentId/versions/:versionId/packet-tracer`
   * — the current state of the practical part.
   */
  static async getState(req, res, next) {
    try {
      const teacherId = PacketTracerController.requireTeacherId(req);
      const { assessmentId, versionId } = req.params;

      const state = await PacketTracerService.getTestState({
        teacherId,
        assessmentId,
        versionId,
      });

      return res.json({ status: 'success', data: state });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `POST /api/assessments/:assessmentId/versions/:versionId/packet-tracer/test`
   * — queue one validation run.
   *
   * Answers `202` because the work has been accepted, not completed: the teacher
   * polls the state endpoint for the verdict. Answering `200` would imply a
   * result exists.
   */
  static async startTest(req, res, next) {
    try {
      const teacherId = PacketTracerController.requireTeacherId(req);
      const { assessmentId, versionId } = req.params;

      const run = await PacketTracerService.startTest({
        teacherId,
        assessmentId,
        versionId,
      });

      return res.status(202).json({ status: 'success', data: { run } });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `PATCH /api/assessments/:assessmentId/versions/:versionId/packet-tracer`
   * — set or clear the template and the specification.
   *
   * Changing either invalidates any earlier passing test, by construction: the
   * publication gate recomputes the definition hash and compares it against the
   * one the latest run recorded.
   */
  static async updateSetting(req, res, next) {
    try {
      const teacherId = PacketTracerController.requireTeacherId(req);
      const { assessmentId, versionId } = req.params;
      const { templateId, spec } = req.body;

      const state = await PacketTracerService.updateSetting({
        teacherId,
        assessmentId,
        versionId,
        templateId,
        spec,
      });

      return res.json({ status: 'success', data: state });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `GET /api/packet-tracer/runs/:runId/payload` — what the adapter must build.
   *
   * Adapter-authenticated. Returns the resolved specification and the template's
   * identity so the adapter can verify the bytes it downloads.
   */
  static async getRunPayload(req, res, next) {
    try {
      const payload = await PacketTracerService.getRunPayload(req.params.runId);
      return res.json({ status: 'success', data: payload });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `GET /api/packet-tracer/templates/:templateId/file` — the template bytes.
   *
   * Binary on purpose: base64 inside JSON inflates an 800 KB activity to over a
   * megabyte. The digest travels in a header so the adapter can verify the
   * transfer without a second round-trip.
   */
  static async getTemplateFile(req, res, next) {
    try {
      const { bytes, sha256, filename } =
        await PacketTracerService.readTemplateFile(req.params.templateId);

      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(bytes.length));
      res.setHeader('X-Content-Sha256', sha256);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${filename}"`,
      );
      // Not cacheable: the digest, not the URL, is the identity, and a stale copy
      // under the same URL would defeat that.
      res.setHeader('Cache-Control', 'no-store');
      return res.send(bytes);
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `POST /api/packet-tracer/runs/claim` — the next run for a polling adapter.
   *
   * Answers `204` when there is nothing to build. That is not an error and not an
   * empty success: the watcher loops on this endpoint and a `204` is what tells it
   * to wait. `200` with a null body would force every client to invent its own
   * "nothing here" convention.
   */
  static async claimRun(_req, res, next) {
    try {
      const run = await PacketTracerService.claimNextRun();
      if (!run) return res.status(204).end();
      // The fence travels with the claim: the watcher runs the adapter on another
      // machine, so this response is the only channel that can give it the token.
      return res.json({
        status: 'success',
        data: { runId: run.id, adapterId: run.adapterId },
      });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `POST /api/packet-tracer/runs/:runId/report` — the adapter's result callback.
   *
   * Authenticated as a service, not as a teacher: this route is mounted behind a
   * separate chain in `packet-tracer.routes.js`. It is the only writer of
   * `PASSED`, and it decides from the bytes it stores rather than from what the
   * adapter claims.
   */
  static async reportResult(req, res, next) {
    try {
      const { runId } = req.params;
      const {
        report,
        artifactBase64 = null,
        generatorVersion,
        adapterId = null,
      } = req.body;

      const result = await PacketTracerService.recordTestResult({
        runId,
        report,
        artifactBase64,
        generatorVersion,
        adapterId,
      });

      return res.json({
        status: 'success',
        data: { verdict: result.verdict, run: result.run },
      });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * The definition hash for a version, exposed so a client can show "your test is
   * out of date" without recomputing it. Returns `null` when there is no
   * practical part — which is different from "no test yet".
   */
  static async getDefinition(req, res, next) {
    try {
      const teacherId = PacketTracerController.requireTeacherId(req);
      const { assessmentId, versionId } = req.params;
      const state = await PacketTracerService.getTestState({
        teacherId,
        assessmentId,
        versionId,
      });

      return res.json({
        status: 'success',
        data: {
          definitionHash: state.definitionHash,
          definitionIssue: state.definitionIssue,
          publishable: state.publishable,
          blockedReason: state.blockedReason,
        },
      });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * Reads the acting teacher from the verified session.
   *
   * @param {object} req
   * @returns {string}
   * @throws {UnauthorizedError}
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

export { currentDefinitionHash };
