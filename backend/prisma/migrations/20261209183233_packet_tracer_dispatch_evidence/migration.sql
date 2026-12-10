-- AlterTable
ALTER TABLE "packet_tracer_test_runs" ADD COLUMN     "dispatchStartedAt" TIMESTAMP(3),
ADD COLUMN     "leaseOwner" TEXT;

-- CreateIndex
CREATE INDEX "packet_tracer_test_runs_status_dispatchStartedAt_idx" ON "packet_tracer_test_runs"("status", "dispatchStartedAt");
