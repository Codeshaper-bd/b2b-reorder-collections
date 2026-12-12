ALTER TABLE "PaymentSchedule"
ADD COLUMN "balanceDue" DECIMAL(20,4),
ADD COLUMN "verifiedAt" TIMESTAMP(3),
ADD COLUMN "verifiedInstallationId" TEXT;

ALTER TABLE "Order" ADD COLUMN "schedulesVerifiedAt" TIMESTAMP(3);
