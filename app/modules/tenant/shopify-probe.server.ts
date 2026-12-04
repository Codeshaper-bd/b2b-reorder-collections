import type { InstallationObservation } from "./reconcile.server";

export async function probeInstallation(shop: string, token: string, send = fetch): Promise<InstallationObservation> {
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop) || !token) return {kind:"indeterminate"};
  try {
    const response = await send("https://" + shop + "/admin/api/2026-10/graphql.json", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: {"Content-Type":"application/json", "X-Shopify-Access-Token":token},
      body: JSON.stringify({query:"query ReconcileInstallation { shop { id myshopifyDomain } currentAppInstallation { id } }"}),
    });
    if (response.status === 401) return {kind:"unauthorized"};
    if (!response.ok) return {kind:"indeterminate"};
    const result = await response.json();
    const identity = result?.data?.shop, installation = result?.data?.currentAppInstallation;
    if (result?.errors?.length || identity?.myshopifyDomain !== shop ||
        typeof identity?.id !== "string" || !/^gid:\/\/shopify\/Shop\/\d+$/.test(identity.id) ||
        typeof installation?.id !== "string" || !/^gid:\/\/shopify\/AppInstallation\/\d+$/.test(installation.id)) return {kind:"indeterminate"};
    return {kind:"active",shopifyShopId:identity.id,installationId:installation.id};
  } catch { return {kind:"indeterminate"}; }
}
