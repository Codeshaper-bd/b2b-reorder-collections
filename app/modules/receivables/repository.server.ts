import type { PrismaClient } from "@prisma/client";
import { lockIdentity } from "../sync/persistence.server.ts";
import { MAX_ORDERS, MAX_SCHEDULES, summarizeReceivables } from "./aging.mjs";
import { previewPaymentReminders, reminderDisputeState } from "./reminder-preview.mjs";
import { fetchSchedules } from "./schedules.mjs";

const disputeSelect = { reminderDisputeHeld: true, reminderDisputeInstallationId: true } as const;

export async function readReceivables(db: PrismaClient, identity: Identity, asOf: Date) {
  const orders = await db.order.findMany({
    where:{shopId:identity.shopId,outstanding:{gt:0}}, orderBy:[{orderedAt:"desc"},{id:"asc"}], take:MAX_ORDERS+1,
    select:{id:true,name:true,outstanding:true,currency:true,...disputeSelect,schedules:{
      where:{verifiedInstallationId:identity.installationId},orderBy:{id:"asc"},take:MAX_SCHEDULES+1,
      select:{dueAt:true,completedAt:true,currency:true,balanceDue:true,verifiedAt:true},
    }},
  });
  const report = summarizeReceivables(orders, asOf);
  return {
    ...report,
    disputes: Object.fromEntries(orders.map(order => [order.id, reminderDisputeState(order, identity.installationId)])),
  };
}

export function devScheduleRefreshEnabled(env: NodeJS.ProcessEnv, domain: string, scope: string) {
  const scopes = scope.split(",").map(value=>value.trim());
  return env.NODE_ENV==="development" && env.CODESPACES==="true" &&
    env.B2B_DEV_SCHEDULE_REFRESH==="1" && domain==="codeshaper-b2b-dev.myshopify.com" &&
    env.DATABASE_URL==="postgresql://b2b_dev:local_dev_only@postgres:5432/b2b_dev" &&
    scopes.includes("read_orders") && scopes.includes("read_payment_terms");
}

type Identity = {shopId:string; installationId:string; domain:string};
type Send = (query: string, options: {variables:{id:string;after:string|null};tries:number;signal:AbortSignal}) => Promise<Response>;

export async function setReminderDispute(db: PrismaClient, identity: Identity, orderId: string, held: boolean) {
  if (!/^gid:\/\/shopify\/Order\/\d{1,30}$/.test(orderId)) throw new Error("invalid-order");
  await db.$transaction(async tx => {
    await lockIdentity(tx, identity);
    await tx.order.update({
      where: { shopId_id: { shopId: identity.shopId, id: orderId } },
      data: { reminderDisputeHeld: held, reminderDisputeInstallationId: identity.installationId },
    });
  });
}

export async function refreshSchedules(db: PrismaClient, identity: Identity, orderId: string, send: Send, captureSandbox = false) {
  if (!/^gid:\/\/shopify\/Order\/\d{1,30}$/.test(orderId)) throw new Error("invalid-order");
  const key = {shopId:identity.shopId,id:orderId};
  const read = {where:{shopId_id:key},select:{id:true,name:true,locationId:true,outstanding:true,currency:true,schedulesVerifiedAt:true,...disputeSelect}} as const;
  const [order,shop] = await Promise.all([
    db.order.findUnique(read),
    db.shop.findUnique({where:{id:identity.shopId},select:{shopifyShopId:true,domain:true,installationId:true}}),
  ]);
  if (!order || !shop?.shopifyShopId || shop.domain!==identity.domain || shop.installationId!==identity.installationId) throw new Error("schedule-identity");
  const { rows, accountUrl } = await fetchSchedules(send,{...identity,shopifyShopId:shop.shopifyShopId},order);
  const snapshot = await db.$transaction(async tx=>{
    const verifiedAt = await lockIdentity(tx,identity);
    const current = await tx.order.findUnique(read);
    if (!current || current.locationId!==order.locationId || current.currency!==order.currency ||
        !current.outstanding.equals(order.outstanding) ||
        current.schedulesVerifiedAt?.getTime()!==order.schedulesVerifiedAt?.getTime()) throw new Error("order-changed");
    const conflict = await tx.paymentSchedule.findFirst({
      where:{shopId:identity.shopId, id:{in:rows.map(row=>row.id)},orderId:{not:orderId}},select:{id:true},
    });
    if (conflict) throw new Error("schedule-owner-mismatch");
    await tx.paymentSchedule.deleteMany({where:{shopId:identity.shopId,orderId}});
    if (rows.length) await tx.paymentSchedule.createMany({data:rows.map(row=>({...row,shopId:identity.shopId,orderId,verifiedAt,verifiedInstallationId:identity.installationId}))});
    await tx.order.update({where:{shopId_id:key},data:{schedulesVerifiedAt:verifiedAt}});
    const disputeState = reminderDisputeState(current, identity.installationId);
    const preview = previewPaymentReminders(current, rows, verifiedAt, disputeState === "cleared");
    const paymentInstructions = `Sign in to your store customer account, open order ${current.name}, and select Pay now if available.`;
    let capturedCount = 0;
    if (captureSandbox && preview.drafts.length) {
      const capture = await tx.paymentReminderCapture.createMany({
        data: preview.drafts.map(draft => ({
          shopId: identity.shopId,
          installationId: identity.installationId,
          orderId,
          scheduleId: draft.id,
          phase: draft.phase,
          subject: draft.subject,
          body: [draft.body, paymentInstructions, accountUrl].filter(Boolean).join("\n"),
          capturedAt: verifiedAt,
        })),
        skipDuplicates: true,
      });
      capturedCount = capture.count;
    }
    return {
      preview: {
        ...preview,
        paymentInstructions: preview.drafts.length ? paymentInstructions : null,
        accountUrl: preview.drafts.length ? accountUrl : null,
      },
      capturedCount,
    };
  });
  return snapshot;
}
