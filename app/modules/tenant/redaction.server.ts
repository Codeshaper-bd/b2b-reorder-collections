import { createHash } from "node:crypto";
import { Prisma, type PrivacyEvent, type PrismaClient } from "@prisma/client";

export function orderRedactionDigest(shopId: string, orderId: string) {
  return createHash("sha256").update(JSON.stringify([shopId, orderId])).digest("hex");
}

type Key = { dedupKey: string; observedGeneration: string };
type Operator = (shopifyShopId: string, topic: string, generation: string) => Promise<string | null>;

async function withPrivacyEvent<T>(
  db: PrismaClient, key: Key, authorize: Operator, operation: (tx: Prisma.TransactionClient, event: PrivacyEvent, shop: {id: string; installationId: string | null} | null) => Promise<T>,
) {
  const where = { dedupKey_observedGeneration: key };
  const initial = await db.privacyEvent.findUnique({ where });
  if (!initial) throw new Response("Privacy event not found", { status: 404 });
  const actor = await authorize(initial.shopifyShopId, initial.topic, initial.observedGeneration);
  if (!actor?.trim()) throw new Response("Privacy operation forbidden", { status: 403 });
  return db.$transaction(async tx => {
    // Share the shop lock with order writes and uninstall reconciliation.
    const [shop] = await tx.$queryRaw<{id: string; shopifyShopId: string | null; installationId: string | null}[]>`SELECT "id", "shopifyShopId", "installationId" FROM "Shop" WHERE "domain" = ${initial.shop} FOR UPDATE`;
    if (shop && (shop.shopifyShopId !== initial.shopifyShopId || shop.installationId !== initial.observedGeneration))
      throw new Response("Installation changed", { status: 409 });
    const event = await tx.privacyEvent.findUnique({ where });
    if (!event) throw new Response("Privacy event not found", { status: 404 });
    return operation(tx, event, shop ?? null);
  });
}

// A trusted operator must authorize the signed request. No public deletion
// route or scheduler is enabled by this module.
export function redactPrivacyEvent(db: PrismaClient, key: Key, authorize: Operator) {
  return withPrivacyEvent(db, key, authorize, async (tx, event, shop) => {
    if (event.processedAt) return "already-processed";
    if (event.topic === "CUSTOMERS_REDACT") {
      if (shop) {
        await tx.redactedOrder.createMany({ data: event.orderGids.map(orderId => ({
          shopId: shop.id, digest: orderRedactionDigest(shop.id, orderId),
        })), skipDuplicates: true });
        // Clear staged order snapshots and fence outstanding order workers.
        await tx.syncRun.updateMany({ where: { shopId: shop.id, resource: "orders",
          status: { in: ["queued", "running", "retry_wait", "blocked", "exhausted"] } },
          data: { status: "cancelled", leaseId: null, leaseUntil: null, safeErrorCode: "privacy-redaction" } });
        await tx.syncCheckpoint.updateMany({ where: { shopId: shop.id, run: { resource: "orders" } },
          data: { orderWork: Prisma.DbNull, cursor: null, seenCursors: [] } });
        await tx.order.deleteMany({ where: { shopId: shop.id, id: { in: event.orderGids } } });
      }
      const related = await tx.privacyEvent.findMany({
        where: { shopifyShopId: event.shopifyShopId, shop: event.shop,
          OR: [
            ...(event.customerId ? [{ customerId: event.customerId }] : []),
            { orderGids: { hasSome: event.orderGids } },
          ] },
        select: { dedupKey: true, observedGeneration: true, customerId: true, orderGids: true },
      });
      const removedOrders = new Set(event.orderGids);
      for (const row of related) {
        if (row.dedupKey === key.dedupKey && row.observedGeneration === key.observedGeneration) continue;
        await tx.privacyEvent.update({
          where: { dedupKey_observedGeneration: { dedupKey: row.dedupKey, observedGeneration: row.observedGeneration } },
          data: { customerId: row.customerId === event.customerId ? null : row.customerId,
            orderGids: row.orderGids.filter(id => !removedOrders.has(id)) },
        });
      }
      await tx.privacyEvent.update({ where: { dedupKey_observedGeneration: key },
        data: { processedAt: new Date(), customerId: null, orderGids: [] } });
      return "customer-redacted";
    }
    if (event.topic !== "SHOP_REDACT") throw new Response("Invalid privacy operation", { status: 400 });
    // A delayed shop/redact can follow reinstallation. Never infer that an
    // existing credential belongs to the old installation. Defer for review.
    if (await tx.session.count({ where: { shop: event.shop } }))
      throw new Response("Shop has retained credentials", { status: 409 });
    if (shop) {
      await tx.order.deleteMany({ where: { shopId: shop.id } });
      await tx.recoveryAudit.deleteMany({ where: { shopId: shop.id } });
      await tx.shop.delete({ where: { id: shop.id } });
    }
    // Shop erasure also removes privacy request identifiers. Replayed events
    // for an absent shop are harmless and must be reviewed again after reinstall.
    await tx.privacyEvent.deleteMany({ where: { shopifyShopId: event.shopifyShopId, shop: event.shop } });
    return "shop-redacted";
  });
}

// Prepare data for verified merchant delivery. The request remains open until
// a trusted operator confirms that delivery actually occurred.
export function preparePrivacyDataRequest(db: PrismaClient, key: Key, authorize: Operator) {
  return withPrivacyEvent(db, key, authorize, async (tx, event, shop) => {
    if (event.topic !== "CUSTOMERS_DATA_REQUEST" || event.processedAt)
      throw new Response("Request unavailable", { status: 409 });
    const orders = shop ? await tx.order.findMany({
      where: { shopId: shop.id, id: { in: event.orderGids } },
      include: { items: true, schedules: true },
    }) : [];
    return { requestId: event.requestId, customerId: event.customerId, orders };
  });
}

export function confirmPrivacyDataDelivery(db: PrismaClient, key: Key, authorize: Operator) {
  return withPrivacyEvent(db, key, authorize, async (tx, event) => {
    if (event.topic !== "CUSTOMERS_DATA_REQUEST") throw new Response("Invalid privacy operation", { status: 400 });
    if (event.processedAt) return "already-processed";
    await tx.privacyEvent.update({ where: { dedupKey_observedGeneration: key },
      data: { processedAt: new Date(), customerId: null, orderGids: [], requestId: null } });
    return "delivered";
  });
}
