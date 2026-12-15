-- CreateTable
CREATE TABLE "CompanyDriveGroup" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyDriveGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyDriveGroupMember" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "recruiterId" TEXT NOT NULL,
    "driveId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyDriveGroupMember_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CompanyDriveGroup_userId_idx" ON "CompanyDriveGroup"("userId");

-- CreateIndex
CREATE INDEX "CompanyDriveGroupMember_driveId_idx" ON "CompanyDriveGroupMember"("driveId");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyDriveGroupMember_groupId_driveId_key" ON "CompanyDriveGroupMember"("groupId", "driveId");

-- AddForeignKey
ALTER TABLE "CompanyDriveGroup" ADD CONSTRAINT "CompanyDriveGroup_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyDriveGroupMember" ADD CONSTRAINT "CompanyDriveGroupMember_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "CompanyDriveGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyDriveGroupMember" ADD CONSTRAINT "CompanyDriveGroupMember_driveId_fkey" FOREIGN KEY ("driveId") REFERENCES "PlacementDrive"("id") ON DELETE CASCADE ON UPDATE CASCADE;
