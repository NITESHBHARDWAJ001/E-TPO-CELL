-- CreateTable
CREATE TABLE "CompanyDriveSetting" (
    "organizationId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyDriveSetting_pkey" PRIMARY KEY ("organizationId")
);

-- CreateTable
CREATE TABLE "DriveDelegation" (
    "driveId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "allowDirectUpdates" BOOLEAN NOT NULL DEFAULT false,
    "grantedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DriveDelegation_pkey" PRIMARY KEY ("driveId")
);

-- CreateTable
CREATE TABLE "DriveUpdate" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "driveId" TEXT NOT NULL,
    "stageId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'GENERAL',
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "authorKind" TEXT NOT NULL,
    "authorUserId" TEXT NOT NULL,
    "authorName" TEXT NOT NULL,
    "decidedById" TEXT,
    "decisionNote" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DriveUpdate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DriveUpdateRecipient" (
    "updateId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,

    CONSTRAINT "DriveUpdateRecipient_pkey" PRIMARY KEY ("updateId","membershipId")
);

-- CreateIndex
CREATE INDEX "DriveDelegation_organizationId_idx" ON "DriveDelegation"("organizationId");

-- CreateIndex
CREATE INDEX "DriveUpdate_driveId_status_idx" ON "DriveUpdate"("driveId", "status");

-- CreateIndex
CREATE INDEX "DriveUpdate_organizationId_createdAt_idx" ON "DriveUpdate"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "DriveUpdateRecipient_membershipId_idx" ON "DriveUpdateRecipient"("membershipId");

-- AddForeignKey
ALTER TABLE "CompanyDriveSetting" ADD CONSTRAINT "CompanyDriveSetting_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DriveDelegation" ADD CONSTRAINT "DriveDelegation_driveId_fkey" FOREIGN KEY ("driveId") REFERENCES "PlacementDrive"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DriveUpdate" ADD CONSTRAINT "DriveUpdate_driveId_fkey" FOREIGN KEY ("driveId") REFERENCES "PlacementDrive"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DriveUpdateRecipient" ADD CONSTRAINT "DriveUpdateRecipient_updateId_fkey" FOREIGN KEY ("updateId") REFERENCES "DriveUpdate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DriveUpdateRecipient" ADD CONSTRAINT "DriveUpdateRecipient_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "OrganizationMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;
