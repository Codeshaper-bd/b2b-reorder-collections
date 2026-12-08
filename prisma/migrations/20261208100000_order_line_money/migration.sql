ALTER TABLE "OrderItem"
  ADD COLUMN "originalUnitPrice" DECIMAL(30, 12),
  ADD COLUMN "discountedTotal" DECIMAL(30, 12),
  ADD COLUMN "currency" VARCHAR(3);
