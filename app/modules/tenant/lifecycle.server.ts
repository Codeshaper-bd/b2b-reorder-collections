import type { PrismaClient } from "@prisma/client";

function validateShop(shop: string) {
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) {
    throw new Response("Invalid shop", { status: 403 });
  }
}

// Called only after official admin authentication succeeds.
export async function provisionWorkspace(db: PrismaClient, shop: string) {
  validateShop(shop);
  return db.shop.upsert({
    where: { domain: shop },
    create: { id: shop, domain: shop },
    update: {},
    select: { id: true },
  });
}

// Called only after Shopify webhook HMAC verification.
// Do not delete merchant data here; privacy retention/redaction is a separate gate.
export async function uninstallWorkspace(db: PrismaClient, shop: string, triggeredAt: Date) {
  validateShop(shop);
  if (!Number.isFinite(triggeredAt.getTime()) || triggeredAt.getTime() > Date.now()) {
    throw new Response("Invalid webhook timestamp", { status: 400 });
  }
  // Atomic cutoff: preserve sessions written after the uninstall event.
  await db.session.deleteMany({ where: { shop, updatedAt: { lte: triggeredAt } } });
}
