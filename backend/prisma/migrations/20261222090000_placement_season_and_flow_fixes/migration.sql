-- AlterTable
ALTER TABLE "AlumniProfile" ADD COLUMN     "confirmedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "DriveApplication" ADD COLUMN     "closedNote" TEXT,
ADD COLUMN     "closedReason" TEXT;

-- AlterTable
ALTER TABLE "Offer" ADD COLUMN     "closedReason" TEXT,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'JOB',
ADD COLUMN     "replyBy" TIMESTAMP(3),
ADD COLUMN     "verifyCode" TEXT;

-- AlterTable
ALTER TABLE "PlacementDrive" ADD COLUMN     "seasonId" TEXT;

-- AlterTable
ALTER TABLE "PlacementPolicy" ADD COLUMN     "acceptRule" TEXT NOT NULL DEFAULT 'NONE',
ADD COLUMN     "offerReplyDays" INTEGER,
ADD COLUMN     "upgradeMinCtcLpa" DOUBLE PRECISION,
ADD COLUMN     "upgradeMinPercent" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "StageResult" ADD COLUMN     "correctedAt" TIMESTAMP(3),
ADD COLUMN     "correctionNote" TEXT;

-- AlterTable
ALTER TABLE "StudentProfile" ADD COLUMN     "careerPath" TEXT NOT NULL DEFAULT 'SEEKING',
ADD COLUMN     "careerPathAt" TIMESTAMP(3),
ADD COLUMN     "careerPathDetail" TEXT,
ADD COLUMN     "marksLockedAt" TIMESTAMP(3),
ADD COLUMN     "officialActiveBacklogs" INTEGER,
ADD COLUMN     "officialTotalBacklogs" INTEGER,
ADD COLUMN     "placementBlockReason" TEXT,
ADD COLUMN     "placementBlockedAt" TIMESTAMP(3),
ADD COLUMN     "placementBlockedUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "recoveryCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "totpEnabledAt" TIMESTAMP(3),
ADD COLUMN     "totpLastStep" INTEGER,
ADD COLUMN     "totpSecretEnc" TEXT;

-- CreateTable
CREATE TABLE "PlacementSeason" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "graduationYears" INTEGER[],
    "startsOn" TIMESTAMP(3),
    "endsOn" TIMESTAMP(3),
    "isCurrent" BOOLEAN NOT NULL DEFAULT false,
    "closedAt" TIMESTAMP(3),
    "finalFigures" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlacementSeason_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DriveDayEntry" (
    "id" TEXT NOT NULL,
    "stageId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'WAITING',
    "room" TEXT,
    "arrivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "calledAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "doneAt" TIMESTAMP(3),

    CONSTRAINT "DriveDayEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InterviewExperience" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "rounds" JSONB NOT NULL,
    "outcome" TEXT NOT NULL,
    "difficulty" INTEGER NOT NULL,
    "advice" TEXT,
    "anonymous" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewNote" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InterviewExperience_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ErrorEvent" (
    "id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "stack" TEXT,
    "route" TEXT,
    "count" INTEGER NOT NULL DEFAULT 1,
    "firstAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "alertedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "ErrorEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlacementSeason_organizationId_name_key" ON "PlacementSeason"("organizationId", "name");

-- CreateIndex
CREATE INDEX "DriveDayEntry_stageId_state_arrivedAt_idx" ON "DriveDayEntry"("stageId", "state", "arrivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "DriveDayEntry_stageId_applicationId_key" ON "DriveDayEntry"("stageId", "applicationId");

-- CreateIndex
CREATE INDEX "InterviewExperience_organizationId_status_companyId_idx" ON "InterviewExperience"("organizationId", "status", "companyId");

-- CreateIndex
CREATE INDEX "InterviewExperience_membershipId_idx" ON "InterviewExperience"("membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "ErrorEvent_fingerprint_key" ON "ErrorEvent"("fingerprint");

-- CreateIndex
CREATE INDEX "ErrorEvent_resolvedAt_lastAt_idx" ON "ErrorEvent"("resolvedAt", "lastAt");

-- CreateIndex
CREATE UNIQUE INDEX "Offer_verifyCode_key" ON "Offer"("verifyCode");

-- AddForeignKey
ALTER TABLE "PlacementDrive" ADD CONSTRAINT "PlacementDrive_seasonId_fkey" FOREIGN KEY ("seasonId") REFERENCES "PlacementSeason"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlacementSeason" ADD CONSTRAINT "PlacementSeason_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DriveDayEntry" ADD CONSTRAINT "DriveDayEntry_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "RecruitmentStage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DriveDayEntry" ADD CONSTRAINT "DriveDayEntry_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "DriveApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterviewExperience" ADD CONSTRAINT "InterviewExperience_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterviewExperience" ADD CONSTRAINT "InterviewExperience_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "OrganizationMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterviewExperience" ADD CONSTRAINT "InterviewExperience_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Existing offers from internship drives, or with only a stipend, were internships all along.
UPDATE "Offer" o SET "kind" = 'INTERNSHIP'
FROM "PlacementDrive" d
WHERE o."driveId" = d."id" AND (d."employmentType" = 'INTERNSHIP' OR (d."employmentType" = 'INTERNSHIP_PPO' AND o."ctcLpa" IS NULL));
UPDATE "Offer" SET "kind" = 'INTERNSHIP' WHERE "driveId" IS NULL AND "ctcLpa" IS NULL AND "stipendMonthly" IS NOT NULL;
