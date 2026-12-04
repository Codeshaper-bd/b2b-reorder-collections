import type { PrismaClient } from "@prisma/client";
import { fetchProductPage } from "./product-page.mjs";
import { claimProductRun, commitProductPage, failProductRun } from "./persistence.server.ts";

type Identity = { shopId: string; installationId: string };
type Transport = (query: string, options: { variables: { after: string | null }; signal: AbortSignal }) => Promise<Response>;

// One bounded page per invocation. No route or scheduler calls this candidate.
// The caller must independently authenticate the exact tenant and bind the transport
// to that shop. The response also proves identity before any product writes.
export async function processProductPage(db: PrismaClient, identity: Identity, send: Transport, runId?: string) {
  const shop = await db.shop.findUnique({where:{id:identity.shopId},
    select:{domain:true,shopifyShopId:true,installationId:true}});
  if (!shop?.shopifyShopId || shop.installationId!==identity.installationId) throw new Error("identity-mismatch");
  const lease = await claimProductRun(db,identity,runId);
  if (!lease) return "idle";
  const result = await fetchProductPage(send,{
    domain:shop.domain,shopifyShopId:shop.shopifyShopId,installationId:identity.installationId
  },lease.cursor);
  if ("page" in result && result.ok && result.page) {
    try {
      const status = await commitProductPage(db,lease,result.page,result.delayMs);
      return status === "queued" ? "page-committed" : status;
    } catch (error) {
      if (error instanceof Error && error.message==="invalid-delay") {
        return failProductRun(db,lease,"THROTTLED",result.delayMs);
      }
      if (error instanceof Error && ["invalid-page","invalid-row","repeated-cursor"].includes(error.message)) {
        return failProductRun(db,lease,"INVALID_PAGE");
      }
      // Never hide database or lifecycle failures; lease expiry permits recovery.
      throw error;
    }
  }
  const code = "code" in result ? result.code : "INVALID_PAGE";
  switch (code) {
    case "THROTTLED": case "NETWORK": case "SERVER":
    case "INVALID_PAGE": case "PERMISSION": case "AUTH":
      return failProductRun(db,lease,code,result.delayMs);
    default:
      return failProductRun(db,lease,"INVALID_PAGE");
  }
}
