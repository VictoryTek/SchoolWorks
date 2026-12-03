-- CreateEnum
CREATE TYPE "TicketGroupType" AS ENUM ('CATEGORY', 'SUBMITTER', 'MANUAL');

-- AlterTable
ALTER TABLE "tickets" ADD COLUMN "groupId" TEXT;

-- CreateTable
CREATE TABLE "ticket_groups" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "groupType" "TicketGroupType" NOT NULL,
    "fiscalYear" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "officeLocationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "ticket_groups_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ticket_groups_createdById_idx" ON "ticket_groups"("createdById");

-- CreateIndex
CREATE INDEX "ticket_groups_officeLocationId_idx" ON "ticket_groups"("officeLocationId");

-- CreateIndex
CREATE INDEX "ticket_groups_fiscalYear_idx" ON "ticket_groups"("fiscalYear");

-- CreateIndex
CREATE INDEX "tickets_groupId_idx" ON "tickets"("groupId");

-- AddForeignKey
ALTER TABLE "ticket_groups" ADD CONSTRAINT "ticket_groups_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_groups" ADD CONSTRAINT "ticket_groups_officeLocationId_fkey" FOREIGN KEY ("officeLocationId") REFERENCES "office_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ticket_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;
