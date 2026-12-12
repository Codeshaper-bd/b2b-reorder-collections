CREATE TABLE "PaymentReminderCapture" (
  "shopId" TEXT NOT NULL,
  "installationId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "scheduleId" TEXT NOT NULL,
  "phase" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "capturedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PaymentReminderCapture_pkey" PRIMARY KEY ("shopId", "orderId", "installationId", "scheduleId", "phase"),
  CONSTRAINT "PaymentReminderCapture_shopId_orderId_fkey" FOREIGN KEY ("shopId", "orderId") REFERENCES "Order"("shopId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
