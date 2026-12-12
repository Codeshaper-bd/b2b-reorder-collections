import db from "../../db.server";
import { authenticateTenantContext } from "../tenant/auth.server";
import { enqueueDirectoryRun, enqueueProducts, enqueueVariants, type DirectoryResource } from "./persistence.server";
import { processDirectoryPage, processProductPage, processVariantPage } from "./product-worker.server";
import { enqueueOrders, processOrderSyncPage } from "./order-worker.server";
import { canUseDevImport, DEV_IMPORT_KEY } from "./dev-import-policy.mjs";

type Context = Awaited<ReturnType<typeof authenticateTenantContext>>;
function directoryImport(resource: DirectoryResource) {
  const enqueue: typeof enqueueProducts = (db, identity, key) => enqueueDirectoryRun(db, identity, resource, key);
  const process: typeof processVariantPage = (db, identity, send, runId) =>
    processDirectoryPage(db, identity, send, resource, runId);
  return { key: "dev-directory-import-v1", intent: "import-directory-page", enqueue, process };
}

const imports = {
  products: { key: DEV_IMPORT_KEY, intent: "import-product-page", enqueue: enqueueProducts, process: processProductPage },
  variants: { key: "dev-variant-import-v1", intent: "import-variant-page", enqueue: enqueueVariants, process: processVariantPage },
  companies: directoryImport("companies"),
  locations: directoryImport("locations"),
  orders: { key: "dev-order-import-v1", intent: "import-order-page", enqueue: enqueueOrders, process: processOrderSyncPage },
} as const;
type Resource = keyof typeof imports;
export function devImportEnabled(context: Context, resource: Resource = "products") {
  return canUseDevImport(process.env,context.domain,context.scope,resource);
}

export async function devImportStatus(context: Context, resource: Resource = "products") {
  if (!devImportEnabled(context, resource)) return null;
  const { shopId, installationId } = context.identity;
  const run = await db.syncRun.findUnique({
    where:{shopId_installationId_resource_idempotencyKey:{shopId,installationId,resource,idempotencyKey:imports[resource].key}},
    select:{status:true,pageCount:true,nextAttemptAt:true},
  });
  return {status:run?.status ?? "not-started",pageCount:run?.pageCount ?? 0};
}

// No background work. One page maximum; the request is authenticated by Shopify.
async function runDevImport(request: Request, resource: Resource) {
  if (request.method !== "POST") throw new Response("Method not allowed",{status:405});
  const context = await authenticateTenantContext(request);
  if (!devImportEnabled(context, resource)) throw new Response("Import unavailable",{status:403});
  const config = imports[resource];
  const form = await request.formData();
  if (form.get("intent") !== config.intent) throw new Response("Invalid action",{status:400});
  try {
    const runId = await config.enqueue(db,context.identity,config.key);
    const outcome = await config.process(db,context.identity,(query,options) =>
      context.admin.graphql(query,{...options,tries:1}),runId);
    return {outcome};
  } catch (error) {
    // Do not send upstream errors, merchant data or credential details to the browser.
    if (error instanceof Error && ["identity-mismatch","lifecycle-pending","stale-lease","variant-scan-in-progress"].includes(error.message)) {
      return {outcome:"paused"};
    }
    return {outcome:"unavailable"};
  }
}

export function runDevProductImport(request: Request) {
  return runDevImport(request, "products");
}

export function runDevVariantImport(request: Request) {
  return runDevImport(request, "variants");
}

export function runDevDirectoryImport(request: Request, resource: DirectoryResource) {
  return runDevImport(request, resource);
}

export function runDevOrderImport(request: Request) {
  return runDevImport(request, "orders");
}
