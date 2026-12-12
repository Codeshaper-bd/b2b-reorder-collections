import { createHash } from "node:crypto";

const validId = value => Number.isSafeInteger(value) && value > 0;
const validDomain = value => typeof value === "string" && /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(value);
const invalid = () => new Response("Invalid privacy event", { status: 400 });

// Only called after Shopify's official webhook authentication. Never retain raw
// payloads, email addresses, phone numbers, access tokens or unsigned timestamps.
export function parsePrivacyEvent(topic, shop, payload) {
  if (!["CUSTOMERS_DATA_REQUEST", "CUSTOMERS_REDACT", "SHOP_REDACT"].includes(topic) ||
      !payload || typeof payload !== "object" || !validDomain(shop) ||
      payload.shop_domain !== shop || !validId(payload.shop_id)) throw invalid();

  const shopifyShopId = "gid://shopify/Shop/" + payload.shop_id;
  const isShop = topic === "SHOP_REDACT";
  const request = topic === "CUSTOMERS_DATA_REQUEST";
  const orderIds = isShop ? [] : payload[request ? "orders_requested" : "orders_to_redact"];
  if (!Array.isArray(orderIds) || orderIds.some(id => !validId(id))) throw invalid();
  if (isShop && (payload.customer || payload.data_request || payload.orders_requested || payload.orders_to_redact)) throw invalid();
  if (!isShop && (!payload.customer || typeof payload.customer !== "object")) throw invalid();
  const customer = payload.customer?.id;
  if (customer != null && !validId(customer)) throw invalid();
  if (request && !validId(payload.data_request?.id)) throw invalid();
  if (!request && payload.data_request != null) throw invalid();
  if (!isShop && payload[request ? "orders_to_redact" : "orders_requested"] != null) throw invalid();
  const orderGids = [...new Set(orderIds.map(id => "gid://shopify/Order/" + id))].sort();
  const customerId = customer == null ? null : "gid://shopify/Customer/" + customer;
  const requestId = request ? String(payload.data_request.id) : null;
  // Customer identifiers are necessary for privacy reconciliation. An email-only
  // payload has no stored email mapping in this app; hash email only for dedup.
  const emailDigest = customerId === null && !isShop && typeof payload.customer.email === "string"
    ? createHash("sha256").update(payload.customer.email).digest("hex") : null;
  const dedupKey = createHash("sha256").update(JSON.stringify([
    topic, shopifyShopId, shop, customerId, requestId, orderGids, emailDigest,
  ])).digest("hex");
  return { topic, shop, shopifyShopId, customerId, requestId, orderGids, dedupKey };
}
