import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { reconcileCredential } from "./reconcile.server.ts";
import { probeInstallation } from "./shopify-probe.server.ts";

export const MAX_ATTEMPTS = 8;
async function databaseTime(db: Prisma.TransactionClient): Promise<Date> {
  const [row] = await db.$queryRaw<{ now: Date }[]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`;
  return row.now;
}

// Manual, tenant-specific recovery. Caller must be an authorized operator.
// No scheduler or public route is enabled.
export async function recoverExhausted(db: PrismaClient, key: {shopId:string;digest:string;observedGeneration:string}, authorize: (shopId:string) => Promise<string | null>) {
  // Authorization must be provided by a trusted server-side operator boundary.
  const actor = await authorize(key.shopId);
  if (!actor || !actor.trim()) throw new Response("Recovery forbidden", {status:403});
  return db.$transaction(async tx => {
  const now = await databaseTime(tx);
  const result = await tx.uninstallEvent.updateMany({
    where:{...key, attempts:{gte:MAX_ATTEMPTS}, processedDeliveries:{lt:db.uninstallEvent.fields.deliveries}, OR:[{leaseUntil:null},{leaseUntil:{lte:now}}]},
    data:{attempts:0,leaseId:null,leaseUntil:null,nextAttemptAt:now,outcome:"manual-recovery"},
  });
  if (result.count) await tx.recoveryAudit.create({data:{shopId:key.shopId,digest:key.digest,observedGeneration:key.observedGeneration,actor,createdAt:now}});
  return result;
  });
}

export async function processReconciliation(db: PrismaClient, probe = probeInstallation) {
  const now = await databaseTime(db);
  const available = {nextAttemptAt:{lte:now}, OR:[{leaseUntil:null},{leaseUntil:{lte:now}}]};
  const row = await db.uninstallEvent.findFirst({
    where:{...available, attempts:{lt:MAX_ATTEMPTS}, processedDeliveries:{lt:db.uninstallEvent.fields.deliveries}},
    orderBy:[{nextAttemptAt:"asc"},{receivedAt:"asc"}],
    include:{shop:{select:{domain:true}}},
  });
  if (!row) return "idle";
  const key = {shopId:row.shopId,digest:row.digest,observedGeneration:row.observedGeneration};
  const leaseId = randomUUID();
  const claimed = await db.uninstallEvent.updateMany({
    where:{...key,...available,attempts:row.attempts,processedDeliveries:row.processedDeliveries,deliveries:row.deliveries},
    data:{leaseId,leaseUntil:new Date(now.getTime()+60000),attempts:{increment:1}},
  });
  if (!claimed.count) return "contended";
  let finalOutcome = "lease-lost";
  const fence = async (tx: Prisma.TransactionClient) => {
    // Consistent shop-then-inbox lock order with sync commits and webhook delivery.
    const shops = await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "Shop" WHERE "id" = ${key.shopId} FOR UPDATE`;
    if (!shops.length) return false;
    // Check database time after both lock waits.
    const held = await tx.uninstallEvent.updateMany({where:{...key,leaseId},data:{leaseId}});
    if (!held.count) return false;
    const current = await tx.uninstallEvent.findUniqueOrThrow({where:{shopId_digest_observedGeneration:key}});
    return !!current.leaseUntil && current.leaseUntil > await databaseTime(tx);
  };
  const complete = async (tx: Prisma.TransactionClient, outcome: string) => {
    const time = await databaseTime(tx);
    const done = ["active","no-credential","expired-credential-removed"].includes(outcome);
    const exhausted = !done && row.attempts+1>=MAX_ATTEMPTS;
    const delay = Math.min(3600000,1000*2**Math.min(row.attempts+1,12));
    finalOutcome = exhausted?"retry-exhausted":outcome;
    const finalized = await tx.uninstallEvent.updateMany({
      where:{...key,leaseId,leaseUntil:{gt:time}},
      data:{leaseId:null,leaseUntil:null,outcome:finalOutcome,
        ...(done?{processedDeliveries:row.deliveries,attempts:0,nextAttemptAt:time}:{nextAttemptAt:new Date(time.getTime()+delay)})},
    });
    if (!finalized.count) throw new Error("Lease expired before completion");
  };
  try {
    const result = await reconcileCredential(db,row.shop.domain,token=>probe(row.shop.domain,token),now,fence,complete);
    return result==="lease-lost"?result:finalOutcome;
  } catch {
    // Mutation and completion rolled back together; recover via lease expiry.
    return "deferred";
  }
}
