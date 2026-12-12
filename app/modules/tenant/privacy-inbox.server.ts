import type { PrismaClient } from "@prisma/client";
import { parsePrivacyEvent } from "./privacy-event.mjs";

// The request is acknowledged only after durable intake. A separate reviewed
// processor handles fulfillment and deletion; intake alone is not compliance.
export async function recordPrivacyEvent(db: PrismaClient, topic: string, shop: string, payload: unknown) {
  const event = parsePrivacyEvent(topic, shop, payload);
  await db.$transaction(async tx => {
    const [tenant] = await tx.$queryRaw<{ id: string; shopifyShopId: string | null; installationId: string | null }[]>`SELECT "id", "shopifyShopId", "installationId" FROM "Shop" WHERE "domain" = ${shop} FOR UPDATE`;
    if (tenant?.shopifyShopId && tenant.shopifyShopId !== event.shopifyShopId)
      throw new Response("Unbound signed identity", { status: 403 });
    await tx.privacyEvent.createMany({ data: [{ ...event, observedGeneration: tenant?.installationId ?? "unknown" }], skipDuplicates: true });
  });
}
