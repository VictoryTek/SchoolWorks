-- CreateEnum
CREATE TYPE "TodoPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "TodoLinkType" AS ENUM ('WORK_ORDER', 'PURCHASE_ORDER', 'FIELD_TRIP', 'TRANSPORTATION_REQUEST', 'INCIDENT');

-- CreateTable
CREATE TABLE "todo_items" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "notes" TEXT,
    "priority" "TodoPriority" NOT NULL DEFAULT 'MEDIUM',
    "color" VARCHAR(20),
    "isPinned" BOOLEAN NOT NULL DEFAULT false,
    "dueDate" DATE,
    "snoozedUntil" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "remindedAt" TIMESTAMP(3),
    "linkType" "TodoLinkType",
    "linkId" TEXT,
    "linkLabel" VARCHAR(200),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "todo_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "todo_items_userId_completedAt_idx" ON "todo_items"("userId", "completedAt");

-- CreateIndex
CREATE INDEX "todo_items_linkType_linkId_idx" ON "todo_items"("linkType", "linkId");

-- AddForeignKey
ALTER TABLE "todo_items" ADD CONSTRAINT "todo_items_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
