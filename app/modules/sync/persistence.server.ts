import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";

type Tx = Prisma.TransactionClient;
type Identity = { shopId: string; installationId: string };
export type Lease = Identity & { runId: string; leaseId: string; cursor: string | null };
type CatalogPage<Item> = { items: Item[]; cursor: string | null; done: boolean };
type ProductPage = CatalogPage<{ id: string; title: string }>;
type VariantPage = CatalogPage<{ id: string; productId: string; productTitle: string; sku: string | null }>;
export type DirectoryResource = "companies" | "locations";
type DirectoryPage = CatalogPage<{ id: string; name: string; companyId?: string; companyName?: string }>;
type Resource = "orders" | "products" | "variants" | DirectoryResource;
const queryVersion = {
  orders: "orders-v1", products: "products-v1", variants: "variants-v2", companies: "companies-v1", locations: "locations-v1",
} as const;
const MAX_ATTEMPTS = 5;
export const MAX_PAGES = 1000;
const MAX_DELAY_MS = 86_400_000;

// Called only under the shop row lock. Never shorten an existing throttle.
export async function deferShop(tx: Tx, shopId: string, now: Date, delayMs: number) {
  if (delayMs <= 0) return;
  const nextEligibleAt = new Date(now.getTime() + delayMs);
  const existing = await tx.syncThrottle.findUnique({where:{shopId}});
  if (existing && existing.nextEligibleAt >= nextEligibleAt) return;
  await tx.syncThrottle.upsert({where:{shopId},create:{shopId,nextEligibleAt},update:{nextEligibleAt}});
}

// Callers authenticate the installation before entering the persistence layer.
export async function lockIdentity(tx: Tx, identity: Identity) {
  const rows = await tx.$queryRaw<{ installationId: string | null }[]>`SELECT "installationId" FROM "Shop" WHERE "id" = ${identity.shopId} FOR UPDATE`;
  if (!identity.installationId || rows[0]?.installationId !== identity.installationId) throw new Error("identity-mismatch");
  // Conservatively pause while any uninstall delivery is unresolved.
  const pending = await tx.uninstallEvent.count({where:{shopId:identity.shopId,processedDeliveries:{lt:tx.uninstallEvent.fields.deliveries}}});
  if (pending) throw new Error("lifecycle-pending");
  const [clock] = await tx.$queryRaw<{ now: Date }[]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`;
  return clock.now;
}

export async function enqueueCatalogRun(db: PrismaClient, identity: Identity, key: string, resource: Resource) {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(key)) throw new Error("invalid-key");
  return db.$transaction(async tx => {
    await lockIdentity(tx, identity);
    const unique = { ...identity, resource, idempotencyKey:key };
    const existing = await tx.syncRun.findUnique({where:{shopId_installationId_resource_idempotencyKey:unique}});
    if (existing) {
      if (existing.queryVersion !== queryVersion[resource] || existing.windowKey !== "full") throw new Error("key-conflict");
      return existing.id;
    }
    if (resource === "variants") {
      const active = await tx.syncRun.findFirst({
        where: { ...identity, resource, queryVersion: queryVersion.variants, windowKey: "full",
          status: { in: ["queued", "running", "retry_wait"] } },
        select: { id: true },
      });
      if (active) throw new Error("variant-scan-in-progress");
    }
    const run = await tx.syncRun.create({data:{...unique,queryVersion:queryVersion[resource],windowKey:"full",checkpoint:{create:{}}}});
    return run.id;
  });
}

export function enqueueProducts(db: PrismaClient, identity: Identity, key: string) {
  return enqueueCatalogRun(db, identity, key, "products");
}

export function enqueueVariants(db: PrismaClient, identity: Identity, key: string) {
  return enqueueCatalogRun(db, identity, key, "variants");
}

export function enqueueDirectoryRun(db: PrismaClient, identity: Identity, resource: DirectoryResource, key: string) {
  return enqueueCatalogRun(db, identity, key, resource);
}

export async function claimCatalogRun(db: PrismaClient, identity: Identity, resource: Resource, runId?: string): Promise<Lease | null> {
  return db.$transaction(async tx => {
    const now = await lockIdentity(tx, identity);
    const throttle = await tx.syncThrottle.findUnique({where:{shopId:identity.shopId}});
    if (throttle && throttle.nextEligibleAt > now) return null;
    const running = await tx.syncRun.findFirst({where:{shopId:identity.shopId,status:"running"}});
    if (running?.leaseUntil && running.leaseUntil > now && running.installationId === identity.installationId) return null;
    if (running) {
      await tx.syncRun.update({where:{shopId_id:{shopId:identity.shopId,id:running.id}},data:{
        status:running.installationId!==identity.installationId?"cancelled":running.attempts>=MAX_ATTEMPTS?"exhausted":"retry_wait",
        leaseId:null,leaseUntil:null,nextAttemptAt:now,safeErrorCode:"lease-expired",
      }});
    }
    const run = await tx.syncRun.findFirst({where:{...identity,...(runId ? {id:runId} : {}),resource,queryVersion:queryVersion[resource],windowKey:"full",
      status:{in:["queued","retry_wait"]},attempts:{lt:MAX_ATTEMPTS},nextAttemptAt:{lte:now}},
      orderBy:[{nextAttemptAt:"asc"},{createdAt:"asc"},{id:"asc"}],include:{checkpoint:true}});
    if (!run || !run.checkpoint || run.checkpoint.completed) return null;
    const leaseId = randomUUID();
    await tx.syncRun.update({where:{shopId_id:{shopId:identity.shopId,id:run.id}},
      data:{status:"running",leaseId,leaseUntil:new Date(now.getTime()+60_000),attempts:{increment:1}}});
    return {...identity,runId:run.id,leaseId,cursor:run.checkpoint.cursor};
  });
}

export function claimProductRun(db: PrismaClient, identity: Identity, runId?: string) {
  return claimCatalogRun(db, identity, "products", runId);
}

export function claimVariantRun(db: PrismaClient, identity: Identity, runId?: string) {
  return claimCatalogRun(db, identity, "variants", runId);
}

export function claimDirectoryRun(db: PrismaClient, identity: Identity, resource: DirectoryResource, runId: string) {
  return claimCatalogRun(db, identity, resource, runId);
}

export async function fenced(tx: Tx, lease: Lease, resource: Resource) {
  const now = await lockIdentity(tx, lease);
  const run = await tx.syncRun.findUnique({where:{shopId_id:{shopId:lease.shopId,id:lease.runId}},include:{checkpoint:true}});
  if (!run || run.installationId!==lease.installationId || run.resource!==resource ||
      run.queryVersion!==queryVersion[resource] || run.windowKey!=="full" ||
      run.status!=="running" || run.leaseId!==lease.leaseId || !run.leaseUntil || run.leaseUntil<=now ||
      !run.checkpoint || run.checkpoint.completed || run.checkpoint.cursor!==lease.cursor) throw new Error("stale-lease");
  return {run,now,checkpoint:run.checkpoint};
}

export function validatePage(page: CatalogPage<unknown>, delayMs: number) {
  if (!Number.isSafeInteger(delayMs)||delayMs<0||delayMs>MAX_DELAY_MS) throw new Error("invalid-delay");
  if (!Array.isArray(page.items) || page.items.length>25 || typeof page.done!=="boolean" ||
      (page.done?page.cursor!==null:typeof page.cursor!=="string"||!page.cursor||page.cursor.length>1024||page.items.length===0)) throw new Error("invalid-page");
}

async function commitCatalogPage(
  db: PrismaClient, lease: Lease, resource: Resource, page: CatalogPage<unknown>,
  delayMs: number, writePage: (tx: Tx) => Promise<void>,
) {
  return db.$transaction(async tx => {
    const {run,checkpoint}=await fenced(tx,lease,resource);
    if (!page.done && checkpoint.seenCursors.includes(page.cursor!)) throw new Error("repeated-cursor");
    await writePage(tx);
    const [clock] = await tx.$queryRaw<{ now: Date }[]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`;
    if (run.leaseUntil!<=clock.now) throw new Error("stale-lease");
    await deferShop(tx,lease.shopId,clock.now,delayMs);
    await tx.syncCheckpoint.update({where:{shopId_runId:{shopId:lease.shopId,runId:run.id}},data:{
      cursor:page.cursor,completed:page.done,seenCursors:page.done?checkpoint.seenCursors:[...checkpoint.seenCursors,page.cursor!]}});
    const status = page.done?"completed":run.pageCount+1>=MAX_PAGES?"blocked":"queued";
    await tx.syncRun.update({where:{shopId_id:{shopId:lease.shopId,id:run.id}},data:{
      status,
      attempts:0,pageCount:{increment:1},nextAttemptAt:clock.now,leaseId:null,leaseUntil:null,safeErrorCode:status==="blocked"?"page-limit":null}});
    return status;
  });
}

export async function commitProductPage(db: PrismaClient, lease: Lease, page: ProductPage, delayMs=0) {
  validatePage(page, delayMs);
  const seen = new Set<string>();
  for (const item of page.items) {
    if (!item || typeof item.id!=="string" || item.id.length>128 || seen.has(item.id) || !/^gid:\/\/shopify\/Product\/\d+$/.test(item.id) || typeof item.title!=="string" || item.title.length>1000 || item.title.includes("\0") ||
        Object.keys(item).some(key=>key!=="id"&&key!=="title")) throw new Error("invalid-row");
    seen.add(item.id);
  }
  return commitCatalogPage(db, lease, "products", page, delayMs, async tx => {
    for (const item of page.items) {
      await tx.product.upsert({where:{shopId_id:{shopId:lease.shopId,id:item.id}},
        create:{shopId:lease.shopId,id:item.id,title:item.title},update:{title:item.title}});
    }
  });
}

function validCatalogText(value: unknown): value is string {
  return typeof value === "string" && value.length <= 1000 && !value.includes("\0");
}

export async function commitVariantPage(db: PrismaClient, lease: Lease, page: VariantPage, delayMs=0) {
  validatePage(page, delayMs);
  const seen = new Set<string>();
  for (const item of page.items) {
    if (
      !item || typeof item.id !== "string" || item.id.length > 128 ||
      !/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(item.id) || seen.has(item.id) ||
      typeof item.productId !== "string" || item.productId.length > 128 ||
      !/^gid:\/\/shopify\/Product\/\d+$/.test(item.productId) ||
      !validCatalogText(item.productTitle) || (item.sku !== null && !validCatalogText(item.sku))
    ) throw new Error("invalid-row");
    seen.add(item.id);
  }

  return commitCatalogPage(db, lease, "variants", page, delayMs, async tx => {
    const shopId = lease.shopId;
    const parents = new Map(page.items.map(item => [item.productId, item.productTitle]));
    for (const [id, title] of parents) {
      await tx.product.upsert({
        where: { shopId_id: { shopId, id } },
        create: { shopId, id, title },
        update: { title },
      });
    }
    for (const { id, productId, sku } of page.items) {
      const snapshot = { productId, sku, lastSeenCatalogRunId: lease.runId, missingFromCatalog: false };
      await tx.productVariant.upsert({
        where: { shopId_id: { shopId, id } },
        create: { shopId, id, ...snapshot },
        update: snapshot,
      });
    }

    // A complete, fenced scan is the only point at which absence is meaningful.
    if (page.done) {
      await tx.productVariant.updateMany({
        where: {
          shopId, missingFromCatalog: false,
          OR: [{ lastSeenCatalogRunId: null }, { lastSeenCatalogRunId: { not: lease.runId } }],
        },
        data: { missingFromCatalog: true },
      });
    }
  });
}

export async function commitDirectoryPage(
  db: PrismaClient, lease: Lease, resource: DirectoryResource, page: DirectoryPage, delayMs = 0,
) {
  validatePage(page, delayMs);
  const shopId = lease.shopId;
  const seen = new Set<string>();
  const companies = new Map<string, string>();
  const locations: { id: string; name: string; companyId: string }[] = [];
  for (const item of page.items) {
    if (!item || !validCatalogText(item.name) || typeof item.id !== "string" ||
        item.id.length > 128 || seen.has(item.id)) throw new Error("invalid-row");
    seen.add(item.id);
    if (resource === "companies") {
      if (!/^gid:\/\/shopify\/Company\/\d+$/.test(item.id)) throw new Error("invalid-row");
      companies.set(item.id, item.name);
      continue;
    }
    const { id, name, companyId, companyName } = item;
    if (!/^gid:\/\/shopify\/CompanyLocation\/\d+$/.test(id) ||
        typeof companyId !== "string" || companyId.length > 128 ||
        !/^gid:\/\/shopify\/Company\/\d+$/.test(companyId) || !validCatalogText(companyName) ||
        (companies.has(companyId) && companies.get(companyId) !== companyName)) throw new Error("invalid-row");
    companies.set(companyId, companyName);
    locations.push({ id, name, companyId });
  }

  return commitCatalogPage(db, lease, resource, page, delayMs, async tx => {
    for (const [id, name] of companies) {
      await tx.company.upsert({
        where: { shopId_id: { shopId, id } }, create: { shopId, id, name }, update: { name },
      });
    }
    for (const { id, name, companyId } of locations) {
      await tx.companyLocation.upsert({
        where: { shopId_id: { shopId, id } }, create: { shopId, id, name, companyId }, update: { name, companyId },
      });
    }
  });
}

export type FailureCode = "THROTTLED" | "NETWORK" | "SERVER" | "INVALID_PAGE" | "PERMISSION" | "AUTH";
export async function failCatalogRun(db: PrismaClient, lease: Lease, resource: Resource, code: FailureCode, retryAfterMs: number) {
  if (!["THROTTLED","NETWORK","SERVER","INVALID_PAGE","PERMISSION","AUTH"].includes(code)) throw new Error("invalid-error-code");
  return db.$transaction(async tx=>{
    const {run,now}=await fenced(tx,lease,resource);
    const validDelay=Number.isSafeInteger(retryAfterMs)&&retryAfterMs>=0&&retryAfterMs<=MAX_DELAY_MS;
    const retryable=["THROTTLED","NETWORK","SERVER","INVALID_PAGE"].includes(code);
    const status=!retryable||!validDelay?"blocked":run.attempts>=MAX_ATTEMPTS?"exhausted":"retry_wait";
    const delay=validDelay?Math.max(retryAfterMs,Math.min(300_000,2000*2**(run.attempts-1))):0;
    if (retryable) await deferShop(tx,lease.shopId,now,validDelay?delay:MAX_DELAY_MS);
    await tx.syncRun.update({where:{shopId_id:{shopId:lease.shopId,id:run.id}},data:{
      status,nextAttemptAt:new Date(now.getTime()+delay),leaseId:null,leaseUntil:null,safeErrorCode:code}});
    return status;
  });
}


export function failProductRun(db: PrismaClient, lease: Lease, code: FailureCode, retryAfterMs=0) {
  return failCatalogRun(db, lease, "products", code, retryAfterMs);
}

export function failVariantRun(db: PrismaClient, lease: Lease, code: FailureCode, retryAfterMs=0) {
  return failCatalogRun(db, lease, "variants", code, retryAfterMs);
}

export function failDirectoryRun(
  db: PrismaClient, lease: Lease, resource: DirectoryResource, code: FailureCode, retryAfterMs = 0,
) {
  return failCatalogRun(db, lease, resource, code, retryAfterMs);
}
