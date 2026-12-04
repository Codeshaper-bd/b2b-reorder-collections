-- Additive candidate; requires migration review before use.
CREATE TYPE "SyncStatus" AS ENUM ('queued','running','retry_wait','completed','exhausted','cancelled','blocked');
CREATE TABLE "SyncRun" (
  "shopId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "installationId" TEXT NOT NULL,
  "resource" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "queryVersion" TEXT NOT NULL,
  "windowKey" TEXT NOT NULL,
  "status" "SyncStatus" NOT NULL DEFAULT 'queued',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "leaseId" TEXT,
  "leaseUntil" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "pageCount" INTEGER NOT NULL DEFAULT 0,
  "safeErrorCode" TEXT,
  CONSTRAINT "SyncRun_pkey" PRIMARY KEY ("shopId","id"),
  CONSTRAINT "SyncRun_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SyncRun_attempts_check" CHECK ("attempts" BETWEEN 0 AND 5),
  CONSTRAINT "SyncRun_pageCount_check" CHECK ("pageCount" BETWEEN 0 AND 1000),
  CONSTRAINT "SyncRun_lease_check" CHECK (("status" = 'running' AND "leaseId" IS NOT NULL AND "leaseUntil" IS NOT NULL) OR ("status" <> 'running' AND "leaseId" IS NULL AND "leaseUntil" IS NULL))
);
CREATE UNIQUE INDEX "SyncRun_shopId_installationId_resource_idempotencyKey_key" ON "SyncRun"("shopId","installationId","resource","idempotencyKey");
CREATE INDEX "SyncRun_shopId_status_nextAttemptAt_idx" ON "SyncRun"("shopId","status","nextAttemptAt");
-- One active lease per tenant even if an application caller forgets the shop lock.
CREATE UNIQUE INDEX "SyncRun_one_running_per_shop" ON "SyncRun"("shopId") WHERE "status" = 'running';
CREATE TABLE "SyncCheckpoint" (
  "shopId" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "cursor" VARCHAR(1024),
  "seenCursors" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "completed" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "SyncCheckpoint_pkey" PRIMARY KEY ("shopId","runId"),
  CONSTRAINT "SyncCheckpoint_run_fkey" FOREIGN KEY ("shopId","runId") REFERENCES "SyncRun"("shopId","id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "SyncThrottle" (
  "shopId" TEXT NOT NULL,
  "nextEligibleAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SyncThrottle_pkey" PRIMARY KEY ("shopId"),
  CONSTRAINT "SyncThrottle_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
