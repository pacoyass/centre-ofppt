-- AlterTable
ALTER TABLE "packet_tracer_test_runs" ADD COLUMN     "adapterId" TEXT,
ADD COLUMN     "generation" INTEGER NOT NULL DEFAULT 0;
