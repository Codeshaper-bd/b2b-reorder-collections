import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";

type Tx = Prisma.TransactionClient;
type Identity = { shopId: string; installationId: string };
type Lease = Identity & { runId: string; leaseId: string; cursor: string | null };
type ProductPage = { items: { id: string; title: string }[]; cursor: string | null; done: boolean };
const MAX_ATTEMPTS = 5;
const MAX_PAGES = 1000;
const MAX_DELAY_MS = 86_400_000;

// Called only under the shop row lock. Never shorten an existing throttle.
async function deferShop(tx: Tx, shopId: string, now: Date, delayMs: number) {
  if (delayMs <= 0) return;
  const nextEligibleAt = new Date(now.getTime() + delayMs);
  const existing = await tx.syncThrottle.findUnique({where:{shopId}});
  if (existing && existing.nextEligibleAt >= nextEligibleAt) return;
  await tx.syncThrottle.upsert({where:{shopId},create:{shopId,nextEligibleAt},update:{nextEligibleAt}});
}

// Internal candidate only. Not an authorization boundary. No route, scheduler or Shopify
// transport is connected; a future caller must independently authenticate the installation.
async function lockIdentity(tx: Tx, identity: Identity) {
  const rows = await tx.$queryRaw<{ installationId: string | null }[]>`SELECT "installationId" FROM "Shop" WHERE "id" = ${identity.shopId} FOR UPDATE`;
  if (!identity.installationId || rows[0]?.installationId !== identity.installationId) throw new Error("identity-mismatch");
  // Conservatively pause while any uninstall delivery is unresolved.
  const pending = await tx.uninstallEvent.count({where:{shopId:identity.shopId,processedDeliveries:{lt:tx.uninstallEvent.fields.deliveries}}});
  if (pending) throw new Error("lifecycle-pending");
  const [clock] = await tx.$queryRaw<{ now: Date }[]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`;
  return clock.now;
}

export async function enqueueProducts(db: PrismaClient, identity: Identity, key: string) {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(key)) throw new Error("invalid-key");
  return db.$transaction(async tx => {
    await lockIdentity(tx, identity);
    const unique = { ...identity, resource:"products", idempotencyKey:key };
    const existing = await tx.syncRun.findUnique({where:{shopId_installationId_resource_idempotencyKey:unique}});
    if (existing) {
      if (existing.queryVersion !== "products-v1" || existing.windowKey !== "full") throw new Error("key-conflict");
      return existing.id;
    }
    const run = await tx.syncRun.create({data:{...unique,queryVersion:"products-v1",windowKey:"full",checkpoint:{create:{}}}});
    return run.id;
  });
}

export async function claimProductRun(db: PrismaClient, identity: Identity, runId?: string): Promise<Lease | null> {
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
    const run = await tx.syncRun.findFirst({where:{...identity,...(runId ? {id:runId} : {}),resource:"products",queryVersion:"products-v1",windowKey:"full",
      status:{in:["queued","retry_wait"]},attempts:{lt:MAX_ATTEMPTS},nextAttemptAt:{lte:now}},
      orderBy:[{nextAttemptAt:"asc"},{createdAt:"asc"},{id:"asc"}],include:{checkpoint:true}});
    if (!run || !run.checkpoint || run.checkpoint.completed) return null;
    const leaseId = randomUUID();
    await tx.syncRun.update({where:{shopId_id:{shopId:identity.shopId,id:run.id}},
      data:{status:"running",leaseId,leaseUntil:new Date(now.getTime()+60_000),attempts:{increment:1}}});
    return {...identity,runId:run.id,leaseId,cursor:run.checkpoint.cursor};
  });
}

async function fenced(tx: Tx, lease: Lease) {
  const now = await lockIdentity(tx, lease);
  const run = await tx.syncRun.findUnique({where:{shopId_id:{shopId:lease.shopId,id:lease.runId}},include:{checkpoint:true}});
  if (!run || run.installationId!==lease.installationId || run.resource!=="products" ||
      run.queryVersion!=="products-v1" || run.windowKey!=="full" ||
      run.status!=="running" || run.leaseId!==lease.leaseId || !run.leaseUntil || run.leaseUntil<=now ||
      !run.checkpoint || run.checkpoint.completed || run.checkpoint.cursor!==lease.cursor) throw new Error("stale-lease");
  return {run,now,checkpoint:run.checkpoint};
}

export async function commitProductPage(db: PrismaClient, lease: Lease, page: ProductPage, delayMs=0) {
  if (!Number.isSafeInteger(delayMs)||delayMs<0||delayMs>MAX_DELAY_MS) throw new Error("invalid-delay");
  if (!Array.isArray(page.items) || page.items.length>25 || typeof page.done!=="boolean" ||
      (page.done?page.cursor!==null:typeof page.cursor!=="string"||!page.cursor||page.cursor.length>1024||page.items.length===0)) throw new Error("invalid-page");
  const seen = new Set<string>();
  for (const item of page.items) {
    if (!item || typeof item.id!=="string" || item.id.length>128 || seen.has(item.id) || !/^gid:\/\/shopify\/Product\/\d+$/.test(item.id) || typeof item.title!=="string" || item.title.length>1000 || item.title.includes("\0") ||
        Object.keys(item).some(key=>key!=="id"&&key!=="title")) throw new Error("invalid-row");
    seen.add(item.id);
  }
  return db.$transaction(async tx => {
    const {run,checkpoint}=await fenced(tx,lease);
    if (!page.done && checkpoint.seenCursors.includes(page.cursor!)) throw new Error("repeated-cursor");
    for (const item of page.items) {
      await tx.product.upsert({where:{shopId_id:{shopId:lease.shopId,id:item.id}},
        create:{shopId:lease.shopId,id:item.id,title:item.title},update:{title:item.title}});
    }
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

type FailureCode = "THROTTLED" | "NETWORK" | "SERVER" | "INVALID_PAGE" | "PERMISSION" | "AUTH";
export async function failProductRun(db: PrismaClient, lease: Lease, code: FailureCode, retryAfterMs=0) {
  if (!["THROTTLED","NETWORK","SERVER","INVALID_PAGE","PERMISSION","AUTH"].includes(code)) throw new Error("invalid-error-code");
  return db.$transaction(async tx=>{
    const {run,now}=await fenced(tx,lease);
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
