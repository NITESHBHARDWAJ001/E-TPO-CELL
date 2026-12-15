-- CreateTable
CREATE TABLE "CompanyVisit" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "driveId" TEXT,
    "requestedById" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "preferred" JSONB NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "visitors" INTEGER NOT NULL,
    "needs" TEXT,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "startsAt" TIMESTAMP(3),
    "venue" TEXT,
    "note" TEXT,
    "decidedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyVisit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CompanyVisit_organizationId_status_startsAt_idx" ON "CompanyVisit"("organizationId", "status", "startsAt");

-- CreateIndex
CREATE INDEX "CompanyVisit_companyId_idx" ON "CompanyVisit"("companyId");

-- AddForeignKey
ALTER TABLE "CompanyVisit" ADD CONSTRAINT "CompanyVisit_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyVisit" ADD CONSTRAINT "CompanyVisit_driveId_fkey" FOREIGN KEY ("driveId") REFERENCES "PlacementDrive"("id") ON DELETE SET NULL ON UPDATE CASCADE;
