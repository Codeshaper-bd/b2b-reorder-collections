import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { reconcileCredential } from "./reconcile.server";
import { probeInstallation } from "./shopify-probe.server";

// One bounded processing step. No scheduler is started by importing this module.
export async function processReconciliation(db: PrismaClient, probe = probeInstallation, now = new Date()) {
  const available = {nextAttemptAt:{lte:now}, OR:[{leaseUntil:null},{leaseUntil:{lte:now}}]};
  const row = await db.uninstallEvent.findFirst({
    where:{...available, processedDeliveries:{lt:db.uninstallEvent.fields.deliveries}},
    orderBy:[{nextAttemptAt:"asc"},{receivedAt:"asc"}],
    include:{shop:{select:{domain:true}}},
  });
  if (!row) return "idle";
  const key = {shopId:row.shopId,digest:row.digest,observedGeneration:row.observedGeneration};
  const leaseId = randomUUID();
  const claimed = await db.uninstallEvent.updateMany({
    where:{...key,...available,processedDeliveries:row.processedDeliveries,deliveries:row.deliveries},
    data:{leaseId,leaseUntil:new Date(now.getTime()+60000),attempts:{increment:1}},
  });
  if (!claimed.count) return "contended";
  let outcome: string;
  try { outcome = await reconcileCredential(db,row.shop.domain,token=>probe(row.shop.domain,token),now); }
  catch { outcome = "deferred"; }
  const done = ["active","no-credential","expired-credential-removed"].includes(outcome);
  const delay = Math.min(3600000, 1000 * 2 ** Math.min(row.attempts+1,12));
  await db.uninstallEvent.updateMany({
    where:{...key,leaseId},
    data:{leaseId:null,leaseUntil:null,outcome,
      ...(done ? {processedDeliveries:row.deliveries,attempts:0,nextAttemptAt:now} :
        {nextAttemptAt:new Date(now.getTime()+delay)})},
  });
  return outcome;
}
