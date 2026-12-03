-- CreateTable
CREATE TABLE "charger_replacements" (
    "id" TEXT NOT NULL,
    "chargerAssignmentId" TEXT NOT NULL,
    "oldChargerId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "replacedBy" TEXT NOT NULL,
    "replacedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "charger_replacements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "charger_replacements_chargerAssignmentId_idx" ON "charger_replacements"("chargerAssignmentId");

-- CreateIndex
CREATE INDEX "charger_replacements_oldChargerId_idx" ON "charger_replacements"("oldChargerId");

-- AddForeignKey
ALTER TABLE "charger_replacements" ADD CONSTRAINT "charger_replacements_chargerAssignmentId_fkey" FOREIGN KEY ("chargerAssignmentId") REFERENCES "charger_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charger_replacements" ADD CONSTRAINT "charger_replacements_oldChargerId_fkey" FOREIGN KEY ("oldChargerId") REFERENCES "chargers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charger_replacements" ADD CONSTRAINT "charger_replacements_replacedBy_fkey" FOREIGN KEY ("replacedBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
