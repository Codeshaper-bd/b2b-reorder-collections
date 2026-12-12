import type { PrismaClient } from "@prisma/client";
import { readLocationCadence } from "../reorder/cadence.server.ts";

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
    workspaceOverview: async () => {
      const [companies, locations, products, variants, orders, lineItems] = await db.$transaction([
        db.company.count({ where: { shopId } }),
        db.companyLocation.count({ where: { shopId } }),
        db.product.count({ where: { shopId } }),
        db.productVariant.count({ where: { shopId, missingFromCatalog: false } }),
        db.order.count({ where: { shopId } }),
        db.orderItem.count({ where: { shopId } }),
      ]);
      return { companies, locations, products, variants, orders, lineItems };
    },
    companyAccount: async (companyId: string, page: number) => {
      if (!/^gid:\/\/shopify\/Company\/\d+$/.test(companyId) ||
          !Number.isSafeInteger(page) || page < 1 || page > 1000) {
        throw new Response("Invalid account query", { status: 400 });
      }
      const company = await db.company.findUnique({
        where: { shopId_id: { shopId, id: companyId } }, select: { name: true, id: true },
      });
      if (!company) return null;
      const [locations, orders] = await db.$transaction([
        db.companyLocation.findMany({ where: { shopId, companyId }, select: { id: true, name: true },
          orderBy: { id: "asc" }, skip: (page - 1) * 25, take: 26 }),
        db.order.findMany({ where: { shopId, location: { companyId, shopId } },
          select: { id: true, name: true, orderedAt: true, financialStatus: true, currency: true, total: true,
            outstanding: true, location: { select: { name: true } } },
          orderBy: [{ orderedAt: "desc" }, { id: "asc" }], skip: (page - 1) * 25, take: 26 }),
      ]);
      return { company, locations: locations.slice(0, 25), orders: orders.slice(0, 25).map(order => ({
        ...order, total: order.total.toString(), outstanding: order.outstanding.toString(),
      })), hasPreviousPage: page > 1, hasNextPage: page < 1000 && (locations.length > 25 || orders.length > 25),
        limitReached: page === 1000 && (locations.length > 25 || orders.length > 25) };
    },
    listCompanies: () => db.company.findMany({ where: { shopId }, take: 100, orderBy: { id: "asc" } }),
    listCompanyDirectory: async (page: number, view: "companies" | "locations") => {
      if (!Number.isSafeInteger(page) || page < 1 || page > 1000 ||
          (view !== "companies" && view !== "locations")) throw new Response("Invalid directory query", { status: 400 });
      const options = { where: { shopId }, orderBy: { id: "asc" as const }, skip: (page - 1) * 50, take: 51 };
      const rows = view === "companies"
        ? (await db.company.findMany({ ...options, select: { id: true, name: true } })).map(row => ({ ...row, companyName: null as string | null }))
        : (await db.companyLocation.findMany({ ...options, select: { id: true, name: true, company: { select: { name: true } } } })).map(row => ({ id: row.id, name: row.name, companyName: row.company.name }));
      return { rows: rows.slice(0, 50), hasPreviousPage: page > 1,
        hasNextPage: page < 1000 && rows.length > 50, limitReached: page === 1000 && rows.length > 50 };
    },
    getCompany: (id: string) => db.company.findUnique({ where: { shopId_id: { shopId, id } } }),
    getLocation: (id: string) => db.companyLocation.findUnique({ where: { shopId_id: { shopId, id } } }),
    listProductsPage: async (page: number) => {
      // The tenant comes only from verified authentication, not the URL.
      if (!Number.isSafeInteger(page) || page < 1 || page > 1000) {
        throw new Response("Invalid page", { status: 400 });
      }
      const rows = await db.product.findMany({
        where: { shopId }, select: { id: true, title: true },
        orderBy: { id: "asc" }, skip: (page - 1) * 50, take: 51,
      });
      return { products: rows.slice(0, 50), hasPreviousPage: page > 1,
        hasNextPage: page < 1000 && rows.length > 50,
        limitReached: page === 1000 && rows.length > 50 };
    },
    getProduct: (id: string) => db.product.findUnique({ where: { shopId_id: { shopId, id } } }),
    listVariantsPage: async (page: number) => {
      if (!Number.isSafeInteger(page) || page < 1 || page > 1000) {
        throw new Response("Invalid page", { status: 400 });
      }
      const rows = await db.productVariant.findMany({
        where: { shopId, missingFromCatalog: false },
        select: { id: true, sku: true, product: { select: { id: true, title: true } } },
        orderBy: { id: "asc" }, skip: (page - 1) * 50, take: 51,
      });
      return { variants: rows.slice(0, 50), hasPreviousPage: page > 1,
        hasNextPage: page < 1000 && rows.length > 50,
        limitReached: page === 1000 && rows.length > 50 };
    },
    getVariant: (id: string) => db.productVariant.findUnique({ where: { shopId_id: { shopId, id } } }),
    locationCadence: (locationId: string, scope: string, asOf: Date) => readLocationCadence(db, shopId, locationId, scope, asOf),
    orderHistoryCoverage: async () => {
      const installation = await db.shop.findUnique({ where: { id: shopId }, select: { installationId: true } });
      if (!installation?.installationId) return null;
      return db.syncRun.findFirst({
        where: { shopId, installationId: installation.installationId, resource: "orders", status: "completed",
          checkpoint: { is: { completed: true } } },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        select: { updatedAt: true, orderHistoryAccess: true, orderHistoryOldestAt: true,
          orderHistoryNewestAt: true, orderHistoryCount: true },
      });
    },
    listOrdersPage: async (page: number) => {
      if (!Number.isSafeInteger(page) || page < 1 || page > 1000) throw new Response("Invalid page", { status: 400 });
      const rows = await db.order.findMany({
        where: { shopId }, orderBy: [{ orderedAt: "desc" }, { id: "asc" }], skip: (page - 1) * 25, take: 26,
        select: { id: true, name: true, orderedAt: true, financialStatus: true, total: true, outstanding: true,
          currency: true, location: { select: { name: true, company: { select: { name: true } } } } },
      });
      return { rows: rows.slice(0, 25).map(row => ({ ...row, total: row.total.toString(), outstanding: row.outstanding.toString() })),
        hasPreviousPage: page > 1, hasNextPage: page < 1000 && rows.length > 25, limitReached: page === 1000 && rows.length > 25 };
    },
    orderLinesPage: async (orderId: string, page: number) => {
      if (!/^gid:\/\/shopify\/Order\/\d+$/.test(orderId) || !Number.isSafeInteger(page) || page < 1 || page > 1000)
        throw new Response("Invalid order query", { status: 400 });
      const order = await db.order.findUnique({ where: { shopId_id: { shopId, id: orderId } },
        select: { name: true, id: true, currency: true, total: true, outstanding: true } });
      if (!order) return null;
      const rows = await db.orderItem.findMany({
        where: { shopId, orderId }, orderBy: { id: "asc" }, skip: (page - 1) * 25, take: 26,
        select: { id: true, sku: true, quantity: true, variantId: true, currency: true, originalUnitPrice: true, discountedTotal: true },
      });
      return { order: { ...order, total: order.total.toString(), outstanding: order.outstanding.toString() },
        rows: rows.slice(0, 25).map(row => ({ ...row, originalUnitPrice: row.originalUnitPrice?.toString() ?? null,
          discountedTotal: row.discountedTotal?.toString() ?? null })),
        hasPreviousPage: page > 1, hasNextPage: page < 1000 && rows.length > 25, limitReached: page === 1000 && rows.length > 25 };
    },
    syncActivity: async () => {
      const shop = await db.shop.findUnique({ where: { id: shopId }, select: { installationId: true } });
      if (!shop?.installationId) return [];
      return db.syncRun.findMany({
        where: { shopId, installationId: shop.installationId },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: 25,
        select: { id: true, resource: true, status: true, pageCount: true, attempts: true, updatedAt: true,
          nextAttemptAt: true, safeErrorCode: true, checkpoint: { select: { completed: true } } },
      });
    },
    getOrder: (id: string) => db.order.findUnique({ where: { shopId_id: { shopId, id } } }),
    getOrderItem: (id: string) => db.orderItem.findUnique({ where: { shopId_id: { shopId, id } } }),
    getPaymentSchedule: (id: string) => db.paymentSchedule.findUnique({ where: { shopId_id: { shopId, id } } }),
  });
}
