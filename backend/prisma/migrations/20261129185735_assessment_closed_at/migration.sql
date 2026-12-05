-- P0-4 (2026-11-29): early assessment closure is stored on the assessment, not
-- by rewriting the published version's `closeAt`. This is the storage for that
-- decision; BR-4.15 and BR-4.4 condition 7 were updated to match.
--
-- Nullable, with no default and no backfill. `NULL` is the correct value for
-- every existing row — none of them was closed early — and it is also the value
-- that means "not closed" going forward, so there is nothing to backfill.
--
-- `TIMESTAMP(3)` matches every other `DateTime` column in this schema, and
-- `"closedAt"` follows the camelCase-in-double-quotes convention the rest of
-- `"assessments"` uses. No index, default, constraint or trigger: closure is
-- read through the assessment the caller already loads, and this migration does
-- not introduce the immutability trigger BR-4.10a describes.

-- AlterTable
ALTER TABLE "assessments" ADD COLUMN "closedAt" TIMESTAMP(3);