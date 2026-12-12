import type { Prisma, PrismaClient } from "@prisma/client";
import { cadenceCoverage, cadenceFromPaidOrders, MAX_LOCATION_ORDERS } from "./cadence.mjs";

export async function readLocationCadence(db: PrismaClient, shopId: string, locationId: string, scope: string, asOf: Date) {
  return db.$transaction(tx => readLocationCadenceSnapshot(tx, shopId, locationId, scope, asOf),
    { isolationLevel: "RepeatableRead" });
}

export async function readLocationCadenceSnapshot(tx: Prisma.TransactionClient, shopId: string, locationId: string, scope: string, asOf: Date) {
  if (!/^gid:\/\/shopify\/CompanyLocation\/\d+$/.test(locationId)) {
    throw new Response("Invalid location", { status: 400 });
  }
  const location = await tx.companyLocation.findUnique({
    where: { shopId_id: { shopId, id: locationId } },
    select: { id: true, name: true, company: { select: { id: true, name: true } } },
  });
  if (!location) return null;
  const unavailable = (status: string) => ({ location, status, coverage: null, cadence: null });
  const shop = await tx.shop.findUnique({ where: { id: shopId }, select: { installationId: true } });
  if (!shop?.installationId) return unavailable("coverage-unverified");
  const pending = await tx.uninstallEvent.findFirst({
    where: { shopId, processedDeliveries: { lt: tx.uninstallEvent.fields.deliveries } },
    select: { digest: true },
  });
  if (pending) return unavailable("coverage-unverified");
  const run = await tx.syncRun.findFirst({
    where: { shopId, installationId: shop.installationId, resource: "orders" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { status: true, updatedAt: true, orderHistoryAccess: true, orderHistoryCount: true,
      orderHistoryOldestAt: true, orderHistoryNewestAt: true, checkpoint: { select: { completed: true } } },
  });
  const coverage = cadenceCoverage(run, scope, asOf);
  if (coverage.status !== "ready") return unavailable(coverage.status);
  // A completed scan records published order count and observed bounds.
  // Suppress estimates if retained/stale/deleted rows no longer reconcile.
  const count = await tx.order.count({
    where: { shopId, orderedAt: { gte: coverage.oldest, lte: coverage.newest } },
  });
  if (count !== coverage.count) return unavailable("coverage-mismatch");
  const orders = await tx.order.findMany({
    where: { shopId, locationId, orderedAt: { gte: coverage.start, lte: coverage.newest },
      financialStatus: "PAID", total: { gt: 0 } },
    select: { orderedAt: true },
    orderBy: [{ orderedAt: "asc" }, { id: "asc" }],
    take: MAX_LOCATION_ORDERS + 1,
  });
  if (orders.length > MAX_LOCATION_ORDERS) return unavailable("history-limit");
  return {
    location, status: "ready", coverage: { access: coverage.access, start: coverage.start!.toISOString(),
      end: coverage.newest!.toISOString(), scannedAt: coverage.scannedAt!.toISOString() },
    cadence: cadenceFromPaidOrders(orders.map(order => order.orderedAt), asOf, coverage.access),
  };
}
