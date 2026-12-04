import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { reconcileCredential } from "./reconcile.server.ts";
import { probeInstallation } from "./shopify-probe.server.ts";

export const MAX_ATTEMPTS = 8;

// One bounded processing step. No scheduler is started by importing this module.
export async function processReconciliation(db: PrismaClient, probe = probeInstallation, now = new Date()) {
  const available = {nextAttemptAt:{lte:now}, OR:[{leaseUntil:null},{leaseUntil:{lte:now}}]};
  const row = await db.uninstallEvent.findFirst({
    where:{...available, attempts:{lt:MAX_ATTEMPTS}, processedDeliveries:{lt:db.uninstallEvent.fields.deliveries}},
    orderBy:[{nextAttemptAt:"asc"},{receivedAt:"asc"}],
    include:{shop:{select:{domain:true}}},
  });
  if (!row) return "idle";
  const key = {shopId:row.shopId,digest:row.digest,observedGeneration:row.observedGeneration};
  const leaseId = randomUUID();
  const started = Date.now();
  const clock = () => new Date(now.getTime()+Math.max(0,Date.now()-started));
  const claimed = await db.uninstallEvent.updateMany({
    where:{...key,...available,attempts:row.attempts,processedDeliveries:row.processedDeliveries,deliveries:row.deliveries},
    data:{leaseId,leaseUntil:new Date(now.getTime()+60000),attempts:{increment:1}},
  });
  if (!claimed.count) return "contended";
  let outcome: string;
  try {
    outcome = await reconcileCredential(db,row.shop.domain,token=>probe(row.shop.domain,token),now,async tx=>{
      // Conditional update locks this row until the side-effect transaction commits.
      const held = await tx.uninstallEvent.updateMany({
        where:{...key,leaseId,leaseUntil:{gt:clock()}},data:{leaseId},
      });
      return held.count===1;
    });
  } catch { outcome = "deferred"; }
  const done = ["active","no-credential","expired-credential-removed"].includes(outcome);
  const exhausted = !done && row.attempts+1>=MAX_ATTEMPTS;
  const delay = Math.min(3600000, 1000 * 2 ** Math.min(row.attempts+1,12));
  const finalized = await db.uninstallEvent.updateMany({
    where:{...key,leaseId,leaseUntil:{gt:clock()}},
    data:{leaseId:null,leaseUntil:null,outcome:exhausted?"retry-exhausted":outcome,
      ...(done ? {processedDeliveries:row.deliveries,attempts:0,nextAttemptAt:clock()} :
        {nextAttemptAt:new Date(clock().getTime()+delay)})},
  });
  if (!finalized.count) return "lease-lost";
  return exhausted?"retry-exhausted":outcome;
}
