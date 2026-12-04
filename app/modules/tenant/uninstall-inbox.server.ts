import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// Raw body must already have passed official Shopify HMAC validation.
// An uninstall payload does not prove which installation generation was removed.
export async function recordUninstall(db: PrismaClient, shop: string, topic: string, raw: string) {
  if (topic !== "APP_UNINSTALLED") throw new Response("Invalid topic", { status: 400 });
  // Preserve numeric identifiers exactly; refuse unsafe JSON numbers.
  const payload = JSON.parse(raw);
  const id = payload.id;
  if (!Number.isSafeInteger(id) || id <= 0 ||
      (payload.myshopify_domain != null && payload.myshopify_domain !== shop)) {
    throw new Response("Invalid signed identity", { status: 403 });
  }
  const tenant = await db.shop.findUnique({ where: { domain: shop },
    select: { id: true, shopifyShopId: true, installationId: true } });
  if (!tenant || tenant.shopifyShopId !== "gid://shopify/Shop/" + id) {
    throw new Response("Unbound signed identity", { status: 403 });
  }
  const digest = createHash("sha256").update(raw).digest("hex");
  await db.uninstallEvent.createMany({ data: [{shopId: tenant.id, digest, installationId: tenant.installationId}], skipDuplicates: true });
  // Fail safe: queue reconciliation only. No credential deletion using unsigned
  // delivery headers or a guessed installation generation.
}
