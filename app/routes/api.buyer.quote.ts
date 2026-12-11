import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate, unauthenticated } from "../shopify.server";
import db from "../db.server";
import {
  buyerFromToken, calculateBuyerQuote, devQuoteEnabled, quoteScopesGranted,
  readQuoteInput, verifyQuoteInstallation,
} from "../modules/buyer/draft-quote.server.mjs";

async function activeTenant(shop: string) {
  const tenant = await db.shop.findUnique({
    where: { domain: shop },
    select: { id: true, shopifyShopId: true, installationId: true },
  });
  if (!tenant?.shopifyShopId || !tenant.installationId) throw new Error("Installation unavailable");
  const pending = await db.uninstallEvent.findFirst({
    where: { shopId: tenant.id, processedDeliveries: { lt: db.uninstallEvent.fields.deliveries } },
    select: { digest: true },
  });
  if (pending) throw new Error("Installation unavailable");
  return tenant;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { cors } = await authenticate.public.customerAccount(request);
  return cors(new Response(null, { status: 405, headers: { "Cache-Control": "no-store" } }));
}

export async function action({ request }: ActionFunctionArgs) {
  const { cors, sessionToken } = await authenticate.public.customerAccount(request);
  const reply = (body: object, status: number) => cors(Response.json(body, { status, headers: { "Cache-Control": "no-store" } }));
  if (request.method !== "POST") return reply({ error: "Method unavailable" }, 405);
  let buyer;
  try { buyer = buyerFromToken(sessionToken, process.env.SHOPIFY_API_KEY); }
  catch { return reply({ error: "Buyer identity unavailable" }, 403); }
  if (!devQuoteEnabled(process.env, buyer.shop)) return reply({ error: "Quote unavailable" }, 404);
  let input;
  try { input = await readQuoteInput(request); }
  catch { return reply({ error: "Invalid basket" }, 400); }
  try {
    const tenant = await activeTenant(buyer.shop);
    const { session, admin } = await unauthenticated.admin(buyer.shop);
    if (session.shop !== buyer.shop || session.isOnline ||
        !quoteScopesGranted((session.scope ?? "").split(",").map(scope => scope.trim()))) {
      return reply({ error: "Quote unavailable" }, 403);
    }
    const send = (document: string, options: {variables: Record<string, unknown>; tries: number}) =>
      admin.graphql(document, { ...options, signal: AbortSignal.timeout(10000) });
    await verifyQuoteInstallation(send, buyer.shop, tenant);
    const quote = await calculateBuyerQuote(send, buyer.customerId, input);
    const refreshed = await activeTenant(buyer.shop);
    if (refreshed.id !== tenant.id || refreshed.installationId !== tenant.installationId ||
        refreshed.shopifyShopId !== tenant.shopifyShopId) throw new Error("Installation changed");
    await verifyQuoteInstallation(send, buyer.shop, tenant);
    return reply({ quote }, 200);
  } catch {
    // Never return upstream errors, identifiers, tokens, or protected customer fields.
    return reply({ error: "Quote unavailable. Check location, catalog, quantities and granted scopes." }, 409);
  }
}
