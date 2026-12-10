import express, { Router } from 'express';

import { authenticateAdapter } from '../../../core/middlewares/adapter-auth.middleware.js';
import {
  authenticate,
  authorize,
  requirePermission,
} from '../../../core/middlewares/auth.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { PacketTracerController } from '../controllers/packet-tracer.controller.js';
import { REPORT_JSON_LIMIT_BYTES } from '../domain/artifact-limits.js';
import { reportTestResultSchema } from '../schemas/packet-tracer.schemas.js';

/**
 * `/api/packet-tracer` — the template catalogue and the adapter's callback.
 *
 * ## Two audiences, two chains
 *
 * A **teacher** reads the catalogue. The **adapter** reports a result. They are
 * not the same principal and must never share a chain: the adapter holds no
 * session, and a teacher must never be able to post a verdict about their own
 * exam.
 *
 * ## Why the callback is not under `/assessments`
 *
 * A run id is globally unique and already carries its version, so nesting the
 * callback under an assessment would invite a caller to supply an assessment that
 * disagrees with the run. The service resolves everything from the run id and
 * ignores any such parameter — but not offering one is better than ignoring one.
 */

const router = Router();

/**
 * The parser for the report body, mounted **after** `authenticateAdapter`.
 *
 * The report carries the whole `.pka` Base64-encoded, so it needs a limit derived
 * from `MAX_ARTIFACT_BYTES` rather than the global 1 MB — but a limit that large
 * must not be reachable by an unauthenticated caller, or anyone could make the
 * process buffer ~12 MB per request. `index.js` therefore skips this exact path in
 * its global parser and this route parses it, once, here.
 */
const reportBodyParser = express.json({ limit: REPORT_JSON_LIMIT_BYTES });

/** Teacher read chain — same grants the assessments module uses. */
const readChain = [
  authenticate,
  authorize('TEACHER'),
  requirePermission('assessments:read'),
];

router.get('/templates', readChain, PacketTracerController.listTemplates);

/**
 * Adapter read/write surface.
 *
 * Mounted on this router rather than the assessment one because it is addressed
 * by run id. `authenticateAdapter` is a shared-secret check, not a session: see
 * `adapter-auth.middleware.js` for why, and for what it deliberately does not do.
 */
router.get(
  '/runs/:runId/payload',
  authenticateAdapter,
  PacketTracerController.getRunPayload,
);

/**
 * Claim the next queued run. The pull half of `PACKET_TRACER_DISPATCH_MODE=watch`.
 *
 * Adapter-authenticated and deliberately returning nothing but a run id: the
 * adapter then fetches the payload through the endpoint above, so the claim
 * response can never disagree with the payload about what is to be built.
 */
router.post(
  '/runs/claim',
  authenticateAdapter,
  PacketTracerController.claimRun,
);

router.get(
  '/templates/:templateId/file',
  authenticateAdapter,
  PacketTracerController.getTemplateFile,
);

router.post(
  '/runs/:runId/report',
  authenticateAdapter,
  reportBodyParser,
  validate(reportTestResultSchema),
  PacketTracerController.reportResult,
);

export default router;
