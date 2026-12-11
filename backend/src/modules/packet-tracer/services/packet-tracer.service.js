import { randomUUID } from 'node:crypto';

import prisma from '../../../core/config/prisma.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
} from '../../../core/errors/errors.js';
import { logger } from '../../../core/utils/logger.js';
import {
  enqueueTestRun,
  isPacketTracerQueueReady,
} from '../../../queues/packet-tracer.queue.js';
import {
  BuildSpecError,
  buildSpecHash,
  composeBuildSpecification,
  normaliseSpec,
} from '../domain/build-spec.js';
import {
  authorisePublication,
  decideVerdict,
} from '../domain/validation-report.js';
import { describeDispatchReadiness } from './adapter-dispatch.js';
import {
  artifactExists,
  computeArtifactDigest,
  readArtifact,
  removeArtifact,
  resolveArtifactPath,
  writeArtifact,
} from './artifact-store.js';

/**
 * The report lost its run to another writer — a second report, or the orphan
 * sweep — between the active-state read and the terminal write.
 *
 * Internal and never returned to a client: it exists to unwind the transaction so
 * the artifact row is not created for a run someone else already finished.
 */
class ReportSupersededDuringWrite extends Error {
  constructor(runId) {
    super(`run ${runId} was no longer active when the report was recorded`);
    this.name = 'ReportSupersededDuringWrite';
  }
}

/**
 * Packet Tracer practical exams — test and publish orchestration.
 *
 * ## The shape of the feature
 *
 * Assessment items live inside an approved template `.pka`, authored once by the
 * project in the Activity Wizard. TOPOS never creates them: four independent
 * commit variants were discarded on save (architecture §24.32) and no
 * item-creation method exists in the script API (§24.34). What TOPOS *can* do is
 * verified — build and remove topology, set instructions and the timer, save, and
 * read the result back.
 *
 * So the flow is: teacher picks a template and describes the topology → Test →
 * the adapter produces an artifact → TOPOS validates it → Submit.
 *
 * ## Why the verdict is not a boolean
 *
 * Every failure mode found during the investigation was silent — a save that
 * returned `true` while the content had been discarded. The service therefore
 * never trusts the adapter's success flag: it writes the bytes itself, recomputes
 * the digest over what it stored, and decides the verdict from measurements
 * (`getPercentageComplete()` against the template baseline) rather than from a
 * claim.
 *
 * ## Why a pass is bound to a hash
 *
 * A teacher could otherwise test, edit the topology, and publish the edited exam
 * on the earlier result. Every run records the hash of the exact specification it
 * validated; publication requires the latest passing run's hash to still equal
 * the version's current one.
 */

/** Statuses that mean "a newer definition superseded this run". */
const ACTIVE_RUN_STATUSES = ['QUEUED', 'RUNNING'];

/**
 * The version fields the build specification depends on.
 *
 * Deliberately narrow: a change to `title` or `closeAt` must **not** invalidate a
 * passing test, because neither reaches the produced artifact. Only what the
 * adapter reads is selected.
 */
const VERSION_SELECT = {
  id: true,
  assessmentId: true,
  publishedAt: true,
  draftKey: true,
  durationMinutes: true,
  instructions: true,
  packetTracerTemplateId: true,
  packetTracerSpec: true,
  assessment: { select: { id: true, teacherId: true, type: true, kind: true } },
  packetTracerTemplate: {
    select: {
      id: true,
      key: true,
      name: true,
      sha256: true,
      sizeBytes: true,
      storageKey: true,
      packetTracerVersion: true,
      assessmentItemCount: true,
      baselinePercentage: true,
      baselineCountDownMs: true,
      active: true,
    },
  },
};

const RUN_SELECT = {
  id: true,
  versionId: true,
  templateId: true,
  definitionHash: true,
  status: true,
  jobId: true,
  attempts: true,
  queuedAt: true,
  startedAt: true,
  finishedAt: true,
  // The fence and its generation are readable by internal callers — the worker, the
  // harness, an operator reading a run — but they are NOT in the teacher-facing
  // allow-list, which is a separate, explicit set.
  adapterId: true,
  generation: true,
  report: true,
  checks: true,
  warnings: true,
  errorCode: true,
  errorMessage: true,
  artifact: {
    select: { id: true, sha256: true, sizeBytes: true, createdAt: true },
  },
};

/**
 * Removes artifact bytes that a failed report wrote and no row will ever reference.
 *
 * ## Why the reference check is not optional
 *
 * The store is content-addressed: the filename is the SHA-256 of the bytes. Two
 * runs that produce an identical `.pka` therefore share one path. Deleting on the
 * assumption "this write created it" would remove the file belonging to a verdict
 * that is already stored and publishable — turning a duplicate-report cleanup into
 * data loss.
 *
 * So the file is removed only when no artifact row mentions the key. In the failure
 * path the row for *this* run was rolled back, so a non-zero count means some other
 * run owns the bytes.
 *
 * Best effort by design: a cleanup that itself fails must not replace the original
 * error, which is the one that explains why the report was not recorded.
 *
 * @param {string} runId the run whose row was rolled back
 * @param {string} storageKey content-addressed key
 * @returns {Promise<void>}
 */
async function discardUnreferencedArtifact(runId, storageKey) {
  try {
    const references = await prisma.packetTracerArtifact.count({
      where: { storageKey },
    });

    if (references > 0) return;

    await removeArtifact(storageKey);
  } catch (error) {
    // Never a leak of the key or path: these fields are already internal-only, and
    // the message stays a classification rather than a filesystem location.
    logger.error(
      '[PacketTracer] Could not remove an artifact whose verdict was not stored',
      { runId, message: error.message },
    );
  }
}

/**
 * Computes the identity hash of a version's current Packet Tracer definition.
 *
 * Returns `null` when the version has no practical component or no template —
 * "no PT part" is a legitimate state, and callers must distinguish it from a
 * hash that simply has not been computed yet.
 *
 * @param {object} version a row shaped by {@link VERSION_SELECT}
 * @returns {{hash:string|null, spec:object|null, reason:string|null}}
 */
export function currentDefinitionHash(version) {
  if (!version) return { hash: null, spec: null, reason: 'NO_VERSION' };
  if (!version.packetTracerTemplate)
    return { hash: null, spec: null, reason: 'NO_TEMPLATE' };
  if (!version.packetTracerSpec)
    return { hash: null, spec: null, reason: 'NO_SPEC' };

  try {
    const spec = normaliseSpec(version.packetTracerSpec);
    const composed = composeBuildSpecification({
      spec,
      templateKey: version.packetTracerTemplate.key,
      templateSha256: version.packetTracerTemplate.sha256,
      packetTracerVersion: version.packetTracerTemplate.packetTracerVersion,
    });
    return { hash: buildSpecHash(composed), spec, reason: null };
  } catch (error) {
    if (error instanceof BuildSpecError) {
      return { hash: null, spec: null, reason: error.code };
    }
    throw error;
  }
}

/**
 * Loads a version the acting teacher owns, or answers 404.
 *
 * Ownership is a predicate inside the query, never a check after it: another
 * teacher's version matches nothing and answers exactly what a missing one
 * answers. That is the convention every other academics service follows.
 *
 * @param {string} teacherId
 * @param {string} assessmentId
 * @param {string} versionId
 * @returns {Promise<object>}
 * @throws {NotFoundError}
 */
async function loadOwnedVersion(teacherId, assessmentId, versionId, client) {
  /*
   * The client is defaulted here rather than as a parameter default, deliberately.
   *
   * `src/__tests__/prisma-global-independence.test.js` forbids the destructured/parameter
   * shape `client = prisma` across `src/`: on a file whose import is named something other
   * than `prisma` it binds the identifier to nothing and fails one line later at the first
   * member access. A default parameter hides that from the rail, and Biome wrapping the
   * parameter list is what made the pattern visible here — the rail was right to fire.
   */
  const db = client ?? prisma;

  const version = await db.assessmentVersion.findFirst({
    where: { id: versionId, assessmentId, assessment: { teacherId } },
    select: VERSION_SELECT,
  });

  if (!version) throw new NotFoundError('Assessment version not found');
  return version;
}

/**
 * Refuses work on a version that is already published.
 *
 * A published version is immutable (D-6). Testing one would produce an artifact
 * that could never be attached, and would invite exactly the "change the exam
 * after testing" mistake the hash exists to prevent.
 *
 * @param {object} version
 * @throws {ConflictError}
 */
function assertDraft(version) {
  if (version.publishedAt) {
    throw new ConflictError(
      'This version is already published and can no longer be tested',
    );
  }
}

/**
 * Turns a `BuildSpecError` into the teacher-facing error it deserves.
 *
 * @param {BuildSpecError} error
 * @throws {BadRequestError}
 */
function rethrowSpecError(error) {
  throw new BadRequestError(error.message);
}

/**
 * Refuses Packet Tracer content on an assessment whose kind is theoretical.
 *
 * ## Why this exists in the service
 *
 * The wizard shows the Packet Tracer panel only for a practical assessment, but that is a
 * property of one client. The version routes are reachable directly, so the rule has to
 * hold where the write happens.
 *
 * ## Why `null` is allowed, and why that is not a guess
 *
 * Every assessment written before the kind column existed has none, and the editor asks
 * its teacher rather than inventing one. Until that answer exists the premise of this
 * refusal — that the assessment is theoretical — has not been established, so refusing
 * would be the guess. A `null` assessment is accepted here and accepted by the question
 * guard too; the two agree because they read the same column the same way.
 *
 * ## Why clearing is still allowed
 *
 * A theoretical assessment holding a template is reachable: a legacy row that already
 * carried one, answered "THEORETICAL" afterwards. Clearing is the only way out of that
 * state, and a guard that made an inconsistent row permanent would be worse than the
 * inconsistency. So what is refused is a call that would **store** a template or a
 * specification — the direction that creates the state. A call that only removes them
 * moves toward the invariant and is let through.
 *
 * @param {string|null} kind the assessment's persisted kind
 * @param {{templateId?: string|null, spec?: object|null}} input
 * @throws {ConflictError} with `ASSESSMENT_KIND_MISMATCH`
 */
function assertKindAllowsPacketTracer(kind, { templateId, spec }) {
  if (kind !== 'THEORETICAL') return;

  const storesTemplate = typeof templateId === 'string' && templateId !== '';
  const storesSpec = spec !== undefined && spec !== null;

  if (storesTemplate || storesSpec) {
    throw new ConflictError(
      'This is a theoretical assessment, so it has no Packet Tracer configuration',
      'ASSESSMENT_KIND_MISMATCH',
    );
  }
}

/**
 * The teacher-facing view of one run — an **allow-list**, not a spread.
 *
 * The previous shape spread the whole row (`{ ...latestRun, report }`), which
 * returned two things a teacher has no business receiving:
 *
 *   - `report`, whose `diagnostics.debug` carries up to 4,000 characters of
 *     Packet Tracer and PowerShell output, including local filesystem paths and
 *     machine details. The frontend DTO happened to drop it, so the UI never
 *     showed it — but a teacher calling the API directly received it, and
 *     "the client filters it" is not an access control.
 *   - `jobId`, `definitionHash`, `templateId`, `versionId` — infrastructure
 *     identity the UI never uses.
 *
 * A spread also means every column added to the model later is published by
 * default. Naming the fields makes that impossible.
 *
 * What is kept is what a teacher can act on: the status, the timestamps, the
 * per-check reasoning (`checks`/`warnings` are generated from measurements, never
 * from adapter text), the safe error code and message, and the artifact's size —
 * never its path or digest.
 *
 * @param {object|null} run a row shaped by {@link RUN_SELECT}
 * @returns {object|null}
 */
function toTeacherRunView(run) {
  if (!run) return null;

  return {
    id: run.id,
    status: run.status,
    queuedAt: run.queuedAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    attempts: run.attempts,
    errorCode: run.errorCode ?? null,
    errorMessage: run.errorMessage ?? null,
    checks: run.checks ?? null,
    warnings: run.warnings ?? null,
    artifact: run.artifact
      ? { sizeBytes: run.artifact.sizeBytes, createdAt: run.artifact.createdAt }
      : null,
  };
}

export class PacketTracerService {
  /**
   * Active templates a teacher may choose from.
   *
   * Returns only the fields the picker renders. The storage key and the digest
   * stay server-side: knowing the path buys a teacher nothing and telling a
   * client where artifacts live is a habit worth not forming.
   *
   * @returns {Promise<Array<object>>}
   */
  static async listTemplates() {
    const templates = await prisma.packetTracerTemplate.findMany({
      where: { active: true },
      select: {
        id: true,
        key: true,
        name: true,
        description: true,
        packetTracerVersion: true,
        assessmentItemCount: true,
        baselinePercentage: true,
        baselineCountDownMs: true,
      },
      orderBy: { name: 'asc' },
    });

    return templates.map((template) => ({
      ...template,
      baselinePercentage: Number(template.baselinePercentage),
    }));
  }

  /**
   * The state of a version's Packet Tracer part: what was tested, and whether it
   * may be published.
   *
   * `publishable` is computed here rather than by the client so no caller can
   * decide for itself that a stale pass is still good.
   *
   * @param {{teacherId:string, assessmentId:string, versionId:string}} input
   * @returns {Promise<object>}
   */
  static async getTestState({ teacherId, assessmentId, versionId }) {
    const version = await loadOwnedVersion(teacherId, assessmentId, versionId);
    const definition = currentDefinitionHash(version);

    const latestRun = await prisma.packetTracerTestRun.findFirst({
      where: { versionId },
      orderBy: { queuedAt: 'desc' },
      select: RUN_SELECT,
    });

    const gate = authorisePublication(
      latestRun
        ? {
            status: latestRun.status,
            definitionHash: latestRun.definitionHash,
            artifactId: latestRun.artifact?.id ?? null,
          }
        : null,
      { currentDefinitionHash: definition.hash ?? '' },
    );

    return {
      template: version.packetTracerTemplate
        ? {
            id: version.packetTracerTemplate.id,
            key: version.packetTracerTemplate.key,
            name: version.packetTracerTemplate.name,
            assessmentItemCount:
              version.packetTracerTemplate.assessmentItemCount,
            baselinePercentage: Number(
              version.packetTracerTemplate.baselinePercentage,
            ),
          }
        : null,
      definitionHash: definition.hash,
      definitionIssue: definition.reason,
      // The teacher's own topology description, so the editor can prefill. It is
      // input they typed, and it is what the form posts back unchanged.
      spec: definition.spec ?? version.packetTracerSpec ?? null,
      latestRun: toTeacherRunView(latestRun),
      publishable: gate.authorised,
      blockedReason: gate.reason,
    };
  }

  /**
   * Queues one validation run and returns the row the teacher will poll.
   *
   * ## Refusals, and why each is a refusal rather than a warning
   *
   * - **No template** — there is nothing to build against, and inventing one
   *   would mean guessing which assessment items the exam is graded on.
   * - **Inactive template** — it was retired deliberately.
   * - **Malformed spec** — the adapter would fail halfway through a topology.
   * - **Queue unavailable** — a run row that nothing will ever pick up shows a
   *   teacher a test stuck in `QUEUED` forever, which is worse than an honest
   *   "cannot test right now".
   *
   * ## Prior active runs are superseded, not left running
   *
   * Pressing Test twice must not leave two builds racing to write two artifacts
   * for the same version. The old rows are marked `SUPERSEDED` before the new one
   * is created, so at most one run is ever active for a version.
   *
   * @param {{teacherId:string, assessmentId:string, versionId:string}} input
   * @returns {Promise<object>} the created run
   */
  static async startTest({ teacherId, assessmentId, versionId }) {
    const version = await loadOwnedVersion(teacherId, assessmentId, versionId);
    assertDraft(version);

    const template = version.packetTracerTemplate;
    if (!template) {
      throw new BadRequestError(
        'Select a Packet Tracer template before testing this exam',
      );
    }
    if (!template.active) {
      throw new ConflictError(
        'This Packet Tracer template is no longer available',
      );
    }
    if (!(await artifactExists(template.storageKey))) {
      // The template's bytes are the thing every artifact derives from. Missing
      // them is an operator problem, not a teacher problem, so it is a 503 and
      // it names no path.
      logger.error(
        '[PacketTracer] Template bytes are missing from the artifact store',
        {
          templateId: template.id,
        },
      );
      throw new ServiceUnavailableError(
        'The selected template is unavailable. Please contact an administrator.',
      );
    }

    let spec;
    let definitionHash;
    try {
      spec = normaliseSpec(version.packetTracerSpec ?? {});
      definitionHash = buildSpecHash(
        composeBuildSpecification({
          spec,
          templateKey: template.key,
          templateSha256: template.sha256,
          packetTracerVersion: template.packetTracerVersion,
        }),
      );
    } catch (error) {
      if (error instanceof BuildSpecError) rethrowSpecError(error);
      throw error;
    }

    if (!isPacketTracerQueueReady()) {
      throw new ServiceUnavailableError(
        'Packet Tracer validation is not available right now. Please try again later.',
      );
    }

    // Decided here, before a run row exists, rather than in the worker. The first
    // real end-to-end attempt created and queued a run that died with
    // `ADAPTER_NOT_CONFIGURED` only after the worker had marked it `RUNNING` — a
    // configuration fault the process could have answered immediately. Refusing
    // now leaves no run behind and gives the teacher a cause instead of a wait.
    const readiness = describeDispatchReadiness();
    if (!readiness.ready) {
      throw new ServiceUnavailableError(readiness.message, readiness.code);
    }

    const run = await prisma.$transaction(async (tx) => {
      await tx.packetTracerTestRun.updateMany({
        where: { versionId, status: { in: ACTIVE_RUN_STATUSES } },
        data: { status: 'SUPERSEDED', finishedAt: new Date() },
      });

      return tx.packetTracerTestRun.create({
        data: {
          versionId,
          templateId: template.id,
          definitionHash,
          status: 'QUEUED',
        },
        select: RUN_SELECT,
      });
    });

    const enqueued = await enqueueTestRun(run.id);

    if (enqueued.status !== 'queued') {
      // The row already exists, so it is failed rather than deleted: the teacher
      // sees "could not start" instead of a phantom run, and the audit trail
      // keeps the attempt.
      const failed = await prisma.packetTracerTestRun.update({
        where: { id: run.id },
        data: {
          status: 'ERROR',
          finishedAt: new Date(),
          errorCode: 'QUEUE_UNAVAILABLE',
          errorMessage:
            'Packet Tracer validation could not be started. Please try again.',
        },
        select: RUN_SELECT,
      });
      throw new ServiceUnavailableError(
        failed.errorMessage ?? 'Packet Tracer validation could not be started.',
      );
    }

    if (enqueued.jobId) {
      await prisma.packetTracerTestRun.update({
        where: { id: run.id },
        data: { jobId: enqueued.jobId },
      });
    }

    return { ...run, jobId: enqueued.jobId ?? run.jobId };
  }

  /**
   * Sets or clears the version's Packet Tracer template and specification.
   *
   * This is the only writer of `packetTracerTemplateId` and `packetTracerSpec`,
   * which makes it the single place where a teacher's practical intent can change
   * — and therefore the single place that can invalidate a passing test. It does
   * not have to invalidate anything explicitly: the publication gate recomputes
   * the hash, so a change here makes every earlier run stale by construction.
   *
   * Refuses a published version. A published version is immutable (D-6), and
   * editing one in place would let an artifact be attached to a definition that
   * changed after it was graded.
   *
   * @param {{
   *   teacherId:string, assessmentId:string, versionId:string,
   *   templateId?:string|null, spec?:object|null,
   * }} input
   * @returns {Promise<object>} the refreshed state
   */
  static async updateSetting({
    teacherId,
    assessmentId,
    versionId,
    templateId,
    spec,
  }) {
    const version = await loadOwnedVersion(teacherId, assessmentId, versionId);
    assertDraft(version);

    /*
     * The kind check, the row lock and every write share one transaction.
     *
     * ## The race this closes
     *
     * `AssessmentService.updateAssessment` refuses to answer a legacy assessment
     * "THEORETICAL" while its draft version holds a template, and it reads that template
     * under `SELECT … FOR UPDATE` on the version row. Without a lock on this side, the two
     * could interleave: this method could read `kind = NULL` (the guard passes), the
     * assessment could be answered "theoretical" and commit, and then this method's write
     * would store a template against an assessment that is now theoretical. Reading the
     * kind under the same lock is what makes the pair serialise on the row rather than on
     * timing.
     *
     * ## Why the lock comes before the read, and the read before the write
     *
     * A lock taken after the kind was read would guard nothing: the value would already be
     * stale. So the order is lock, then re-read everything the guard and the spec check
     * depend on, then write — and all three inside the transaction, because a transaction's
     * locks are released at its end and a lock held by a finished transaction holds nothing.
     *
     * ## Why the first load is still outside
     *
     * `loadOwnedVersion` and `assertDraft` run before the transaction so a foreign or
     * missing version answers `404`, and a published one answers `409`, before this method
     * locks a row — locking a row the caller does not own would be a side effect on another
     * teacher's data even if it is released immediately. They are then re-run under the
     * lock, so the values the guard and the spec check use are the committed ones.
     *
     * ## What this does not cover
     *
     * Nothing else writes `packetTracerTemplateId` or `packetTracerSpec`: the only other
     * writers of this row are `assessment.service.js` (the patch, whose field list excludes
     * both) and `question.service.js` (the point total). Those take no lock, but they
     * cannot touch the association this guard protects.
     */
    await prisma.$transaction(async (tx) => {
      // Parameterised: the id travels as a bind parameter, never interpolated into the
      // statement text.
      await tx.$queryRaw`SELECT id FROM assessment_versions WHERE id = ${versionId} FOR UPDATE`;

      const locked = await loadOwnedVersion(
        teacherId,
        assessmentId,
        versionId,
        tx,
      );
      assertDraft(locked);

      // The persisted kind, read under the lock. Ownership and the draft rule have already
      // been answered, so a refusal here is the only thing this can report.
      assertKindAllowsPacketTracer(locked.assessment?.kind ?? null, {
        templateId,
        spec,
      });

      const data = {};

      if (templateId !== undefined) {
        if (templateId === null) {
          // Clearing the template without clearing the spec would leave a
          // specification describing a build against nothing. They go together.
          data.packetTracerTemplateId = null;
          data.packetTracerSpec = null;
        } else {
          const template = await tx.packetTracerTemplate.findFirst({
            where: { id: templateId, active: true },
            select: { id: true },
          });
          if (!template)
            throw new BadRequestError('Packet Tracer template not found');
          data.packetTracerTemplateId = template.id;
        }
      }

      if (spec !== undefined && data.packetTracerSpec === undefined) {
        if (spec === null) {
          data.packetTracerSpec = null;
        } else {
          // A specification describes a build *against a template*: it names the
          // devices to add on top of that template's topology and the removals to
          // make from it. Without a template it describes nothing, and the previous
          // behaviour stored it anyway — a state the publication gate then read as
          // "no practical part", so an exam could be published with the teacher's
          // practical intent silently dropped. Refused here, where the teacher can
          // still fix it.
          //
          // The template is read from the locked row, not from the read that opened this
          // call: a version whose template was written while this transaction waited on
          // the lock must be judged on what it holds now.
          const willHaveTemplate =
            data.packetTracerTemplateId !== undefined
              ? data.packetTracerTemplateId !== null
              : Boolean(locked.packetTracerTemplateId);

          if (!willHaveTemplate) {
            throw new BadRequestError(
              'Select a Packet Tracer template before describing the practical exam',
              'PACKET_TRACER_TEMPLATE_REQUIRED',
            );
          }

          // Normalise before storing so the persisted shape is the one the adapter
          // will read, and so a malformed specification is refused at the edit
          // rather than at the Test button.
          try {
            data.packetTracerSpec = normaliseSpec(spec);
          } catch (error) {
            if (error instanceof BuildSpecError) rethrowSpecError(error);
            throw error;
          }
        }
      }

      if (Object.keys(data).length === 0) {
        throw new BadRequestError('Provide templateId or spec');
      }

      await tx.assessmentVersion.update({ where: { id: versionId }, data });
    });

    // After the commit, never inside it: this reads through the root client, so it would
    // otherwise see the pre-commit state of the very row it is reporting on.
    return PacketTracerService.getTestState({
      teacherId,
      assessmentId,
      versionId,
    });
  }

  /**
   * The payload the adapter needs to build one artifact.
   *
   * Returns the template's identity and the resolved specification — never the
   * template bytes, which are fetched separately as binary so a 1 MB activity
   * does not travel base64-inflated inside JSON. The adapter verifies the digest
   * it downloads against `templateSha256` here, so a corrupted transfer is caught
   * before Packet Tracer is asked to open anything.
   *
   * Refuses a run that is no longer active: a superseded run must not be built,
   * or two artifacts would contend for one version.
   *
   * @param {string} runId
   * @returns {Promise<object>}
   */
  static async getRunPayload(runId) {
    const run = await prisma.packetTracerTestRun.findUnique({
      where: { id: runId },
      select: {
        id: true,
        status: true,
        definitionHash: true,
        templateId: true,
        versionId: true,
        version: { select: VERSION_SELECT },
      },
    });

    if (!run) throw new NotFoundError('Test run not found');

    if (run.status !== 'QUEUED' && run.status !== 'RUNNING') {
      throw new ConflictError('This test run is no longer active');
    }

    const template = run.version.packetTracerTemplate;
    if (!template)
      throw new ConflictError('This test run has no Packet Tracer template');

    const definition = currentDefinitionHash(run.version);
    if (definition.hash === null) {
      throw new BadRequestError(
        'This version has no usable Packet Tracer specification',
      );
    }
    if (definition.hash !== run.definitionHash) {
      // The version changed after this run was queued. Building it would produce
      // an artifact for a definition that is no longer the exam.
      throw new ConflictError('The exam changed after this test was queued');
    }

    return {
      runId: run.id,
      definitionHash: run.definitionHash,
      versionId: run.versionId,
      spec: definition.spec,
      template: {
        id: template.id,
        key: template.key,
        sha256: template.sha256,
        packetTracerVersion: template.packetTracerVersion,
        assessmentItemCount: template.assessmentItemCount,
        baselinePercentage: Number(template.baselinePercentage),
        baselineCountDownMs: template.baselineCountDownMs,
      },
    };
  }

  /**
   * Reads a template's bytes for the adapter.
   *
   * Returned as a Buffer rather than base64 so the transport cost is the file's
   * own size. The digest is supplied alongside it as a header so the adapter can
   * verify what it received without a second request.
   *
   * @param {string} templateId
   * @returns {Promise<{bytes:Buffer, sha256:string, filename:string}>}
   */
  static async readTemplateFile(templateId) {
    const template = await prisma.packetTracerTemplate.findFirst({
      where: { id: templateId },
      select: { key: true, sha256: true, storageKey: true },
    });

    if (!template) throw new NotFoundError('Packet Tracer template not found');

    const bytes = await readArtifact(template.storageKey);
    return {
      bytes,
      sha256: template.sha256,
      filename: `${template.key}.pka`,
    };
  }

  /**
   * Records one adapter result: stores the artifact, decides the verdict, and
   * updates the run.
   *
   * This is the only path that can move a run to `PASSED`, and it does so from
   * measurements rather than from a claim. Three facts are established
   * independently of the adapter:
   *
   * 1. the bytes are written by this process, so "the file exists" is observed
   *    rather than reported;
   * 2. the digest is recomputed over those bytes, so a mismatch between the
   *    adapter's claim and reality is caught here;
   * 3. the percentage is compared against the template's own baseline, so a
   *    topology that no longer satisfies the assessment fails.
   *
   * Nothing is written when the verdict is not `PASSED` — an artifact attached to
   * a failed run would be publishable by any future query that forgot to check
   * the status.
   *
   * A run already in a terminal state is ignored rather than overwritten: a
   * duplicate adapter callback must not resurrect a superseded run.
   *
   * @param {{
   *   runId:string,
   *   report:object,
   *   artifactBase64?:string|null,
   *   generatorVersion:string,
   * }} input
   * @returns {Promise<{run:object, verdict:string}>}
   */
  static async recordTestResult({
    runId,
    report,
    artifactBase64 = null,
    generatorVersion,
    adapterId = null,
  }) {
    const run = await prisma.packetTracerTestRun.findUnique({
      where: { id: runId },
      select: {
        id: true,
        versionId: true,
        templateId: true,
        definitionHash: true,
        status: true,
        adapterId: true,
        version: { select: VERSION_SELECT },
        template: {
          select: {
            id: true,
            packetTracerVersion: true,
            assessmentItemCount: true,
            baselinePercentage: true,
          },
        },
      },
    });

    if (!run) throw new NotFoundError('Test run not found');

    if (
      run.status === 'PASSED' ||
      run.status === 'FAILED' ||
      run.status === 'ERROR' ||
      run.status === 'SUPERSEDED'
    ) {
      return {
        run: await PacketTracerService.getRunById(runId),
        verdict: run.status,
      };
    }

    // Fencing. A report is only this run's result if it came from the adapter the
    // *current* claim dispatched. A late report from an adapter dispatched for an
    // earlier claim — the run was re-claimed, or a sweep ended it and a new attempt
    // began — carries a token that no longer matches and is refused.
    //
    // The check is skipped when the row has no token: those are rows claimed before
    // this column existed, and rejecting their reports would break every run in
    // flight across the deploy rather than protecting anything.
    if (run.adapterId && adapterId !== run.adapterId) {
      throw new ConflictError(
        'This result is from an earlier attempt at this test',
        'PACKET_TRACER_STALE_ADAPTER',
      );
    }

    // Only a run that matches the version's *current* definition can pass. A
    // stale result is recorded as such rather than silently accepted, because an
    // adapter may finish after the teacher has already edited the exam.
    const current = currentDefinitionHash(run.version);
    const isCurrent =
      current.hash !== null && current.hash === run.definitionHash;

    let stored = null;
    let storeError = null;
    if (artifactBase64) {
      try {
        stored = await writeArtifact(Buffer.from(artifactBase64, 'base64'));
      } catch (error) {
        storeError = error;
        logger.error('[PacketTracer] Could not store the generated artifact', {
          runId,
          message: error.message,
        });
      }
    }

    const reloadedDigest = stored
      ? await computeArtifactDigest(stored.storageKey)
      : null;
    const decision = decideVerdict(report, {
      expectedAssessmentItemCount: run.template.assessmentItemCount,
      expectedPercentage: Number(run.template.baselinePercentage),
      // The digest the adapter claimed is only meaningful compared against the
      // bytes this process actually received.
      expectedSha256: reloadedDigest,
      artifactExists: stored !== null,
    });

    const verdict =
      !isCurrent && decision.verdict === 'PASSED'
        ? 'SUPERSEDED'
        : decision.verdict;

    const finishedAt = new Date();

    /**
     * The terminal transition is the conditional write.
     *
     * Reading the status above and then writing with `where: { id }` leaves a
     * window: a second report, or the orphan sweep, can move the row between the
     * read and the write, and the update would then overwrite a verdict it never
     * earned. Carrying `status IN (QUEUED, RUNNING)` in the `where` closes it — the
     * write lands only if the run is still active, which is the same compare-and-swap
     * shape `markRunning` and `failStaleRuns` already use.
     *
     * The artifact row is created inside the same transaction, *after* that write
     * wins. So a report that loses the race cannot create a row for a run it does
     * not own, and a failed insert rolls the status back with it.
     */
    let updated;
    try {
      updated = await prisma.$transaction(async (tx) => {
        const claimedTerminal = await tx.packetTracerTestRun.updateMany({
          where: { id: runId, status: { in: ACTIVE_RUN_STATUSES } },
          data: {
            status: verdict,
            finishedAt,
            report: report ?? {},
            // The verdict's own reasoning, kept beside the adapter's account. A
            // teacher who is told "the topology does not satisfy the template's
            // assessment" needs the percentage that was compared and the number it
            // was compared against; the failure sentence alone is a dead end.
            checks: decision.checks,
            warnings: decision.warnings,
            errorCode:
              verdict === 'PASSED'
                ? null
                : storeError
                  ? 'ARTIFACT_STORE_FAILED'
                  : decision.failureCode,
            errorMessage:
              verdict === 'PASSED'
                ? null
                : storeError
                  ? 'The generated artifact could not be stored.'
                  : decision.failureMessage,
          },
        });

        if (claimedTerminal.count !== 1) {
          throw new ReportSupersededDuringWrite(runId);
        }

        if (verdict === 'PASSED' && stored) {
          await tx.packetTracerArtifact.create({
            data: {
              testRunId: runId,
              versionId: run.versionId,
              sha256: stored.sha256,
              sizeBytes: stored.sizeBytes,
              storageKey: stored.storageKey,
              packetTracerVersion: run.template.packetTracerVersion,
              generatorVersion,
            },
          });
        }

        return tx.packetTracerTestRun.findUnique({
          where: { id: runId },
          select: RUN_SELECT,
        });
      });
    } catch (error) {
      // The bytes are already on disk when the transaction fails. They were written
      // by *this* call, and no row will ever point at them, so remove them — but
      // only when nothing else references the key. The store is content-addressed,
      // so an identical artifact from another run lands on the same path, and
      // deleting it would break a verdict that is already stored.
      if (stored) {
        await discardUnreferencedArtifact(runId, stored.storageKey);
      }

      const lostRace =
        error instanceof ReportSupersededDuringWrite || error?.code === 'P2002';

      if (lostRace) {
        // Another writer finished this run first. Answer with what is actually
        // stored rather than overwriting it — the caller asked what the verdict is,
        // and the honest answer is the one already recorded.
        const current = await PacketTracerService.getRunById(runId);
        return { run: current, verdict: current?.status ?? null };
      }

      throw error;
    }

    // A verdict that is not `PASSED` never gets an artifact row, so the bytes this
    // call wrote are referenced by nothing. They are not evidence — the report and
    // the checks are, and both are persisted — so leaving them grows the store with
    // files no query can reach. Removed only when nothing else cites the key, for
    // the same content-addressing reason as the failure path above.
    if (stored && verdict !== 'PASSED') {
      await discardUnreferencedArtifact(runId, stored.storageKey);
    }

    return { run: updated, verdict };
  }

  /**
   * Atomically moves a run from `QUEUED` to `RUNNING`.
   *
   * The `where` carries `status: 'QUEUED'`, so this is a compare-and-swap: the
   * row is updated only if nobody has already taken it. **The returned count is
   * the claim**, and the caller has to read it — `1` means this call took the run,
   * `0` means another processor already holds it.
   *
   * Ignoring that count is how a retry, a stalled-job recovery or a second worker
   * could start a second adapter for a run that is already being built. The
   * watcher path (`claimNextRun`) has always read it; this returns it so the
   * worker can too.
   *
   * @param {string} runId
   * @returns {Promise<number>} `1` when this call claimed the run, `0` when it did not
   */
  static async markRunning(
    runId,
    { leaseOwner = null, adapterId = null } = {},
  ) {
    const result = await prisma.packetTracerTestRun.updateMany({
      where: { id: runId, status: 'QUEUED' },
      data: {
        status: 'RUNNING',
        startedAt: new Date(),
        attempts: { increment: 1 },
        // Counts claims. Diagnostic only: it is what tells an operator that a
        // verdict arrived on the third attempt at a run rather than the first.
        generation: { increment: 1 },
        // A fresh claim is a fresh fence. The token minted here is the only one a
        // report for this claim will be accepted under, and nulling the previous
        // one is what makes a report from the superseded adapter fail the match
        // instead of being filed against the new claim.
        adapterId,
        // A fresh claim has no dispatch evidence either. Clearing it matters: a
        // retry that reuses the row must not inherit the previous claim's proof
        // that a child started, or the sweep would send it down the long threshold
        // for nothing.
        dispatchStartedAt: null,
        leaseOwner,
      },
    });

    return result.count;
  }

  /**
   * Records that a local adapter child actually started for this run.
   *
   * ## Why it is conditional on the owner
   *
   * A process that has lost the run must not be able to stamp evidence on it. The
   * `leaseOwner` in the predicate means only the process that claimed the run can
   * write this — so a stale worker finishing late cannot make a run look dispatched
   * when the current owner spawned nothing.
   *
   * @param {string} runId
   * @param {{leaseOwner:string}} input
   * @returns {Promise<boolean>} true when a row was actually stamped
   */
  static async markDispatched(runId, { leaseOwner }) {
    const result = await prisma.packetTracerTestRun.updateMany({
      where: { id: runId, status: 'RUNNING', leaseOwner },
      data: { dispatchStartedAt: new Date() },
    });

    return result.count > 0;
  }

  /**
   * Fails runs that were claimed by **this** process and never dispatched.
   *
   * ## Why this is safe, and why it is not a general fast path
   *
   * Two conditions have to hold together:
   *
   * 1. `leaseOwner` is the process asking. A run claimed by a different process may
   *    belong to a live adapter this process cannot see.
   * 2. `dispatchStartedAt` is null. The column is written as soon as `spawn()`
   *    returns, so a null here means no child was recorded.
   *
   * Point 1 is what makes point 2 trustworthy. After a crash the registry of live
   * children is empty in the *new* process, so a null there would say nothing — but
   * the owner check fails, and the run is left to the long threshold where a
   * surviving adapter has time to report.
   *
   * This never authorises a new adapter. It only ends a run that nothing is building.
   *
   * @param {{graceMs:number, leaseOwner:string, excludeRunIds?:string[]}} input
   * @returns {Promise<number>} rows recovered
   */
  static async failNeverDispatchedRuns({
    graceMs,
    leaseOwner,
    excludeRunIds = [],
  }) {
    const cutoff = new Date(Date.now() - graceMs);

    const result = await prisma.packetTracerTestRun.updateMany({
      where: {
        status: 'RUNNING',
        leaseOwner,
        dispatchStartedAt: null,
        startedAt: { lt: cutoff },
        ...(excludeRunIds.length > 0 ? { id: { notIn: excludeRunIds } } : {}),
      },
      data: {
        status: 'ERROR',
        finishedAt: new Date(),
        errorCode: 'ADAPTER_NEVER_DISPATCHED',
        errorMessage:
          'The practical test could not be started. Please try again.',
      },
    });

    return result.count;
  }

  /**
   * Atomically claims the oldest unclaimed run for an adapter that polls.
   *
   * `QUEUED` is the offer and `RUNNING` is the claim, so this needs no extra
   * column and no lease table. The claim is race-safe because the status is part
   * of the update's predicate: two watchers that read the same candidate both
   * attempt the write, exactly one sees `count === 1`, and the loser moves on to
   * the next candidate. A read-then-write without the predicate in the `where`
   * would hand the same run to both.
   *
   * Bounded retries rather than a loop: contention means another watcher is
   * working, and the right answer for *this* watcher is to come back on its next
   * poll, not to spin.
   *
   * @param {{maxAttempts?:number}} [options]
   * @returns {Promise<object|null>} the claimed run, or null when there is none
   */
  static async claimNextRun({ maxAttempts = 3 } = {}) {
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const candidate = await prisma.packetTracerTestRun.findFirst({
        where: { status: 'QUEUED' },
        orderBy: { queuedAt: 'asc' },
        select: { id: true },
      });

      if (!candidate) return null;

      const adapterId = randomUUID();

      const claimed = await prisma.packetTracerTestRun.updateMany({
        where: { id: candidate.id, status: 'QUEUED' },
        data: {
          status: 'RUNNING',
          startedAt: new Date(),
          attempts: { increment: 1 },
          generation: { increment: 1 },
          // The watcher runs the adapter on another machine, so it is the only
          // party that can hand the token to it. Minted here and returned with the
          // claim, for the same fencing reason as the local path.
          adapterId,
          dispatchStartedAt: null,
          leaseOwner: null,
        },
      });

      if (claimed.count === 1) {
        const run = await PacketTracerService.getRunById(candidate.id);
        return { ...run, adapterId };
      }
    }

    return null;
  }

  /**
   * Marks a run `ERROR` with a named reason. Called by the worker when the run
   * could not be handed to an adapter at all.
   *
   * Deliberately narrow: it only moves a run that is still `QUEUED` or `RUNNING`,
   * so a failure recorded late cannot overwrite a verdict the adapter already
   * delivered. `errorCode` is a stable machine string and `errorMessage` is what a
   * teacher reads — no path, no host, no stack trace.
   *
   * @param {string} runId
   * @param {{code:string, message:string}} failure
   * @returns {Promise<boolean>} true when a row was actually changed
   */
  static async failRun(runId, { code, message }) {
    const result = await prisma.packetTracerTestRun.updateMany({
      where: { id: runId, status: { in: ACTIVE_RUN_STATUSES } },
      data: {
        status: 'ERROR',
        finishedAt: new Date(),
        errorCode: code,
        errorMessage: message,
      },
    });
    return result.count > 0;
  }

  /**
   * Fails runs that have been `RUNNING` for longer than any legitimate run can be.
   *
   * ## The gap this closes
   *
   * A run is moved to `RUNNING` in two places — the worker before it spawns a
   * local adapter, and `claimNextRun` when a watcher takes one — and it is moved
   * out only when a verdict arrives or the *dispatching* worker times out. If that
   * worker dies (a deploy, a crash, a killed container) nothing is left to notice,
   * and the run stays `RUNNING` forever: the teacher waits, and no new test can
   * supersede it into a terminal state because `startTest` supersedes only
   * `QUEUED`/`RUNNING` rows it can still see. Recovery has to come from outside.
   *
   * ## Why one statement, and why it is safe under concurrency
   *
   * This is a single `updateMany` whose predicate carries both the status and the
   * age cutoff, so it is a compare-and-swap over the *set* of stale rows: two
   * sweeps running at once cannot both "win" the same row into a different state,
   * and a run that a live adapter reported a moment ago is already terminal and no
   * longer matches `status: 'RUNNING'`. `terminal states stay terminal` is enforced
   * by the predicate rather than by a read-then-write.
   *
   * ## Why the threshold must exceed the dispatch timeout
   *
   * A legitimate `local` run is `RUNNING` for as long as the adapter takes —
   * bounded by `PACKET_TRACER_DISPATCH_TIMEOUT_MS` (default 6 minutes), after
   * which the worker itself fails it. Sweeping any sooner would race the worker
   * and kill healthy builds, so the caller passes a threshold derived from that
   * timeout (see `orphan-sweep.js`).
   *
   * ## Bounded
   *
   * `status` is indexed (`@@index([status])`), so the statement does not scan the
   * table, and it is called on a long interval rather than in a loop.
   *
   * @param {{staleAfterMs:number}} input
   * @returns {Promise<number>} rows recovered
   */
  static async failStaleRuns({ staleAfterMs, excludeRunIds = [] }) {
    const cutoff = new Date(Date.now() - staleAfterMs);

    // Runs this process is *currently* building are excluded by predicate, not by a
    // read-then-write: an adapter that is still alive is not an orphan, whatever its
    // elapsed time says. The list is usually empty, and an empty `notIn` is omitted
    // rather than sent as `NOT IN ()`.
    const where = {
      status: 'RUNNING',
      startedAt: { lt: cutoff },
      ...(excludeRunIds.length > 0 ? { id: { notIn: excludeRunIds } } : {}),
    };

    const result = await prisma.packetTracerTestRun.updateMany({
      where,
      data: {
        status: 'ERROR',
        finishedAt: new Date(),
        errorCode: 'ADAPTER_ORPHANED',
        // Deliberately neutral about the cause. The sweep knows the run outlived
        // every legitimate duration; it does not know whether an adapter was
        // dispatched, whether it is still alive, or why nothing reported. The
        // previous wording ("Packet Tracer stopped responding") asserted one of
        // those causes on no evidence.
        errorMessage:
          'The practical test stopped before it returned a result. Please try again.',
      },
    });

    return result.count;
  }

  /**
   * Reads one run for the teacher who owns it.
   *
   * @param {string} runId
   * @returns {Promise<object|null>}
   */
  static async getRunById(runId) {
    return prisma.packetTracerTestRun.findUnique({
      where: { id: runId },
      select: RUN_SELECT,
    });
  }

  /**
   * Absolute path of a run's stored artifact, for a local viewer that opens the file.
   *
   * `storageKey` is deliberately **not** part of `RUN_SELECT` — it is an internal
   * storage coordinate and it never crosses to a teacher. This method exists so the
   * one caller that genuinely needs the file on disk (the exam viewer) can have the
   * path without widening the shape everything else reads.
   *
   * Returns `null` rather than throwing when there is no artifact, or when the file
   * the record points at is missing: a missing file is a reason not to open a window,
   * not a reason to fail a run whose verdict is already recorded.
   *
   * @param {string} runId
   * @returns {Promise<string|null>}
   */
  static async resolveArtifactFile(runId) {
    const artifact = await prisma.packetTracerArtifact.findUnique({
      where: { testRunId: runId },
      select: { storageKey: true },
    });

    if (!artifact?.storageKey) return null;
    if (!(await artifactExists(artifact.storageKey))) return null;

    return resolveArtifactPath(artifact.storageKey);
  }

  /**
   * What the exam viewer needs for one run: the file, and how long to show it.
   *
   * ## Where the duration comes from, and where it does not
   *
   * `previewDurationMs` is the run's own versioned **`spec.timer.countDownMs`** — the
   * countdown the teacher configured in the Packet Tracer panel
   * (`PacketTracerPanel.jsx`, "Timer (minutes)"), validated by `normaliseSpec` against
   * `SPEC_LIMITS.minTimerMs` / `maxTimerMs` before it was ever stored.
   *
   * It is deliberately **not** `AssessmentVersion.durationMinutes`. That field is the
   * exam duration `Attempt.expiresAt` is computed from for students; it is a different
   * number with a different meaning (measured on the live version: `durationMinutes`
   * 30, `countDownMs` 60000), and using it here would give the teacher's preview window
   * a lifetime nobody configured for it.
   *
   * Reusing `normaliseSpec` rather than reading the JSON directly is the point of this
   * method: the validation that guards the build is the validation that guards the
   * timer, so an absent, zero, negative or non-integer value cannot reach a scheduler.
   * A spec that fails validation yields `previewDurationMs: null`, which means "no
   * expiry" — the viewer still opens, it just is not timed. A run whose verdict is
   * already recorded must never fail because of this.
   *
   * @param {string} runId
   * @returns {Promise<{filePath:string, previewDurationMs:number|null, versionId:string, artifactSha256:string}|null>}
   */
  static async resolveViewerTarget(runId) {
    const artifact = await prisma.packetTracerArtifact.findUnique({
      where: { testRunId: runId },
      select: { storageKey: true, versionId: true, sha256: true },
    });

    if (!artifact?.storageKey) return null;
    if (!(await artifactExists(artifact.storageKey))) return null;

    const version = await prisma.assessmentVersion.findUnique({
      where: { id: artifact.versionId },
      select: { packetTracerSpec: true },
    });

    let previewDurationMs = null;
    try {
      const spec = normaliseSpec(version?.packetTracerSpec ?? {});
      const countDownMs = spec.timer?.countDownMs;
      // `normaliseSpec` already guarantees an integer within the limits; the guard is
      // here so a future change to that function cannot silently schedule a nonsense
      // duration. 0 means "no countdown", which is a valid configuration, not a timer.
      previewDurationMs =
        Number.isSafeInteger(countDownMs) && countDownMs > 0
          ? countDownMs
          : null;
    } catch (error) {
      // A spec that no longer validates is not a reason to withhold the viewer: the
      // artifact exists and the verdict is recorded. It simply has no timer.
      if (!(error instanceof BuildSpecError)) throw error;
      previewDurationMs = null;
    }

    return {
      filePath: resolveArtifactPath(artifact.storageKey),
      previewDurationMs,
      // Carried out so the durable viewer row can name the artifact it is showing without
      // a second read. Neither value crosses to a teacher: the viewer record is internal.
      versionId: artifact.versionId,
      artifactSha256: artifact.sha256,
    };
  }

  /**
   * The publication gate, for callers inside the academics module.
   *
   * Returns the reason rather than throwing so the publish path can compose its
   * own message — publishing refuses for several different causes and the teacher
   * should be told which one applies.
   *
   * @param {string} versionId
   * @returns {Promise<{authorised:boolean, reason:string|null, run:object|null}>}
   */
  static async assertPublishable(versionId) {
    const version = await prisma.assessmentVersion.findUnique({
      where: { id: versionId },
      select: VERSION_SELECT,
    });

    if (!version) return { authorised: false, reason: 'NO_VERSION', run: null };

    // A version with no Packet Tracer part is publishable on its own terms; the
    // practical gate simply does not apply. Returning `authorised: true` here
    // would be misleading, so the reason says why it does not apply.
    if (!version.packetTracerTemplateId) {
      // A specification with no template is an inconsistent pair, not an absent
      // practical part. `updateSetting` now refuses to create one, but a row
      // written before that rule existed can still hold it — and publishing it
      // would silently drop the teacher's practical intent, because the artifact
      // is built against the template. Refused so the inconsistency is visible.
      if (version.packetTracerSpec) {
        return {
          authorised: false,
          reason: 'PACKET_TRACER_TEMPLATE_MISSING',
          run: null,
        };
      }

      // A version with no Packet Tracer part at all is publishable on its own
      // terms; the practical gate simply does not apply. Returning
      // `authorised: true` here would be misleading, so the reason says why it
      // does not apply.
      return { authorised: true, reason: 'NO_PACKET_TRACER_PART', run: null };
    }

    const definition = currentDefinitionHash(version);
    const latestRun = await prisma.packetTracerTestRun.findFirst({
      where: { versionId },
      orderBy: { queuedAt: 'desc' },
      select: {
        id: true,
        status: true,
        definitionHash: true,
        artifact: { select: { id: true, storageKey: true, sha256: true } },
      },
    });

    const gate = authorisePublication(
      latestRun
        ? {
            status: latestRun.status,
            definitionHash: latestRun.definitionHash,
            artifactId: latestRun.artifact?.id ?? null,
          }
        : null,
      { currentDefinitionHash: definition.hash ?? '' },
    );

    if (!gate.authorised)
      return { authorised: false, reason: gate.reason, run: latestRun };

    // The row can outlive its bytes — a volume was replaced, a cleanup ran. An
    // artifact that is not on disk must not authorise a publication.
    const present = await artifactExists(latestRun.artifact.storageKey);
    if (!present)
      return { authorised: false, reason: 'ARTIFACT_MISSING', run: latestRun };

    return { authorised: true, reason: null, run: latestRun };
  }
}
