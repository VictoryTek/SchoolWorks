-- AlterTable
ALTER TABLE "ticket_input_requests" ADD COLUMN     "acknowledgedAt" TIMESTAMP(3),
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "declineReason" TEXT,
ADD COLUMN     "declinedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ticket_comments" ADD COLUMN     "isInputRequestResponse" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ticket_status_history" ADD COLUMN     "isInputRequestResponse" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ticket_priority_history" ADD COLUMN     "isInputRequestResponse" BOOLEAN NOT NULL DEFAULT false;

-- DropIndex
DROP INDEX "ticket_input_requests_requestedById_idx";

-- CreateIndex
CREATE INDEX "ticket_input_requests_requestedById_dismissedAt_idx" ON "ticket_input_requests"("requestedById", "dismissedAt");
