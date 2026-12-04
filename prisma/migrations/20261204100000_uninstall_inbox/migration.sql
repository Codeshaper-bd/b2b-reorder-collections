ALTER TABLE "Shop" ADD COLUMN "shopifyShopId" TEXT, ADD COLUMN "installationId" TEXT;
CREATE UNIQUE INDEX "Shop_shopifyShopId_key" ON "Shop"("shopifyShopId");
CREATE TABLE "UninstallEvent" ("shopId" TEXT NOT NULL, "digest" TEXT NOT NULL, "installationId" TEXT, "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY ("shopId","digest"), FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE);
