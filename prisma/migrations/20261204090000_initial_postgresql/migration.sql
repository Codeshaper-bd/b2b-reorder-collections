CREATE TABLE "Session" (
"id" TEXT PRIMARY KEY, "shop" TEXT NOT NULL, "state" TEXT NOT NULL,
"isOnline" BOOLEAN NOT NULL DEFAULT false, "scope" TEXT, "expires" TIMESTAMP(3),
"accessToken" TEXT NOT NULL, "userId" BIGINT, "firstName" TEXT, "lastName" TEXT,
"email" TEXT, "accountOwner" BOOLEAN NOT NULL DEFAULT false, "locale" TEXT,
"collaborator" BOOLEAN DEFAULT false, "emailVerified" BOOLEAN DEFAULT false,
"refreshToken" TEXT, "refreshTokenExpires" TIMESTAMP(3));
CREATE TABLE "Shop" ("id" TEXT PRIMARY KEY, "domain" TEXT NOT NULL UNIQUE, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE "Company" ("shopId" TEXT NOT NULL REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE, "id" TEXT NOT NULL, "name" TEXT NOT NULL, PRIMARY KEY("shopId","id"));
CREATE TABLE "CompanyLocation" ("shopId" TEXT NOT NULL, "id" TEXT NOT NULL, "companyId" TEXT NOT NULL, "name" TEXT NOT NULL, PRIMARY KEY("shopId","id"), FOREIGN KEY("shopId","companyId") REFERENCES "Company"("shopId","id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE INDEX "CompanyLocation_shopId_companyId_idx" ON "CompanyLocation"("shopId","companyId");
CREATE TABLE "Product" ("shopId" TEXT NOT NULL REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE, "id" TEXT NOT NULL, "title" TEXT NOT NULL, PRIMARY KEY("shopId","id"));
CREATE TABLE "ProductVariant" ("shopId" TEXT NOT NULL, "id" TEXT NOT NULL, "productId" TEXT NOT NULL, "sku" TEXT, PRIMARY KEY("shopId","id"), FOREIGN KEY("shopId","productId") REFERENCES "Product"("shopId","id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE INDEX "ProductVariant_shopId_sku_idx" ON "ProductVariant"("shopId","sku");
CREATE TABLE "Order" ("shopId" TEXT NOT NULL, "id" TEXT NOT NULL, "locationId" TEXT NOT NULL, "name" TEXT NOT NULL, "orderedAt" TIMESTAMP(3) NOT NULL, "financialStatus" TEXT NOT NULL, "currency" VARCHAR(3) NOT NULL, "total" DECIMAL(20,4) NOT NULL, "outstanding" DECIMAL(20,4) NOT NULL, PRIMARY KEY("shopId","id"), FOREIGN KEY("shopId","locationId") REFERENCES "CompanyLocation"("shopId","id") ON DELETE RESTRICT ON UPDATE CASCADE);
CREATE INDEX "Order_shopId_orderedAt_idx" ON "Order"("shopId","orderedAt");
CREATE INDEX "Order_shopId_locationId_idx" ON "Order"("shopId","locationId");
CREATE TABLE "OrderItem" ("shopId" TEXT NOT NULL, "id" TEXT NOT NULL, "orderId" TEXT NOT NULL, "variantId" TEXT, "sku" TEXT, "quantity" INTEGER NOT NULL, PRIMARY KEY("shopId","id"), FOREIGN KEY("shopId","orderId") REFERENCES "Order"("shopId","id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE INDEX "OrderItem_shopId_orderId_idx" ON "OrderItem"("shopId","orderId");
CREATE TABLE "PaymentSchedule" ("shopId" TEXT NOT NULL, "id" TEXT NOT NULL, "orderId" TEXT NOT NULL, "dueAt" TIMESTAMP(3), "completedAt" TIMESTAMP(3), "amount" DECIMAL(20,4) NOT NULL, "currency" VARCHAR(3) NOT NULL, PRIMARY KEY("shopId","id"), FOREIGN KEY("shopId","orderId") REFERENCES "Order"("shopId","id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE INDEX "PaymentSchedule_shopId_dueAt_idx" ON "PaymentSchedule"("shopId","dueAt");
