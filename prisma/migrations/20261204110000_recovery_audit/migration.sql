CREATE TABLE "RecoveryAudit" ("id" TEXT NOT NULL PRIMARY KEY, "shopId" TEXT NOT NULL, "digest" TEXT NOT NULL, "observedGeneration" TEXT NOT NULL, "actor" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX "RecoveryAudit_shopId_createdAt_idx" ON "RecoveryAudit"("shopId","createdAt");
