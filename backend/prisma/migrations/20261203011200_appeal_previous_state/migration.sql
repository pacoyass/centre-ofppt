-- BR-8.16 (owner decision 2026-12-03): the pre-appeal state is kept ON the row.
--
-- Additive only: two nullable columns, no default, no backfill, no constraint and
-- no index. `NULL` is the correct value for every existing row — no attempt has
-- been revised by an appeal yet — and it is also the value that means "never
-- revised by an appeal", so there is nothing to backfill. Both columns are
-- written **once** by the service and never overwritten, which is why they are
-- nullable rather than defaulted to the current value.
--
-- `previousPoints` lives on the adjusted answer: a decision that changes several
-- answers records each answer's own "before" in that answer's `GradeHistory` row.
-- `previousScore` is the attempt-level total before the attempt's FIRST
-- appeal-driven change; the per-decision before/after totals live on the
-- `GradeHistory` rows of that decision (all rows of one decision carry the same
-- pair).
--
-- Deliberately absent: any unique constraint on `grade_history."appealId"`. A
-- decision legitimately writes one row per grade change (BR-8.12, BR-8.17), so
-- uniqueness there would reject a multi-answer decision or force a single JSON
-- row that loses the per-answer detail FR-I-08 requires.
--
-- `DECIMAL(6,2)` and `DECIMAL(7,2)` match `answer_grades."awardedPoints"` and
-- `attempt_results."score"`; `"previousPoints"`/`"previousScore"` follow the
-- camelCase-in-double-quotes convention the rest of both tables uses.

-- AlterTable
ALTER TABLE "answer_grades" ADD COLUMN "previousPoints" DECIMAL(6,2);

-- AlterTable
ALTER TABLE "attempt_results" ADD COLUMN "previousScore" DECIMAL(7,2);