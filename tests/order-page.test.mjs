import assert from "node:assert/strict";
import test from "node:test";
import { fetchOrderLinePage, fetchOrderPage } from "../app/modules/sync/order-page.mjs";

const gid = (type, id = 1) => `gid://shopify/${type}/${id}`;
const tenant = {
  shopifyShopId: gid("Shop"),
  domain: "synthetic.myshopify.com",
  installationId: gid("AppInstallation"),
};
const purchasingEntity = {
  __typename: "PurchasingCompany",
  company: { id: gid("Company") },
  location: { id: gid("CompanyLocation") },
};
const updatedAt = "2026-12-01T01:00:00Z";
const orderNode = {
  id: gid("Order"), createdAt: "2026-12-01T00:00:00Z", updatedAt, purchasingEntity,
  name: "#1001", displayFinancialStatus: "PAID",
  totalPriceSet: { shopMoney: { amount: "20.690", currencyCode: "USD" } },
  totalOutstandingSet: { shopMoney: { amount: "0", currencyCode: "USD" } },
};
const order = {
  id: orderNode.id, updatedAt, classification: "b2b",
  companyId: purchasingEntity.company.id, locationId: purchasingEntity.location.id,
};
const money = (amount, currencyCode = "USD") => ({ shopMoney: { amount, currencyCode } });
const line = {
  id: gid("LineItem"), quantity: 2, sku: "SYNTHETIC", variant: null,
  originalUnitPriceSet: money("12.345"), discountedTotalSet: money("20.690"),
};
const connection = (nodes, endCursor = null) => ({
  nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor },
});
const reply = (fields, installationId = tenant.installationId) => Response.json({
  data: {
    shop: { id: tenant.shopifyShopId, myshopifyDomain: tenant.domain },
    currentAppInstallation: { id: installationId, accessScopes: [{ handle: "read_orders" }] },
    ...fields,
  },
});
const orderWithLines = (lines, override = {}) => ({
  id: order.id, updatedAt, purchasingEntity, lineItems: lines, ...override,
});

test("order page distinguishes B2B, retail, and unresolved entries", async () => {
  const result = await fetchOrderPage((query, { variables }) => {
    assert.deepEqual(variables, { after: "order-page-1" });
    assert.doesNotMatch(query, /\b(contact|email|phone|customer)\b/i);
    return reply({ orders: connection([
      orderNode,
      { ...orderNode, id: gid("Order", 2), purchasingEntity: { __typename: "Customer" } },
      { ...orderNode, id: gid("Order", 3), purchasingEntity: null },
      { ...orderNode, id: gid("Order", 4), purchasingEntity: { ...purchasingEntity, location: null } },
    ], "order-page-2") });
  }, tenant, "order-page-1");
  assert.equal(result.ok, true);
  assert.deepEqual(result.page.items.map(item => item.classification), ["b2b", "retail", "retail", "unresolved"]);
  assert.deepEqual(result.page.items[0], {
    ...order, createdAt: orderNode.createdAt, name: orderNode.name, financialStatus: "PAID",
    total: orderNode.totalPriceSet.shopMoney, outstanding: orderNode.totalOutstandingSet.shopMoney,
  });
  assert.equal(result.page.cursor, "order-page-2");
});

test("line pages bind to their order and retain decimals and deleted variants", async () => {
  const send = (query, { variables }) => {
    assert.match(query, /order\(id: \$orderId\)/);
    assert.deepEqual(variables, { orderId: order.id, after: "line-page-1" });
    return reply({ order: orderWithLines(connection([line])) });
  };
  const result = await fetchOrderLinePage(send, tenant, order, "line-page-1");
  assert.deepEqual(await fetchOrderLinePage(send, tenant, order, "line-page-1"), result);
  assert.deepEqual(result.page, {
    items: [{
      id: line.id, quantity: 2, sku: "SYNTHETIC", variantId: null,
      originalUnitPrice: { amount: "12.345", currencyCode: "USD" },
      discountedTotal: { amount: "20.690", currencyCode: "USD" },
    }],
    done: true, cursor: null, historyAccess: "standard",
  });
});

test("wrong installation, wrong order, or changed company location returns no lines", async () => {
  const cases = [
    [orderWithLines(connection([line])), gid("AppInstallation", 2), "AUTH"],
    [orderWithLines(connection([line]), { id: gid("Order", 2) }), tenant.installationId, "INVALID_PAGE"],
    [orderWithLines(connection([line]), { updatedAt: "2026-12-02T01:00:00Z" }), tenant.installationId, "INVALID_PAGE"],
    [orderWithLines(connection([line]), {
      purchasingEntity: { ...purchasingEntity, location: { id: gid("CompanyLocation", 2) } },
    }), tenant.installationId, "INVALID_PAGE"],
  ];
  for (const [node, installationId, code] of cases) {
    const result = await fetchOrderLinePage(() => reply({ order: node }, installationId), tenant, order, null);
    assert.equal(result.ok, false);
    assert.equal(result.code, code);
    assert.equal(result.page, undefined);
  }
});

test("duplicate IDs, repeated cursors and malformed or mismatched money fail closed", async () => {
  const invalid = [
    connection([line, line]),
    connection([line], "repeat"),
    connection([{ ...line, originalUnitPriceSet: money(12.345) }]),
    connection([{ ...line, discountedTotalSet: money("20.690", "EUR") }]),
  ];
  for (const lines of invalid) {
    const result = await fetchOrderLinePage(
      () => reply({ order: orderWithLines(lines) }), tenant, order, "repeat",
    );
    assert.equal(result.code, "INVALID_PAGE");
    assert.equal(result.page, undefined);
  }
});

test("the shared transport rejects partial GraphQL responses and honors throttling", async () => {
  const throttled = await fetchOrderPage(
    () => new Response(null, { status: 429, headers: { "Retry-After": "3" } }), tenant, null,
  );
  assert.deepEqual(throttled, { ok: false, code: "THROTTLED", delayMs: 3000 });
  const partial = await fetchOrderPage(() => Response.json({
    errors: [{ extensions: { code: "ACCESS_DENIED" } }],
    data: { orders: connection([orderNode]) },
  }), tenant, null);
  assert.equal(partial.code, "PERMISSION");
  assert.equal(partial.page, undefined);
});

test("order history access is verified from the installation response", async () => {
  for (const [handles, expected] of [
    [["read_orders"], "standard"],
    [["read_orders", "read_all_orders"], "extended"],
    [["read_all_orders"], null],
    [[], null],
  ]) {
    const result = await fetchOrderPage(() => reply({
      orders: connection([]),
      currentAppInstallation: { id: tenant.installationId, accessScopes: handles.map(handle => ({ handle })) },
    }), tenant, null);
    if (expected) assert.equal(result.page.historyAccess, expected);
    else assert.equal(result.code, "PERMISSION");
  }
  const missing = await fetchOrderPage(() => reply({
    orders: connection([]), currentAppInstallation: { id: tenant.installationId },
  }), tenant, null);
  assert.equal(missing.code, "INVALID_PAGE");
});
