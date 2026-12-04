import { authenticate } from "../../shopify.server";
import db from "../../db.server";
import { scopedRepository } from "./repository.server";
import { provisionWorkspace } from "./lifecycle.server";

export async function authenticateTenant(request: Request) {
  const { session, admin } = await authenticate.admin(request);
  const response = await admin.graphql("#graphql\nquery TenantIdentity { shop { id myshopifyDomain } currentAppInstallation { id } }");
  if (!response.ok) throw new Response("Identity unavailable", { status: 503 });
  const result: { errors?: unknown[]; data?: { shop?: { id?: string; myshopifyDomain?: string }; currentAppInstallation?: { id?: string } } } = await response.json();
  const shop = result.data?.shop;
  const installation = result.data?.currentAppInstallation;
  if (result.errors?.length || shop?.myshopifyDomain !== session.shop ||
      !/^gid:\/\/shopify\/Shop\/\d+$/.test(shop?.id ?? "") ||
      !/^gid:\/\/shopify\/AppInstallation\/\d+$/.test(installation?.id ?? "")) {
    throw new Response("Identity unavailable", { status: 403 });
  }
  if (!shop?.id || !installation?.id) throw new Response("Identity unavailable", { status: 403 });
  await provisionWorkspace(db, session.shop);
  // Never replace an existing stable shop identity with a different identity.
  const bound = await db.shop.updateMany({
    where: { domain: session.shop, OR: [{ shopifyShopId: null }, { shopifyShopId: shop.id }] },
    data: { shopifyShopId: shop.id, installationId: installation.id },
  });
  if (bound.count !== 1) throw new Response("Identity conflict", { status: 403 });
  return scopedRepository(db, session.shop);
}
