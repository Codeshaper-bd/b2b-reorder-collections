import test from "node:test";
import assert from "node:assert/strict";
import { probeBuyerLocation } from "../scripts/buyer-account-probe.mjs";

const gid = (type, id) => `gid://shopify/${type}/${id}`;
const locationId = gid("CompanyLocation", 1);
const companyId = gid("Company", 1);
const connection = (nodes, hasNextPage = false) => ({ nodes, pageInfo: { hasNextPage } });
const context = () => ({
  customer: {
    id: gid("Customer", 1),
    companyContacts: connection([{ company: { id: companyId }, locations: connection([{ id: locationId }]) }]),
  },
});
const orders = () => ({
  companyLocation: {
    id: locationId,
    orders: connection([{
      id: gid("Order", 1),
      purchasingEntity: { __typename: "PurchasingCompany", company: { id: companyId }, location: { id: locationId } },
    }]),
  },
});

function fixture(...envelopes) {
  const requests = [];
  const fetcher = async (url, options) => {
    assert.equal(url, "shopify://customer-account/api/2026-10/graphql.json");
    assert.equal(options.headers.Authorization, undefined);
    requests.push(JSON.parse(options.body));
    assert.ok(envelopes.length, "Unexpected request");
    return { ok: true, json: async () => envelopes.shift() };
  };
  return { fetcher, requests };
}

test("authorized synthetic buyer sees only order count", async () => {
  const { fetcher, requests } = fixture({ data: context() }, { data: orders() });
  assert.deepEqual(await probeBuyerLocation(fetcher, locationId), { authorized: true, orderCount: 1 });
  assert.deepEqual(requests[1].variables, { locationId });
});

test("foreign or revoked location never triggers an order read", async () => {
  const { fetcher, requests } = fixture({ data: context() });
  await assert.rejects(probeBuyerLocation(fetcher, gid("CompanyLocation", 2)), /authorization unavailable/);
  assert.equal(requests.length, 1);
});

test("missing identity and partial graph response fail closed", async () => {
  const absent = fixture({ data: { customer: null } });
  await assert.rejects(probeBuyerLocation(absent.fetcher, locationId), /identity unavailable/);
  const partial = fixture({ data: context(), errors: [{ message: "Denied" }] });
  await assert.rejects(probeBuyerLocation(partial.fetcher, locationId), /complete data/);
});

test("truncated location membership never implies authorization", async () => {
  const data = context();
  data.customer.companyContacts.nodes[0].locations.pageInfo.hasNextPage = true;
  const { fetcher, requests } = fixture({ data });
  await assert.rejects(probeBuyerLocation(fetcher, locationId), /complete small/);
  assert.equal(requests.length, 1);
});

test("cross-location order response and personal order are rejected", async () => {
  for (const entity of [
    { __typename: "PurchasingCompany", company: { id: companyId }, location: { id: gid("CompanyLocation", 2) } },
    { __typename: "Customer" },
  ]) {
    const result = orders();
    result.companyLocation.orders.nodes[0].purchasingEntity = entity;
    const { fetcher } = fixture({ data: context() }, { data: result });
    await assert.rejects(probeBuyerLocation(fetcher, locationId), /purchasing entity mismatch/);
  }
});

test("complete empty authorized order history is valid", async () => {
  const result = orders();
  result.companyLocation.orders.nodes = [];
  const { fetcher } = fixture({ data: context() }, { data: result });
  assert.deepEqual(await probeBuyerLocation(fetcher, locationId), { authorized: true, orderCount: 0 });
});

test("contextual price compares decimal strings and currency without rounding", async () => {
  const { probeLocationPrice, LOCATION_PRICE_QUERY } = await import("../scripts/buyer-account-probe.mjs");
  const variantId = gid("ProductVariant", 3);
  const expected = { variantId, locationId, expectedAmount: "12.3400", expectedCurrency: "USD" };
  const send = async (query, options) => {
    assert.equal(query, LOCATION_PRICE_QUERY);
    assert.deepEqual(options.variables, { variantId, locationId });
    return { ok: true, json: async () => ({ data: { productVariant: {
      id: variantId, contextualPricing: { price: { amount: "12.34", currencyCode: "USD" } },
    } } }) };
  };
  assert.deepEqual(await probeLocationPrice(send, expected), { matched: true });
  await assert.rejects(probeLocationPrice(send, { ...expected, expectedAmount: "12.35" }), /does not match/);
  await assert.rejects(probeLocationPrice(send, { ...expected, expectedCurrency: "EUR" }), /does not match/);
});

test("partial and missing contextual pricing responses fail closed", async () => {
  const { probeLocationPrice } = await import("../scripts/buyer-account-probe.mjs");
  const variantId = gid("ProductVariant", 3);
  const expected = { variantId, locationId, expectedAmount: "12.34", expectedCurrency: "USD" };
  const send = async () => ({ ok: true, json: async () => ({ data: { productVariant: null }, errors: [{ message: "Denied" }] }) });
  await assert.rejects(probeLocationPrice(send, expected), /unavailable/);
});
