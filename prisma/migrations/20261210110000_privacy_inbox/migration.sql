CREATE TABLE "PrivacyEvent" (
  "dedupKey" TEXT NOT NULL,
  "observedGeneration" TEXT NOT NULL,
  "topic" TEXT NOT NULL,
  "shop" TEXT NOT NULL,
  "shopifyShopId" TEXT NOT NULL,
  "customerId" TEXT,
  "requestId" TEXT,
  "orderGids" TEXT[] NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("dedupKey", "observedGeneration")
);
CREATE INDEX "PrivacyEvent_shopifyShopId_receivedAt_idx" ON "PrivacyEvent"("shopifyShopId", "receivedAt");
