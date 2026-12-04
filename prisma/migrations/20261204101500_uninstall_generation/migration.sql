ALTER TABLE "UninstallEvent" ADD COLUMN "observedGeneration" TEXT NOT NULL DEFAULT 'unknown', ADD COLUMN "lastReceivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, ADD COLUMN "deliveries" INTEGER NOT NULL DEFAULT 1;
UPDATE "UninstallEvent" SET "observedGeneration" = COALESCE("installationId", 'unknown');
ALTER TABLE "UninstallEvent" DROP CONSTRAINT "UninstallEvent_pkey";
ALTER TABLE "UninstallEvent" ADD PRIMARY KEY ("shopId", "digest", "observedGeneration");
