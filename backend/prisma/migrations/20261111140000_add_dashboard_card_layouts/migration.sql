-- CreateTable
CREATE TABLE "dashboard_card_layouts" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cardId" VARCHAR(40) NOT NULL,
    "position" INTEGER NOT NULL,
    "colSpan" INTEGER NOT NULL,
    "rowSpan" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dashboard_card_layouts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "dashboard_card_layouts_userId_idx" ON "dashboard_card_layouts"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "dashboard_card_layouts_userId_cardId_key" ON "dashboard_card_layouts"("userId", "cardId");

-- AddForeignKey
ALTER TABLE "dashboard_card_layouts" ADD CONSTRAINT "dashboard_card_layouts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
