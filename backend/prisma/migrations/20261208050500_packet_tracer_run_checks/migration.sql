-- Per-check outcomes of a validation run.
--
-- Nullable on purpose: a run that never reached the verdict stage (a dispatch
-- failure, a queue refusal) has no checks to record, and an empty array would
-- claim it was evaluated and found to have nothing wrong.
ALTER TABLE "packet_tracer_test_runs"
  ADD COLUMN "checks" JSONB,
  ADD COLUMN "warnings" JSONB;
