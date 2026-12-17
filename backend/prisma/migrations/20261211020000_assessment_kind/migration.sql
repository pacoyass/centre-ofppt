-- Assessment kind: theoretical or practical.
--
-- Additive only. One enum and one nullable column, so there is no backfill and no rewrite
-- of `assessments`: existing rows keep `NULL`, which the application reads as "kind not
-- set" and resolves with the teacher rather than by guessing.
--
-- No index. The column is read per row through the assessment already selected by primary
-- key, and a teacher filters by `status` and `type`, both of which are indexed already. An
-- index on a two-value column of this size would not be used.
--
-- Rollback (not part of the migration; recorded so the reversal is unambiguous):
--   ALTER TABLE "assessments" DROP COLUMN "kind";
--   DROP TYPE "AssessmentKind";

-- CreateEnum
CREATE TYPE "AssessmentKind" AS ENUM ('THEORETICAL', 'PRACTICAL');

-- AlterTable
ALTER TABLE "assessments" ADD COLUMN     "kind" "AssessmentKind";
