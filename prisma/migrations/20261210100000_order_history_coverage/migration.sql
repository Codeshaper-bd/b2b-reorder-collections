ALTER TABLE "SyncRun" ADD COLUMN "orderHistoryAccess" TEXT,
ADD COLUMN "orderHistoryOldestAt" TIMESTAMP(3),
ADD COLUMN "orderHistoryNewestAt" TIMESTAMP(3),
ADD COLUMN "orderHistoryCount" INTEGER NOT NULL DEFAULT 0;
