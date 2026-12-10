import { Router } from 'express';

import {
  authenticate,
  authorize,
  requirePermission,
} from '../../../core/middlewares/auth.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { PacketTracerController } from '../controllers/packet-tracer.controller.js';
import {
  packetTracerVersionParamsSchema,
  updatePacketTracerSettingSchema,
} from '../schemas/packet-tracer.schemas.js';

/**
 * The practical part of one version — mounted by `assessment.routes.js` at
 * `/:assessmentId/versions/:versionId/packet-tracer`.
 *
 * `mergeParams` carries both ids down from the parent router, the same way the
 * questions sub-router carries `:assessmentId`.
 *
 * ## Why these live under the version
 *
 * A test validates a *definition*, and a definition belongs to a version. There
 * is no meaningful "test this assessment" — the published version must not be
 * tested at all (it is immutable) and the draft is the only thing that can be.
 * Addressing the version explicitly makes that structural rather than a rule the
 * service has to remember.
 *
 * ## What is not offered here
 *
 * No `Delete`, no `Retry` endpoint and no way to set a verdict. Retrying is
 * pressing Test again, which supersedes the previous run; setting a verdict is the
 * adapter's job through a different chain entirely.
 */

const router = Router({ mergeParams: true });

const readChain = [
  authenticate,
  authorize('TEACHER'),
  requirePermission('assessments:read'),
];
const writeChain = [
  authenticate,
  authorize('TEACHER'),
  requirePermission('assessments:write'),
];

router.get(
  '/',
  readChain,
  validate(packetTracerVersionParamsSchema),
  PacketTracerController.getState,
);

/**
 * Writes the practical definition. `assessments:write` because it edits the
 * version, and it is refused outright once the version is published.
 */
router.patch(
  '/',
  writeChain,
  validate(updatePacketTracerSettingSchema),
  PacketTracerController.updateSetting,
);

router.get(
  '/definition',
  readChain,
  validate(packetTracerVersionParamsSchema),
  PacketTracerController.getDefinition,
);

/**
 * Queues a validation run. `assessments:write`, not `read`: it consumes a shared
 * desktop session on the adapter machine, so it is an action rather than a view.
 */
router.post(
  '/test',
  writeChain,
  validate(packetTracerVersionParamsSchema),
  PacketTracerController.startTest,
);

export default router;
