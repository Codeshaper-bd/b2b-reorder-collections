import db from "../../db.server";
import { authenticateTenantContext } from "../tenant/auth.server";
import { enqueueProducts } from "./persistence.server";
import { processProductPage } from "./product-worker.server";
import { canUseDevImport, DEV_IMPORT_KEY } from "./dev-import-policy.mjs";

type Context = Awaited<ReturnType<typeof authenticateTenantContext>>;
export function devImportEnabled(context: Context) {
  return canUseDevImport(process.env,context.domain,context.scope);
}

export async function devImportStatus(context: Context) {
  if (!devImportEnabled(context)) return null;
  const { shopId, installationId } = context.identity;
  const run = await db.syncRun.findUnique({
    where:{shopId_installationId_resource_idempotencyKey:{shopId,installationId,resource:"products",idempotencyKey:DEV_IMPORT_KEY}},
    select:{status:true,pageCount:true,nextAttemptAt:true},
  });
  return {status:run?.status ?? "not-started",pageCount:run?.pageCount ?? 0};
}

// No background work. One page maximum; the request is authenticated by Shopify.
export async function runDevProductImport(request: Request) {
  if (request.method !== "POST") throw new Response("Method not allowed",{status:405});
  const context = await authenticateTenantContext(request);
  if (!devImportEnabled(context)) throw new Response("Import unavailable",{status:403});
  const form = await request.formData();
  if (form.get("intent") !== "import-product-page") throw new Response("Invalid action",{status:400});
  try {
    const runId = await enqueueProducts(db,context.identity,DEV_IMPORT_KEY);
    const outcome = await processProductPage(db,context.identity,(query,options) =>
      context.admin.graphql(query,{...options,tries:1}),runId);
    return {outcome};
  } catch (error) {
    // Do not send upstream errors, merchant data or credential details to the browser.
    if (error instanceof Error && ["identity-mismatch","lifecycle-pending","stale-lease"].includes(error.message)) {
      return {outcome:"paused"};
    }
    return {outcome:"unavailable"};
  }
}
