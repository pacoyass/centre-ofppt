-- CreateEnum
CREATE TYPE "PacketTracerViewerStatus" AS ENUM ('ACTIVE', 'CLOSED', 'RECONCILE');

-- CreateTable
CREATE TABLE "packet_tracer_viewers" (
    "id" TEXT NOT NULL,
    "testRunId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "viewerPid" INTEGER NOT NULL,
    "processImageName" TEXT NOT NULL,
    "processStartedAt" TIMESTAMP(3),
    "artifactSha256" TEXT NOT NULL,
    "visibleAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "status" "PacketTracerViewerStatus" NOT NULL DEFAULT 'ACTIVE',
    "ownerInstance" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "packet_tracer_viewers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "packet_tracer_viewers_testRunId_key" ON "packet_tracer_viewers"("testRunId");

-- CreateIndex
CREATE INDEX "packet_tracer_viewers_status_expiresAt_idx" ON "packet_tracer_viewers"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "packet_tracer_viewers_versionId_idx" ON "packet_tracer_viewers"("versionId");

-- AddForeignKey
ALTER TABLE "packet_tracer_viewers" ADD CONSTRAINT "packet_tracer_viewers_testRunId_fkey" FOREIGN KEY ("testRunId") REFERENCES "packet_tracer_test_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packet_tracer_viewers" ADD CONSTRAINT "packet_tracer_viewers_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "assessment_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
