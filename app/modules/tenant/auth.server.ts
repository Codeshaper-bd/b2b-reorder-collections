import { authenticate } from "../../shopify.server";
import db from "../../db.server";
import { scopedRepository } from "./repository.server";
import { provisionWorkspace } from "./lifecycle.server";

export async function authenticateTenantContext(request: Request) {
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
  const tenant = await db.shop.findUnique({where:{domain:session.shop},select:{id:true,shopifyShopId:true,installationId:true}});
  if (!tenant || tenant.shopifyShopId!==shop.id || tenant.installationId!==installation.id) throw new Response("Identity changed", {status:409});
  return { repository:await scopedRepository(db, session.shop), admin, domain:session.shop,
    identity:{shopId:tenant.id,installationId:installation.id}, scope:session.scope ?? "" };
}

export async function authenticateTenant(request: Request) {
  return (await authenticateTenantContext(request)).repository;
}
