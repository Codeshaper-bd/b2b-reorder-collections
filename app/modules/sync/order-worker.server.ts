import { Prisma, type PrismaClient } from "@prisma/client";
import { orderRedactionDigest } from "../tenant/redaction.server.ts";
import { fetchOrderLinePage, fetchOrderPage } from "./order-page.mjs";
import { writeCompleteOrder, type OrderLine, type OrderSnapshot } from "./order-persistence.server.ts";
import {
  claimCatalogRun, deferShop, enqueueCatalogRun, failCatalogRun, fenced,
  MAX_PAGES, validatePage, type FailureCode, type Lease,
} from "./persistence.server.ts";

type Identity = { shopId: string; installationId: string };
type Transport = (query: string, options: {
  variables: { after: string | null; orderId?: string };
  signal: AbortSignal;
}) => Promise<Response>;
type OrderHeader = Omit<OrderSnapshot, "orderedAt" | "lines"> & {
  classification: "b2b";
  createdAt: string;
  updatedAt: string;
};
type Page<T> = { items: T[]; cursor: string | null; done: boolean; historyAccess: string };
type Work = {
  orders: OrderHeader[];
  nextOrderCursor: string | null;
  lastOrderPage: boolean;
  lineCursor: string | null;
  seenLineCursors: string[];
  lines: OrderLine[];
};
type Result<T> = { ok: true; page: Page<T>; delayMs: number } |
  { ok: false; code: FailureCode; delayMs: number };

export function enqueueOrders(db: PrismaClient, identity: Identity, key: string) {
  return enqueueCatalogRun(db, identity, key, "orders");
}

async function commitStep(
  db: PrismaClient, lease: Lease, work: Work, finishedLinePage: boolean, delayMs: number, historyAccess: string,
) {
  return db.$transaction(async tx => {
    const { run, checkpoint } = await fenced(tx, lease, "orders");
    const shopId = lease.shopId;
    if (!work.lastOrderPage && checkpoint.seenCursors.includes(work.nextOrderCursor!)) {
      throw new Error("repeated-cursor");
    }
    // A legacy run without scope evidence cannot prove historical coverage.
    const access = run.pageCount === 0 ? historyAccess : run.orderHistoryAccess;
    if (access && access !== historyAccess) throw new Error("order-history-scope-changed");
    let publishedAt: Date | null = null;
    if (finishedLinePage) {
      const { id, companyId, locationId, name, createdAt, financialStatus, total, outstanding } = work.orders[0];
      const outcome = await writeCompleteOrder(tx, shopId, {
        id, companyId, locationId, name, orderedAt: new Date(createdAt),
        financialStatus, total, outstanding, lines: work.lines,
      });
      if (outcome !== "unresolved") publishedAt = new Date(createdAt);
      work = { ...work, orders: work.orders.slice(1), lineCursor: null, seenLineCursors: [], lines: [] };
    }

    // Do not stage redacted order identifiers or lines, even on a new scan.
    const redacted = await tx.redactedOrder.findMany({
      where: { shopId, digest: { in: work.orders.map(order => orderRedactionDigest(shopId, order.id)) } },
      select: { digest: true },
    });
    const digests = new Set(redacted.map(row => row.digest));
    const firstRedacted = work.orders[0] && digests.has(orderRedactionDigest(shopId, work.orders[0].id));
    work = { ...work, orders: work.orders.filter(order => !digests.has(orderRedactionDigest(shopId, order.id))),
      ...(firstRedacted ? { lineCursor: null, seenLineCursors: [], lines: [] } : {}) };

    const orderPageDone = work.orders.length === 0;
    const completed = orderPageDone && work.lastOrderPage;
    const [clock] = await tx.$queryRaw<{ now: Date }[]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`;
    if (run.leaseUntil! <= clock.now) throw new Error("stale-lease");
    await deferShop(tx, shopId, clock.now, delayMs);

    await tx.syncCheckpoint.update({
      where: { shopId_runId: { shopId, runId: run.id } },
      data: {
        cursor: orderPageDone ? work.nextOrderCursor : checkpoint.cursor,
        completed,
        seenCursors: orderPageDone && !completed
          ? [...checkpoint.seenCursors, work.nextOrderCursor!] : checkpoint.seenCursors,
        orderWork: orderPageDone ? Prisma.DbNull : work,
      },
    });
    const blocked = !completed && run.pageCount + 1 >= MAX_PAGES;
    await tx.syncRun.update({
      where: { shopId_id: { shopId, id: run.id } },
      data: {
        status: completed ? "completed" : blocked ? "blocked" : "queued",
        orderHistoryAccess: access,
        ...(publishedAt ? {
          orderHistoryCount: { increment: 1 },
          orderHistoryOldestAt: !run.orderHistoryOldestAt || publishedAt < run.orderHistoryOldestAt ? publishedAt : run.orderHistoryOldestAt,
          orderHistoryNewestAt: !run.orderHistoryNewestAt || publishedAt > run.orderHistoryNewestAt ? publishedAt : run.orderHistoryNewestAt,
        } : {}),
        attempts: 0, pageCount: { increment: 1 }, nextAttemptAt: clock.now,
        leaseId: null, leaseUntil: null, safeErrorCode: blocked ? "page-limit" : null,
      },
    });
    return completed ? "completed" : blocked ? "blocked" : "page-committed";
  }, { timeout: 30_000 });
}

const maxLinesPerOrder = 2500;

async function processStep(
  db: PrismaClient, lease: Lease, send: Transport, shop: {
    domain: string; shopifyShopId: string; installationId: string;
  }, work: Work | null,
) {
  if (!work) {
    const result: Result<OrderHeader | { classification: "retail" | "unresolved" }> =
      await fetchOrderPage(send, shop, lease.cursor);
    if (!result.ok) return failCatalogRun(db, lease, "orders", result.code, result.delayMs);
    validatePage(result.page, result.delayMs);
    const orders = result.page.items.filter((item): item is OrderHeader => item.classification === "b2b");
    return commitStep(db, lease, {
      orders, nextOrderCursor: result.page.cursor, lastOrderPage: result.page.done,
      lineCursor: null, seenLineCursors: [], lines: [],
    }, false, result.delayMs, result.page.historyAccess);
  }

  const result: Result<OrderLine> = await fetchOrderLinePage(send, shop, work.orders[0], work.lineCursor);
  if (!result.ok) return failCatalogRun(db, lease, "orders", result.code, result.delayMs);
  const { page, delayMs } = result;
  validatePage(page, delayMs);
  const lines = [...work.lines, ...page.items];
  if (lines.length > maxLinesPerOrder || new Set(lines.map(line => line.id)).size !== lines.length ||
      (!page.done && work.seenLineCursors.includes(page.cursor!))) throw new Error("invalid-page");

  return commitStep(db, lease, {
    ...work, lines, lineCursor: page.cursor,
    seenLineCursors: page.done ? work.seenLineCursors : [...work.seenLineCursors, page.cursor!],
  }, page.done, delayMs, page.historyAccess);
}

// One request per lease. Staged lines and the cursor move together in the fenced commit.
export async function processOrderSyncPage(
  db: PrismaClient, identity: Identity, send: Transport, runId: string,
) {
  const shop = await db.shop.findUnique({
    where: { id: identity.shopId },
    select: { domain: true, shopifyShopId: true, installationId: true },
  });
  if (!shop?.shopifyShopId || shop.installationId !== identity.installationId) throw new Error("identity-mismatch");
  const lease = await claimCatalogRun(db, identity, "orders", runId);
  if (!lease) return "idle";
  const checkpoint = await db.syncCheckpoint.findUniqueOrThrow({
    where: { shopId_runId: { shopId: identity.shopId, runId } },
    select: { orderWork: true },
  });

  try {
    return await processStep(db, lease, send, {
      domain: shop.domain, shopifyShopId: shop.shopifyShopId, installationId: identity.installationId,
    }, checkpoint.orderWork as Work | null);
  } catch (error) {
    if (error instanceof Error && error.message === "order-history-scope-changed") {
      return failCatalogRun(db, lease, "orders", "PERMISSION", 0);
    }
    if (error instanceof Error && ["invalid-page", "invalid-delay", "invalid-order", "invalid-order-line",
      "repeated-cursor", "order-line-owner-mismatch"].includes(error.message)) {
      return failCatalogRun(db, lease, "orders", "INVALID_PAGE", 0);
    }
    throw error;
  }
}
