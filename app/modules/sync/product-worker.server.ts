import type { PrismaClient } from "@prisma/client";
import { fetchDirectoryPage } from "../directory/directory-page.mjs";
import { fetchVariantPage } from "../catalog/variant-page.mjs";
import { fetchProductPage } from "./product-page.mjs";
import {
  claimDirectoryRun, commitDirectoryPage, failDirectoryRun, type DirectoryResource,
  claimProductRun, claimVariantRun, commitProductPage, commitVariantPage, failProductRun, failVariantRun,
} from "./persistence.server.ts";

type Identity = { shopId: string; installationId: string };
type Transport = (query: string, options: { variables: { after: string | null }; signal: AbortSignal }) => Promise<Response>;

type Lease = NonNullable<Awaited<ReturnType<typeof claimProductRun>>>;
type VerifiedShop = { installationId: string; domain: string; shopifyShopId: string };
type PageResult<Page> = { ok: boolean; page?: Page; code?: string; delayMs: number };
type Worker<Page> = {
  claim: typeof claimProductRun;
  fetch: (send: Transport, shop: VerifiedShop, cursor: string | null) => Promise<PageResult<Page>>;
  commit: (db: PrismaClient, lease: Lease, page: Page, delayMs: number) => Promise<string>;
  fail: typeof failProductRun;
};

// Process one page. Only the caller may bind transport to an authenticated installation.
async function processCatalogPage<Page>(
  db: PrismaClient, identity: Identity, send: Transport, worker: Worker<Page>, runId?: string,
) {
  const shop = await db.shop.findUnique({where:{id:identity.shopId},
    select:{domain:true,shopifyShopId:true,installationId:true}});
  if (!shop?.shopifyShopId || shop.installationId!==identity.installationId) throw new Error("identity-mismatch");
  const lease = await worker.claim(db,identity,runId);
  if (!lease) return "idle";
  const result = await worker.fetch(send,{
    domain:shop.domain,shopifyShopId:shop.shopifyShopId,installationId:identity.installationId
  },lease.cursor);
  if (result.ok && result.page) {
    try {
      const status = await worker.commit(db,lease,result.page,result.delayMs);
      return status === "queued" ? "page-committed" : status;
    } catch (error) {
      if (error instanceof Error && error.message==="invalid-delay") {
        return worker.fail(db,lease,"THROTTLED",result.delayMs);
      }
      if (error instanceof Error && ["invalid-page","invalid-row","repeated-cursor"].includes(error.message)) {
        return worker.fail(db,lease,"INVALID_PAGE");
      }
      // Never hide database or lifecycle failures; lease expiry permits recovery.
      throw error;
    }
  }
  const code = "code" in result ? result.code : "INVALID_PAGE";
  switch (code) {
    case "THROTTLED": case "NETWORK": case "SERVER":
    case "INVALID_PAGE": case "PERMISSION": case "AUTH":
      return worker.fail(db,lease,code,result.delayMs);
    default:
      return worker.fail(db,lease,"INVALID_PAGE");
  }
}


export function processProductPage(db: PrismaClient, identity: Identity, send: Transport, runId?: string) {
  return processCatalogPage<Parameters<typeof commitProductPage>[2]>(db, identity, send, {
    claim: claimProductRun, fetch: fetchProductPage, commit: commitProductPage, fail: failProductRun,
  }, runId);
}

export function processVariantPage(db: PrismaClient, identity: Identity, send: Transport, runId: string) {
  return processCatalogPage<Parameters<typeof commitVariantPage>[2]>(db, identity, send, {
    claim: claimVariantRun, fetch: fetchVariantPage, commit: commitVariantPage, fail: failVariantRun,
  }, runId);
}

export function processDirectoryPage(
  db: PrismaClient, identity: Identity, send: Transport, resource: DirectoryResource, runId: string,
) {
  return processCatalogPage<Parameters<typeof commitDirectoryPage>[3]>(db, identity, send, {
    claim: (db, identity, target) => claimDirectoryRun(db, identity, resource, target ?? runId),
    fetch: (send, shop, cursor) => fetchDirectoryPage(send, resource, shop, cursor),
    commit: (db, lease, page, delay) => commitDirectoryPage(db, lease, resource, page, delay),
    fail: (db, lease, code, delay) => failDirectoryRun(db, lease, resource, code, delay),
  }, runId);
}
