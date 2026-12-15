-- AlterTable
ALTER TABLE "CompanyTest" ADD COLUMN     "level" TEXT NOT NULL DEFAULT 'BASIC';

-- AlterTable
ALTER TABLE "CompanyTestAttempt" ADD COLUMN     "captureConsentAt" TIMESTAMP(3),
ADD COLUMN     "holdEvidence" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "CompanyTestCapture" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT,
    "kind" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyTestCapture_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyTestExemption" (
    "testId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "grantedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyTestExemption_pkey" PRIMARY KEY ("testId","applicationId")
);

-- CreateTable
CREATE TABLE "CompanyInterviewer" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "driveId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyInterviewer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyInterviewAssignment" (
    "interviewId" TEXT NOT NULL,
    "interviewerId" TEXT NOT NULL,

    CONSTRAINT "CompanyInterviewAssignment_pkey" PRIMARY KEY ("interviewId","interviewerId")
);

-- CreateTable
CREATE TABLE "CompanyInterviewPlan" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "driveId" TEXT NOT NULL,
    "stageId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decisionNote" TEXT,
    "createdById" TEXT NOT NULL,
    "decidedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyInterviewPlan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CompanyTestCapture_storageKey_key" ON "CompanyTestCapture"("storageKey");

-- CreateIndex
CREATE INDEX "CompanyTestCapture_attemptId_at_idx" ON "CompanyTestCapture"("attemptId", "at");

-- CreateIndex
CREATE INDEX "CompanyTestCapture_at_idx" ON "CompanyTestCapture"("at");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyInterviewer_tokenHash_key" ON "CompanyInterviewer"("tokenHash");

-- CreateIndex
CREATE INDEX "CompanyInterviewer_driveId_idx" ON "CompanyInterviewer"("driveId");

-- CreateIndex
CREATE INDEX "CompanyInterviewAssignment_interviewerId_idx" ON "CompanyInterviewAssignment"("interviewerId");

-- CreateIndex
CREATE INDEX "CompanyInterviewPlan_driveId_status_idx" ON "CompanyInterviewPlan"("driveId", "status");

-- AddForeignKey
ALTER TABLE "CompanyTestCapture" ADD CONSTRAINT "CompanyTestCapture_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "CompanyTestAttempt"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyTestExemption" ADD CONSTRAINT "CompanyTestExemption_testId_fkey" FOREIGN KEY ("testId") REFERENCES "CompanyTest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyInterviewer" ADD CONSTRAINT "CompanyInterviewer_driveId_fkey" FOREIGN KEY ("driveId") REFERENCES "PlacementDrive"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyInterviewAssignment" ADD CONSTRAINT "CompanyInterviewAssignment_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyInterviewAssignment" ADD CONSTRAINT "CompanyInterviewAssignment_interviewerId_fkey" FOREIGN KEY ("interviewerId") REFERENCES "CompanyInterviewer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyInterviewPlan" ADD CONSTRAINT "CompanyInterviewPlan_driveId_fkey" FOREIGN KEY ("driveId") REFERENCES "PlacementDrive"("id") ON DELETE CASCADE ON UPDATE CASCADE;
