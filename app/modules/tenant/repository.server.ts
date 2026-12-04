import type { PrismaClient } from "@prisma/client";

// Only call with a shop domain obtained from verified Shopify authentication.
export async function scopedRepository(db: PrismaClient, authenticatedShop: string) {
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(authenticatedShop)) {
    throw new Response("Invalid shop", { status: 403 });
  }
  const shop = await db.shop.findUnique({ where: { domain: authenticatedShop }, select: { id: true } });
  if (!shop) throw new Response("Workspace not initialized", { status: 403 });
  const shopId = shop.id;
  // No raw client, arbitrary filters, or caller-controlled tenant IDs are exposed.
  return Object.freeze({
    listCompanies: () => db.company.findMany({ where: { shopId }, take: 100, orderBy: { id: "asc" } }),
    getCompany: (id: string) => db.company.findUnique({ where: { shopId_id: { shopId, id } } }),
    getLocation: (id: string) => db.companyLocation.findUnique({ where: { shopId_id: { shopId, id } } }),
    getProduct: (id: string) => db.product.findUnique({ where: { shopId_id: { shopId, id } } }),
    getVariant: (id: string) => db.productVariant.findUnique({ where: { shopId_id: { shopId, id } } }),
    getOrder: (id: string) => db.order.findUnique({ where: { shopId_id: { shopId, id } } }),
    getOrderItem: (id: string) => db.orderItem.findUnique({ where: { shopId_id: { shopId, id } } }),
    getPaymentSchedule: (id: string) => db.paymentSchedule.findUnique({ where: { shopId_id: { shopId, id } } }),
  });
}
