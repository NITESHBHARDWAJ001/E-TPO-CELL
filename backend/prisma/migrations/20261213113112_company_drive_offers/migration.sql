-- CreateTable
CREATE TABLE "CompanyOfferProposal" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "driveId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "ctcLpa" DOUBLE PRECISION,
    "stipendMonthly" INTEGER,
    "location" TEXT,
    "joiningDate" TIMESTAMP(3),
    "letterFileId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decisionNote" TEXT,
    "createdById" TEXT NOT NULL,
    "decidedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyOfferProposal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CompanyOfferProposal_driveId_status_idx" ON "CompanyOfferProposal"("driveId", "status");

-- CreateIndex
CREATE INDEX "CompanyOfferProposal_applicationId_idx" ON "CompanyOfferProposal"("applicationId");

-- AddForeignKey
ALTER TABLE "CompanyOfferProposal" ADD CONSTRAINT "CompanyOfferProposal_driveId_fkey" FOREIGN KEY ("driveId") REFERENCES "PlacementDrive"("id") ON DELETE CASCADE ON UPDATE CASCADE;
