import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// Raw body must already have passed official Shopify HMAC validation.
// An uninstall payload does not prove which installation generation was removed.
export async function recordUninstall(db: PrismaClient, shop: string, topic: string, raw: string) {
  if (topic !== "APP_UNINSTALLED") throw new Response("Invalid topic", { status: 400 });
  // Preserve numeric identifiers exactly; refuse unsafe JSON numbers.
  let payload;
  try { payload = JSON.parse(raw); } catch { throw new Response("Invalid JSON", { status: 400 }); }
  if (!payload || typeof payload !== "object") throw new Response("Invalid payload", { status: 400 });
  const id = payload.id;
  if (!Number.isSafeInteger(id) || id <= 0 ||
      (payload.myshopify_domain != null && payload.myshopify_domain !== shop)) {
    throw new Response("Invalid signed identity", { status: 403 });
  }
  const digest = createHash("sha256").update(raw).digest("hex");
  await db.$transaction(async tx => {
    // Share the shop lock with sync commits and reconciliation completion.
    const [tenant] = await tx.$queryRaw<{id:string;shopifyShopId:string|null;installationId:string|null}[]>`SELECT "id", "shopifyShopId", "installationId" FROM "Shop" WHERE "domain" = ${shop} FOR UPDATE`;
    if (!tenant || tenant.shopifyShopId !== "gid://shopify/Shop/" + id) {
      throw new Response("Unbound signed identity", { status: 403 });
    }
    const observedGeneration = tenant.installationId ?? "unknown";
    await tx.uninstallEvent.createMany({ data: [{shopId: tenant.id, digest, installationId: tenant.installationId, observedGeneration, deliveries: 0}], skipDuplicates: true });
    await tx.uninstallEvent.update({where: {shopId_digest_observedGeneration: {shopId: tenant.id, digest, observedGeneration}}, data: {deliveries: {increment: 1}, lastReceivedAt: new Date()}});
  });
  // Fail safe: queue reconciliation only. No credential deletion using unsigned
  // delivery headers or a guessed installation generation.
}
