import { randomUUID } from 'node:crypto';

import 'dotenv/config';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  assertConnectedDatabase,
  PROJECT_DATABASE_NAME,
  planRaceRun,
} from '../../../../scripts/lib/race-database.js';

/**
 * The two races, against a real PostgreSQL database and the real services.
 *
 * ## What makes this different from the mocked suites
 *
 * `packet-tracer-service.test.js` proves which statements the service issues and in what
 * order. It cannot prove that two *connections* serialize, because a mock has no lock
 * manager and no isolation level. Here both sides are real: real Prisma, real transactions,
 * real row locks, and the real `PacketTracerService`/`AssessmentService` code.
 *
 * ## The safety belt
 *
 * This file **refuses to run against any database that is not explicitly disposable**: the
 * database name must match `topos_race_<8 hex>`. Run it with `DATABASE_URL` pointing anywhere
 * else and it skips rather than risking a single write to the project's own data — and the
 * suite prints the name it refused, so a misconfiguration cannot pass for a missing server.
 *
 * ⚠️ **This suite runs in exactly one CI job, and the Redis zero-skip assertion deliberately
 * does not cover it.** The `race-integration` job provisions `topos_race_c0de0001`, applies the
 * migrations, seeds the lock fixture and runs this file with `TOPOS_RACE_DB_REQUIRED=1` — so in
 * CI it **executes** rather than skips. Every other job sets `VITEST_EXCLUDE_RACE_DB=1`, which
 * removes this file from its collection entirely; that is why `backend-redis` can keep asserting
 * zero skips `scripts/assert-redis-tests-ran.mjs` and still be honest — the file is absent there,
 * not tolerated as a skip. What guarantees this suite ran is the `race-integration` job's own
 * exit code, not the Redis assertion.
 *
 * Set `TOPOS_RACE_DB_REQUIRED=1` to make the run mandatory: the suites must then execute, and
 * a missing, unparseable, or non-disposable configuration **fails** instead of skipping. That
 * is the difference between "this was not applicable here" and "this was required and did not
 * happen", which a plain `skipIf` cannot express. See `scripts/lib/race-database.js`.
 *
 * ## How each side is driven, and why one of them is raw SQL
 *
 * The *losing* side is always the real service, called through its real entry point.
 *
 * The *winning* side is a raw `pg` connection that holds the version row lock and performs
 * the same writes the other service performs. That is deliberate and it is the only honest
 * option: the winner has to be **held mid-transaction** while the loser blocks, and a
 * service method cannot be paused between its lock and its commit from outside. The raw
 * statements below therefore mirror `updateAssessment` (lock, then patch, then set the kind)
 * and `updateSetting` (lock, then store the template) — and they are labelled as mirrors,
 * not as the services.
 *
 * ## What is asserted beyond the 409
 *
 * Blocking is proved by `pg_stat_activity`: the loser is shown to be waiting on a `Lock`
 * while the winner holds it. Without that, a loser that failed instantly for an unrelated
 * reason would look identical to one that serialized correctly.
 */

const gate = planRaceRun();
const DB_NAME = gate.name;

if (!gate.run) {
  // `describe.skipIf` takes no reason, so an explanation has to be printed or it is lost —
  // and a misconfiguration would otherwise be indistinguishable from a missing server.
  console.warn(`[assessment-kind race] skipped: ${gate.reason}.`);
}

function client() {
  return new pg.Client({ connectionString: process.env.DATABASE_URL });
}

/** A read-only probe of what the server is doing, on its own connection to `postgres`. */
async function countLockWaiters() {
  const maintenance = new URL(process.env.DATABASE_URL);
  maintenance.pathname = '/postgres';
  const probe = new pg.Client({ connectionString: maintenance.toString() });
  await probe.connect();
  try {
    const result = await probe.query(
      `SELECT count(*)::int AS n
         FROM pg_stat_activity
        WHERE datname = $1
          AND wait_event_type = 'Lock'`,
      [DB_NAME],
    );
    return result.rows[0].n;
  } finally {
    await probe.end().catch(() => {});
  }
}

/** Waits until `predicate` answers true, or gives up. */
async function until(predicate, { timeoutMs = 3000, stepMs = 25 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
  return false;
}

describe.skipIf(!gate.run)(
  'the AssessmentKind race, against real PostgreSQL',
  () => {
    let prisma;
    let AssessmentService;
    let PacketTracerService;

    /** Fixture ids, regenerated per test so the two scenarios cannot see each other. */
    let teacherId;
    let templateId;

    const suffix = randomUUID().slice(0, 8);
    const TEMPLATE_SHA = 'a'.repeat(64);

    beforeAll(async () => {
      // Imported after `dotenv/config`, so the singleton client is built against the
      // disposable database this file was pointed at.
      ({ default: prisma } = await import('../../../core/config/prisma.js'));
      ({ AssessmentService } = await import(
        '../../academics/services/assessment.service.js'
      ));
      ({ PacketTracerService } = await import(
        '../services/packet-tracer.service.js'
      ));

      // The server is asked to confirm the target before the first row is created. The gate
      // validated a name inside a connection string; this validates where that string
      // actually landed, and it runs before any fixture exists to clean up.
      const identity = await prisma.$queryRaw`
        SELECT current_database() AS db
      `;
      assertConnectedDatabase(gate.name, identity[0]?.db);

      const teacher = await prisma.user.create({
        data: {
          email: `race-teacher-${suffix}@example.test`,
          name: 'Race Teacher',
        },
        select: { id: true },
      });
      teacherId = teacher.id;

      const template = await prisma.packetTracerTemplate.create({
        data: {
          key: `race-template-${suffix}`,
          name: 'Race Template',
          sha256: TEMPLATE_SHA,
          sizeBytes: 1024,
          storageKey: `race/${suffix}.pka`,
          packetTracerVersion: '9.0.1.0858',
          assessmentItemCount: 8,
          baselinePercentage: 12.5,
          baselineCountDownMs: 600_000,
          active: true,
        },
        select: { id: true },
      });
      templateId = template.id;
    });

    afterAll(async () => {
      /*
       * The rows go in dependency order, and a failure is not swallowed.
       *
       * The previous version deleted the assessment first, which cannot work:
       * `AssessmentVersion.assessmentId` is `onDelete: Restrict`, so the delete throws — and
       * `.catch(() => {})` hid it, so every run left its fixtures behind (six runs left 36
       * assessments, 36 versions, six users and six templates). A cleanup that cannot fail
       * loudly is a cleanup that silently does nothing.
       *
       * The guard below matters for the same reason: `deleteMany({ where: { teacherId } })`
       * with an undefined id drops the filter rather than matching nothing, which would make
       * this delete every assessment in the database. `templateId` needs the same guard for
       * the same reason — it is assigned after `teacherId`, so a failure creating the template
       * would leave it undefined while `teacherId` is set.
       */
      if (!prisma || !teacherId || !templateId) {
        /*
         * A half-built fixture still belongs to this test, so the part that exists is removed.
         *
         * This branch is reachable: `beforeAll` creates the user before the template, so a
         * failure in between leaves `teacherId` set and `templateId` undefined. Returning without
         * touching `teacherId` would leak that row — residue the comment above claims not to
         * leave. The guard itself stays, because `deleteMany` with an undefined id drops the
         * filter instead of matching nothing.
         *
         * Failures here are swallowed on purpose: this runs after another failure, and throwing
         * would replace the error that explains why the suite did not run.
         */
        if (teacherId) {
          await prisma.assessmentVersion
            .deleteMany({ where: { assessment: { teacherId } } })
            .catch(() => {});
          await prisma.auditLog
            .deleteMany({ where: { userId: teacherId } })
            .catch(() => {});
          await prisma.assessment
            .deleteMany({ where: { teacherId } })
            .catch(() => {});
          await prisma.user
            .deleteMany({ where: { id: teacherId } })
            .catch(() => {});
        }

        /*
         * Optional chaining, because this branch is also how an undefined `prisma` gets here.
         *
         * A bare `prisma.$disconnect()` would throw a TypeError from `afterAll` in exactly the
         * case the branch exists for — a failed dynamic import — and that second error would
         * replace the one explaining why the suite never ran.
         */
        await prisma?.$disconnect().catch(() => {});
        return;
      }

      try {
        const assessments = await prisma.assessment.findMany({
          where: { teacherId },
          select: { id: true },
        });
        const assessmentIds = assessments.map((row) => row.id);

        await prisma.assessmentVersion.deleteMany({
          where: { assessmentId: { in: assessmentIds } },
        });
        // Before the user, because `AuditLog.userId` is nullable and the relation would
        // otherwise null it out and leave the rows orphaned rather than removed.
        await prisma.auditLog.deleteMany({ where: { userId: teacherId } });
        await prisma.assessment.deleteMany({ where: { teacherId } });
        await prisma.user.deleteMany({ where: { id: teacherId } });
        await prisma.packetTracerTemplate.deleteMany({
          where: { id: templateId },
        });
      } finally {
        await prisma.$disconnect().catch(() => {});
      }
    });

    /** A fresh draft assessment with `kind` and no template, plus its first version. */
    async function makeDraft(kind) {
      const assessment = await prisma.assessment.create({
        data: { teacherId, type: 'EXERCISE', kind },
        select: { id: true },
      });
      const version = await prisma.assessmentVersion.create({
        data: {
          assessmentId: assessment.id,
          versionNumber: 1,
          title: 'Race fixture',
          totalPoints: 0,
          createdByUserId: teacherId,
        },
        select: { id: true },
      });
      return { assessmentId: assessment.id, versionId: version.id };
    }

    const readVersion = (versionId) =>
      prisma.assessmentVersion.findUnique({
        where: { id: versionId },
        select: { packetTracerTemplateId: true, packetTracerSpec: true },
      });

    const readKind = (assessmentId) =>
      prisma.assessment
        .findUnique({ where: { id: assessmentId }, select: { kind: true } })
        .then((row) => row.kind);

    describe('Scenario A — the theoretical transition wins', () => {
      it('makes the Packet Tracer save wait, then refuses it, and stores no template', async () => {
        const { assessmentId, versionId } = await makeDraft(null);

        const winner = client();
        await winner.connect();

        // Mirror of `updateAssessment`: take the version lock, then set the kind. Held open
        // so the real service has to wait for it.
        await winner.query('BEGIN');
        await winner.query(
          'SELECT id FROM assessment_versions WHERE id = $1 FOR UPDATE',
          [versionId],
        );
        await winner.query('UPDATE assessments SET kind = $1 WHERE id = $2', [
          'THEORETICAL',
          assessmentId,
        ]);

        // The real service, on the same version, while the winner holds the lock.
        const loser = PacketTracerService.updateSetting({
          teacherId,
          assessmentId,
          versionId,
          templateId,
        });
        const outcome = loser.then(
          () => ({ ok: true }),
          (error) => ({ ok: false, error }),
        );

        // It really is blocked: the server reports a lock waiter, and the promise is still
        // unsettled. A loser that failed instantly would look the same without this.
        const blocked = await until(async () => (await countLockWaiters()) > 0);
        expect(blocked).toBe(true);

        let settledEarly = false;
        outcome.then(() => {
          settledEarly = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(settledEarly).toBe(false);

        // The winner commits; the loser now reads the committed kind under its own lock.
        await winner.query('COMMIT');
        await winner.end();

        const result = await outcome;
        expect(result.ok).toBe(false);
        expect(result.error).toMatchObject({
          statusCode: 409,
          code: 'ASSESSMENT_KIND_MISMATCH',
        });

        // No template, no spec, and the winner's kind is what persisted.
        expect(await readVersion(versionId)).toMatchObject({
          packetTracerTemplateId: null,
          packetTracerSpec: null,
        });
        expect(await readKind(assessmentId)).toBe('THEORETICAL');
      });
    });

    describe('Scenario B — the Packet Tracer save wins', () => {
      it('makes the theoretical transition wait, then refuses it, and leaves the kind alone', async () => {
        const { assessmentId, versionId } = await makeDraft(null);

        const winner = client();
        await winner.connect();

        // Mirror of `updateSetting`: take the version lock, then store the template.
        await winner.query('BEGIN');
        await winner.query(
          'SELECT id FROM assessment_versions WHERE id = $1 FOR UPDATE',
          [versionId],
        );
        await winner.query(
          'UPDATE assessment_versions SET "packetTracerTemplateId" = $1 WHERE id = $2',
          [templateId, versionId],
        );

        // The real service, answering the kind question while the winner holds the lock.
        const loser = AssessmentService.updateAssessment({
          teacherId,
          assessmentId,
          data: { kind: 'THEORETICAL' },
        });
        const outcome = loser.then(
          () => ({ ok: true }),
          (error) => ({ ok: false, error }),
        );

        const blocked = await until(async () => (await countLockWaiters()) > 0);
        expect(blocked).toBe(true);

        let settledEarly = false;
        outcome.then(() => {
          settledEarly = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(settledEarly).toBe(false);

        await winner.query('COMMIT');
        await winner.end();

        const result = await outcome;
        expect(result.ok).toBe(false);
        expect(result.error).toMatchObject({
          statusCode: 409,
          code: 'ASSESSMENT_KIND_MISMATCH',
        });

        // The template the winner committed is still there, and the kind was never set.
        expect((await readVersion(versionId)).packetTracerTemplateId).toBe(
          templateId,
        );
        expect(await readKind(assessmentId)).toBeNull();
      });
    });

    describe('the guards still allow what they should, on a real database', () => {
      it('lets a practical assessment store a template', async () => {
        const { assessmentId, versionId } = await makeDraft('PRACTICAL');

        await PacketTracerService.updateSetting({
          teacherId,
          assessmentId,
          versionId,
          templateId,
        });

        expect((await readVersion(versionId)).packetTracerTemplateId).toBe(
          templateId,
        );
      });

      it('lets a legacy assessment with no kind store a template', async () => {
        const { assessmentId, versionId } = await makeDraft(null);

        await PacketTracerService.updateSetting({
          teacherId,
          assessmentId,
          versionId,
          templateId,
        });

        expect((await readVersion(versionId)).packetTracerTemplateId).toBe(
          templateId,
        );
      });

      it('refuses a theoretical assessment, on a real database', async () => {
        const { assessmentId, versionId } = await makeDraft('THEORETICAL');

        await expect(
          PacketTracerService.updateSetting({
            teacherId,
            assessmentId,
            versionId,
            templateId,
          }),
        ).rejects.toMatchObject({
          statusCode: 409,
          code: 'ASSESSMENT_KIND_MISMATCH',
        });

        expect(
          (await readVersion(versionId)).packetTracerTemplateId,
        ).toBeNull();
      });

      it('lets a legacy assessment become theoretical when it has no template', async () => {
        const { assessmentId } = await makeDraft(null);

        await AssessmentService.updateAssessment({
          teacherId,
          assessmentId,
          data: { kind: 'THEORETICAL' },
        });

        expect(await readKind(assessmentId)).toBe('THEORETICAL');
      });
    });

    it('ran against a disposable database, never the project one', () => {
      // Records what the run actually targeted. The skip decision is not re-asserted here — this
      // block only executes when the gate already said "run", so `expect(gate.run).toBe(true)`
      // would prove nothing. The report of a refusal is the `console.warn` above, which fires
      // outside this callback and therefore survives a skip.
      expect(DB_NAME).not.toBe(PROJECT_DATABASE_NAME);
      expect(DB_NAME).toMatch(/^topos_race_[0-9a-f]{8}$/);
    });
  },
);
