-- CreateEnum
CREATE TYPE "PacketTracerTestStatus" AS ENUM ('QUEUED', 'RUNNING', 'PASSED', 'FAILED', 'ERROR', 'SUPERSEDED');

-- AlterTable
ALTER TABLE "assessment_versions" ADD COLUMN     "packetTracerTemplateId" TEXT;

-- CreateTable
CREATE TABLE "packet_tracer_templates" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "sha256" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "packetTracerVersion" TEXT NOT NULL,
    "assessmentItemCount" INTEGER NOT NULL,
    "baselinePercentage" DECIMAL(5,2) NOT NULL,
    "baselineCountDownMs" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdByUserId" TEXT,

    CONSTRAINT "packet_tracer_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "packet_tracer_test_runs" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "definitionHash" TEXT NOT NULL,
    "status" "PacketTracerTestStatus" NOT NULL DEFAULT 'QUEUED',
    "jobId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "report" JSONB,
    "errorCode" TEXT,
    "errorMessage" TEXT,

    CONSTRAINT "packet_tracer_test_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "packet_tracer_artifacts" (
    "id" TEXT NOT NULL,
    "testRunId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "packetTracerVersion" TEXT NOT NULL,
    "generatorVersion" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "packet_tracer_artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "packet_tracer_templates_key_key" ON "packet_tracer_templates"("key");

-- CreateIndex
CREATE INDEX "packet_tracer_templates_active_idx" ON "packet_tracer_templates"("active");

-- CreateIndex
CREATE INDEX "packet_tracer_test_runs_versionId_queuedAt_idx" ON "packet_tracer_test_runs"("versionId", "queuedAt");

-- CreateIndex
CREATE INDEX "packet_tracer_test_runs_status_idx" ON "packet_tracer_test_runs"("status");

-- CreateIndex
CREATE UNIQUE INDEX "packet_tracer_artifacts_testRunId_key" ON "packet_tracer_artifacts"("testRunId");

-- CreateIndex
CREATE INDEX "packet_tracer_artifacts_versionId_idx" ON "packet_tracer_artifacts"("versionId");

-- AddForeignKey
ALTER TABLE "assessment_versions" ADD CONSTRAINT "assessment_versions_packetTracerTemplateId_fkey" FOREIGN KEY ("packetTracerTemplateId") REFERENCES "packet_tracer_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packet_tracer_templates" ADD CONSTRAINT "packet_tracer_templates_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packet_tracer_test_runs" ADD CONSTRAINT "packet_tracer_test_runs_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "assessment_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packet_tracer_test_runs" ADD CONSTRAINT "packet_tracer_test_runs_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "packet_tracer_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packet_tracer_artifacts" ADD CONSTRAINT "packet_tracer_artifacts_testRunId_fkey" FOREIGN KEY ("testRunId") REFERENCES "packet_tracer_test_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packet_tracer_artifacts" ADD CONSTRAINT "packet_tracer_artifacts_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "assessment_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
