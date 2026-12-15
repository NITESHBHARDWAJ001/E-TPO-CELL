-- CreateTable
CREATE TABLE "CompanyTest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "driveId" TEXT NOT NULL,
    "stageId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "instructions" TEXT,
    "durationMinutes" INTEGER NOT NULL,
    "opensAt" TIMESTAMP(3) NOT NULL,
    "closesAt" TIMESTAMP(3) NOT NULL,
    "questions" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "decisionNote" TEXT,
    "decidedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyTest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyTestAttempt" (
    "id" TEXT NOT NULL,
    "testId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',
    "sessionKey" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deadlineAt" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "paper" JSONB NOT NULL,
    "score" DOUBLE PRECISION,
    "maxScore" DOUBLE PRECISION,
    "percent" DOUBLE PRECISION,

    CONSTRAINT "CompanyTestAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyTestAnswer" (
    "attemptId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "response" JSONB NOT NULL,

    CONSTRAINT "CompanyTestAnswer_pkey" PRIMARY KEY ("attemptId","questionId")
);

-- CreateTable
CREATE TABLE "CompanyTestEvent" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyTestEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CompanyTest_stageId_key" ON "CompanyTest"("stageId");

-- CreateIndex
CREATE INDEX "CompanyTest_driveId_idx" ON "CompanyTest"("driveId");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyTestAttempt_testId_applicationId_key" ON "CompanyTestAttempt"("testId", "applicationId");

-- CreateIndex
CREATE INDEX "CompanyTestEvent_attemptId_at_idx" ON "CompanyTestEvent"("attemptId", "at");

-- AddForeignKey
ALTER TABLE "CompanyTest" ADD CONSTRAINT "CompanyTest_driveId_fkey" FOREIGN KEY ("driveId") REFERENCES "PlacementDrive"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyTestAttempt" ADD CONSTRAINT "CompanyTestAttempt_testId_fkey" FOREIGN KEY ("testId") REFERENCES "CompanyTest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyTestAttempt" ADD CONSTRAINT "CompanyTestAttempt_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "DriveApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyTestAnswer" ADD CONSTRAINT "CompanyTestAnswer_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "CompanyTestAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyTestEvent" ADD CONSTRAINT "CompanyTestEvent_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "CompanyTestAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;
