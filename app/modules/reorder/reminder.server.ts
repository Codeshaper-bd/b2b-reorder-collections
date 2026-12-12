import type { Prisma, PrismaClient } from "@prisma/client";
import { lockIdentity } from "../sync/persistence.server.ts";
import { readLocationCadenceSnapshot } from "./cadence.server.ts";
import { reminderToken, sandboxConfig, verifyReminderToken } from "./reminder-links.server.ts";

type Identity = {shopId: string; installationId: string};
type Config = NonNullable<ReturnType<typeof sandboxConfig>>;
const domain = "codeshaper-b2b-dev.myshopify.com";

export async function setReminderPreference(tx: Prisma.TransactionClient, key: Identity & {locationId: string}, enabled: boolean) {
  await tx.reminderPreference.upsert({
    where: {shopId_locationId_installationId: key}, create: {...key, enabled}, update: {enabled},
  });
  if (!enabled) await tx.reorderReminder.updateMany({where: {...key, state:"pending"}, data: {state:"cancelled"}});
}

export async function tickReminder(tx: Prisma.TransactionClient, key: Identity & {locationId: string}, scope: string, now: Date, config: Config) {
  const preference = await tx.reminderPreference.findUnique({where: {shopId_locationId_installationId: key}});
  if (!preference?.enabled) return "opted-out";
  const report = await readLocationCadenceSnapshot(tx, key.shopId, key.locationId, scope, now);
  const cadence = report?.cadence;
  if (!cadence?.estimatedNextDay || !cadence.lastPurchaseDay || cadence.daysUntilEstimate < -1) return "insufficient";
  const anchor = await tx.order.findFirst({
    where: {shopId:key.shopId, locationId:key.locationId},
    orderBy:[{orderedAt:"desc"},{id:"desc"}],
    select:{id:true, orderedAt:true, financialStatus:true, total:true},
  });
  if (!anchor || anchor.financialStatus !== "PAID" || !anchor.total.gt(0) ||
      anchor.orderedAt.toISOString().slice(0,10) !== cadence.lastPurchaseDay) return "superseded";

  const cycle = {...key, cycleDay:cadence.lastPurchaseDay};
  const dueAt = new Date(`${cadence.estimatedNextDay}T09:00:00.000Z`);
  const job = await tx.reorderReminder.upsert({
    where:{shopId_locationId_installationId_cycleDay:cycle},
    create:{...cycle,dueAt,anchorOrderId:anchor.id,anchorOrderedAt:anchor.orderedAt},
    update:{},
  });
  if (job.state !== "pending") return job.state;
  if (job.anchorOrderId !== anchor.id || job.anchorOrderedAt.getTime() !== anchor.orderedAt.getTime()) {
    await tx.reorderReminder.updateMany({where:{id:job.id,state:"pending"},data:{state:"cancelled"}});
    return "cancelled";
  }
  if (dueAt.getTime() > now.getTime()) {
    if (dueAt.getTime() !== job.dueAt.getTime()) await tx.reorderReminder.updateMany({where:{id:job.id,state:"pending"},data:{dueAt}});
    return "scheduled";
  }
  const link = (purpose: "review" | "opt-out") =>
    `${config.origin}/reminders/${purpose}?token=${reminderToken(config.secret,job.id,purpose,now)}`;
  // The sandbox message and terminal state commit together. No external transport.
  const updated = await tx.reorderReminder.updateMany({where:{id:job.id,state:"pending"}, data:{
    state:"captured",dueAt,sandboxMessage:{to:"reorder@example.invalid", subject:"Sandbox reorder reminder",
      reviewUrl:link("review"), optOutUrl:link("opt-out")},
  }});
  return updated.count ? "captured" : "already-processed";
}

export async function runSandboxReminders(db: PrismaClient, locationId: string, operation: "enable" | "disable" | "tick") {
  const config = sandboxConfig(process.env);
  if (!config || !/^gid:\/\/shopify\/CompanyLocation\/\d{1,40}$/.test(locationId)) throw new Error("sandbox-unavailable");
  const shop = await db.shop.findUnique({where:{domain},select:{id:true,installationId:true}});
  if (!shop?.installationId) throw new Error("sandbox-shop-unavailable");
  const key = {shopId:shop.id,installationId:shop.installationId,locationId};
  return db.$transaction(async tx => {
    const now = await lockIdentity(tx,key);
    if (operation==="enable" || operation==="disable") {
      const location = await tx.companyLocation.findUnique({where:{shopId_id:{shopId:shop.id,id:locationId}},select:{id:true}});
      if (!location) throw new Error("sandbox-location-unavailable");
      await setReminderPreference(tx,key,operation==="enable");
      return operation;
    }
    const session = await tx.session.findUnique({where:{id:`offline_${domain}`},select:{shop:true,scope:true,isOnline:true,expires:true}});
    if (session?.shop!==domain || session.isOnline || (session.expires && session.expires<=now)) return "scope-unavailable";
    return tickReminder(tx,key,session.scope ?? "",now,config);
  },{timeout:15000});
}

export async function checkSandboxReminderLink(db: PrismaClient, token: string, purpose: "review" | "opt-out", apply = false) {
  const config = sandboxConfig(process.env);
  if (!config) return false;
  const id = verifyReminderToken(config.secret,token,purpose,new Date());
  if (!id) return false;
  const job = await db.reorderReminder.findUnique({where:{id}, select:{shopId:true,locationId:true,installationId:true,state:true}});
  if (job?.state!=="captured") return false;
  const {shopId,locationId,installationId} = job;
  const shop = await db.shop.findUnique({where:{id:shopId},select:{domain:true}});
  if (shop?.domain!==domain) return false;
  try {
    return await db.$transaction(async tx => {
      const now = await lockIdentity(tx,{shopId,installationId});
      if (verifyReminderToken(config.secret,token,purpose,now)!==id) return false;
      const current = await tx.reorderReminder.findUnique({where:{id},select:{state:true}});
      if (current?.state!=="captured") return false;
      if (apply && purpose==="opt-out") await setReminderPreference(tx,{shopId,locationId,installationId},false);
      return true;
    });
  } catch { return false; }
}
