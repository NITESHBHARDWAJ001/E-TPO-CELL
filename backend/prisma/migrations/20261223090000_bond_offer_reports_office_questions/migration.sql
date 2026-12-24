-- AlterTable
ALTER TABLE "CompanyOfferProposal" ADD COLUMN     "bondAmount" INTEGER,
ADD COLUMN     "bondDocuments" TEXT,
ADD COLUMN     "bondMonths" INTEGER,
ADD COLUMN     "bondNote" TEXT;

-- AlterTable
ALTER TABLE "Offer" ADD COLUMN     "bondAmount" INTEGER,
ADD COLUMN     "bondDocuments" TEXT,
ADD COLUMN     "bondMonths" INTEGER,
ADD COLUMN     "bondNote" TEXT;

-- AlterTable
ALTER TABLE "PlacementDrive" ADD COLUMN     "bondAmount" INTEGER,
ADD COLUMN     "bondDocuments" TEXT,
ADD COLUMN     "bondMonths" INTEGER,
ADD COLUMN     "bondNote" TEXT;

-- CreateTable
CREATE TABLE "OfferReport" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "companyName" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'JOB',
    "ctcLpa" DOUBLE PRECISION,
    "stipendMonthly" INTEGER,
    "location" TEXT,
    "joiningDate" TIMESTAMP(3),
    "bondMonths" INTEGER,
    "bondAmount" INTEGER,
    "bondDocuments" TEXT,
    "bondNote" TEXT,
    "letterFileId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'NEEDS_LETTER',
    "reviewNote" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "offerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfferReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeQuestion" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "driveId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'WAITING',
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedQuestion" TEXT,
    "publishedAnswer" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OfficeQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeQuestionMessage" (
    "id" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "authorUserId" TEXT NOT NULL,
    "fromOffice" BOOLEAN NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OfficeQuestionMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OfferReport_letterFileId_key" ON "OfferReport"("letterFileId");

-- CreateIndex
CREATE INDEX "OfferReport_organizationId_status_createdAt_idx" ON "OfferReport"("organizationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "OfferReport_membershipId_idx" ON "OfferReport"("membershipId");

-- CreateIndex
CREATE INDEX "OfficeQuestion_organizationId_status_lastMessageAt_idx" ON "OfficeQuestion"("organizationId", "status", "lastMessageAt");

-- CreateIndex
CREATE INDEX "OfficeQuestion_organizationId_driveId_publishedAt_idx" ON "OfficeQuestion"("organizationId", "driveId", "publishedAt");

-- CreateIndex
CREATE INDEX "OfficeQuestion_membershipId_idx" ON "OfficeQuestion"("membershipId");

-- CreateIndex
CREATE INDEX "OfficeQuestionMessage_questionId_createdAt_idx" ON "OfficeQuestionMessage"("questionId", "createdAt");

-- AddForeignKey
ALTER TABLE "OfferReport" ADD CONSTRAINT "OfferReport_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfferReport" ADD CONSTRAINT "OfferReport_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "OrganizationMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfficeQuestion" ADD CONSTRAINT "OfficeQuestion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfficeQuestion" ADD CONSTRAINT "OfficeQuestion_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "OrganizationMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfficeQuestion" ADD CONSTRAINT "OfficeQuestion_driveId_fkey" FOREIGN KEY ("driveId") REFERENCES "PlacementDrive"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfficeQuestionMessage" ADD CONSTRAINT "OfficeQuestionMessage_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "OfficeQuestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

