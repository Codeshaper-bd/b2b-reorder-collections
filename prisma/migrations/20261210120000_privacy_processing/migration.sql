ALTER TABLE "PrivacyEvent" ADD COLUMN "processedAt" TIMESTAMP(3);
CREATE TABLE "RedactedOrder" (
  "shopId" TEXT NOT NULL,
  "digest" TEXT NOT NULL,
  CONSTRAINT "RedactedOrder_pkey" PRIMARY KEY ("shopId", "digest"),
  CONSTRAINT "RedactedOrder_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
