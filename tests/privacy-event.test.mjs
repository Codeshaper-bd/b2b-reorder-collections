import test from "node:test";
import assert from "node:assert/strict";
import {parsePrivacyEvent} from "../app/modules/tenant/privacy-event.mjs";

const shop = "synthetic.myshopify.com";
const payload = {shop_id: 1, shop_domain: shop, orders_requested: [9, 7, 9],
  customer: {id: 2, email: "synthetic@example.test", phone: "000"}, data_request: {id: 3}};

test("privacy intake normalizes order IDs and deduplicates a replay without retaining contact data", () => {
  const event = parsePrivacyEvent("CUSTOMERS_DATA_REQUEST", shop, payload);
  assert.deepEqual(event.orderGids, ["gid://shopify/Order/7", "gid://shopify/Order/9"]);
  assert.equal(event.customerId, "gid://shopify/Customer/2");
  assert.equal(event.requestId, "3");
  assert.equal(event.dedupKey, parsePrivacyEvent("CUSTOMERS_DATA_REQUEST", shop,
    {...payload, orders_requested: [7, 9]}).dedupKey);
  assert.doesNotMatch(JSON.stringify(event), /synthetic@example|phone/);
  assert.notEqual(event.dedupKey, parsePrivacyEvent("CUSTOMERS_DATA_REQUEST", shop,
    {...payload, data_request: {id: 4}}).dedupKey);
});

test("privacy intake validates topic shape and signed shop identity", () => {
  const shopPayload = {shop_id: 1, shop_domain: shop};
  assert.equal(parsePrivacyEvent("SHOP_REDACT", shop, shopPayload).topic, "SHOP_REDACT");
  const redact = {...shopPayload, orders_to_redact: [1], customer: {id: 2}};
  assert.equal(parsePrivacyEvent("CUSTOMERS_REDACT", shop, redact).orderGids.length, 1);
  for (const [topic, body] of [
    ["SHOP_REDACT", payload], ["CUSTOMERS_REDACT", payload],
    ["CUSTOMERS_DATA_REQUEST", {...payload, shop_domain: "foreign.myshopify.com"}],
    ["CUSTOMERS_DATA_REQUEST", {...payload, orders_requested: [Number.MAX_SAFE_INTEGER + 1]}],
    ["CUSTOMERS_DATA_REQUEST", {...payload, data_request: {id: 0}}],
    ["APP_UNINSTALLED", shopPayload],
  ]) assert.throws(() => parsePrivacyEvent(topic, shop, body), e => e.status === 400);
});
