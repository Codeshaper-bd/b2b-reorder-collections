-- CreateTable
CREATE TABLE "ReminderPreference" (
    "shopId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "installationId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ReminderPreference_pkey" PRIMARY KEY ("shopId","locationId","installationId")
);

-- CreateTable
CREATE TABLE "ReorderReminder" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "installationId" TEXT NOT NULL,
    "cycleDay" VARCHAR(10) NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "anchorOrderId" TEXT NOT NULL,
    "anchorOrderedAt" TIMESTAMP(3) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "sandboxMessage" JSONB,

    CONSTRAINT "ReorderReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReorderReminder_shopId_locationId_installationId_state_dueA_idx" ON "ReorderReminder"("shopId", "locationId", "installationId", "state", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReorderReminder_shopId_locationId_installationId_cycleDay_key" ON "ReorderReminder"("shopId", "locationId", "installationId", "cycleDay");

-- AddForeignKey
ALTER TABLE "ReminderPreference" ADD CONSTRAINT "ReminderPreference_shopId_locationId_fkey" FOREIGN KEY ("shopId", "locationId") REFERENCES "CompanyLocation"("shopId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReorderReminder" ADD CONSTRAINT "ReorderReminder_shopId_locationId_installationId_fkey" FOREIGN KEY ("shopId", "locationId", "installationId") REFERENCES "ReminderPreference"("shopId", "locationId", "installationId") ON DELETE CASCADE ON UPDATE CASCADE;
