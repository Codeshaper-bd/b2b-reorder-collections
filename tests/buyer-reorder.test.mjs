import test from "node:test";
import assert from "node:assert/strict";
import {
  buyerContext, getOrderPage, getOrderLines, checkAvailability, setQuantity,
  membershipQuery, ordersQuery, linesQuery, availabilityQuery,
} from "../extensions/buyer-reorder/src/buyer-reorder.mjs";

const gid = (type, id) => `gid://shopify/${type}/${id}`;
const context = buyerContext({ id: "1" }, { company: { id: gid("Company", 2) }, location: { id: gid("CompanyLocation", 3) } });
const conn = (nodes, cursor = null) => ({ nodes, pageInfo: { hasNextPage: cursor !== null, endCursor: cursor } });
const location = { id: context.locationId, name: "Synthetic location" };
const contact = (locations = conn([location])) => ({ id: gid("CompanyContact", 4), company: { id: context.companyId }, locations });
const member = (contacts = conn([contact()])) => ({ customer: { id: context.customerId, companyContacts: contacts } });
const entity = { __typename: "PurchasingCompany", company: { id: context.companyId }, location: { id: context.locationId } };
const order = (id = 5, purchasingEntity = entity) => ({ id: gid("Order", id), name: "#1001", processedAt: "2026-12-01T00:00:00Z", purchasingEntity });
const line = (id = 6, extra = {}) => ({
  id: gid("LineItem", id), title: "Synthetic product", variantId: gid("ProductVariant", 7),
  quantity: 3, giftCard: false, customAttributes: [], group: null, ...extra,
});
const orderPage = (nodes, cursor = null) => ({ companyLocation: { id: context.locationId, orders: conn(nodes, cursor) } });
const linePage = (nodes, cursor = null, purchasingEntity = entity) => ({ order: { ...order(5, purchasingEntity), lineItems: conn(nodes, cursor) } });

function fixture(...results) {
  const requests = [];
  const fetcher = async (url, options) => {
    assert.equal(url, "shopify://customer-account/api/2026-10/graphql.json");
    assert.equal(options.headers.Authorization, undefined);
    requests.push(JSON.parse(options.body));
    assert.ok(results.length, "Unexpected request");
    return { ok: true, json: async () => results.shift() };
  };
  return { fetcher, requests };
}
const data = value => ({ data: value });

test("only authenticated B2B identities with active company location form context", () => {
  assert.equal(buyerContext(null, null), null);
  assert.equal(buyerContext({ id: "1" }, { company: { id: context.companyId } }), null);
  assert.deepEqual(buyerContext({ id: context.customerId }, { company: { id: context.companyId }, location }), context);
});

test("authorized location order page returns safe fields and cursor", async () => {
  const { fetcher, requests } = fixture(data(member()), data(orderPage([order()], "page2")));
  const page = await getOrderPage(fetcher, context);
  assert.deepEqual(page, { locationName: location.name, orders: [{ id: order().id, name: "#1001", processedAt: order().processedAt }], nextCursor: "page2" });
  assert.equal(requests[1].query, ordersQuery);
  assert.deepEqual(requests[1].variables, { locationId: context.locationId, after: null });
});

test("membership paginates through locations before authorizing order history", async () => {
  const first = member(conn([contact(conn([{ id: gid("CompanyLocation", 99), name: "Other" }], "next"))]));
  const { fetcher, requests } = fixture(data(first), data(member()), data(orderPage([])));
  assert.equal((await getOrderPage(fetcher, context)).orders.length, 0);
  assert.equal(requests[1].query, membershipQuery);
  assert.equal(requests[1].variables.locationAfter, "next");
});

test("revoked location or changed customer never requests orders", async () => {
  for (const membership of [member(conn([])), { ...member(), customer: { ...member().customer, id: gid("Customer", 99) } }]) {
    const { fetcher, requests } = fixture(data(membership));
    await assert.rejects(getOrderPage(fetcher, context));
    assert.equal(requests.length, 1);
  }
});

test("personal, cross-location and cross-company order rows fail closed", async () => {
  for (const foreign of [
    { __typename: "Customer" },
    { ...entity, location: { id: gid("CompanyLocation", 99) } },
    { ...entity, company: { id: gid("Company", 99) } },
  ]) {
    const { fetcher } = fixture(data(member()), data(orderPage([order(5, foreign)])));
    await assert.rejects(getOrderPage(fetcher, context), /Order authorization/);
  }
});

test("order pages re-check authorization and validate pagination", async () => {
  const { fetcher, requests } = fixture(data(member()), data(orderPage([order()], "page2")));
  await assert.rejects(getOrderPage(fetcher, context, "page2"), /Invalid pagination/);
  assert.equal(requests[1].variables.after, "page2");
  const partial = fixture({ data: member(), errors: [{ message: "denied" }] });
  await assert.rejects(getOrderPage(partial.fetcher, context), /unavailable/);
});

test("order detail fetch paginates lines, flags removed variants and requires manual custom items", async () => {
  const { fetcher, requests } = fixture(
    data(member()), data(linePage([line()], "more")),
    data(member()), data(linePage([line(8, { variantId: null }), line(9, { customAttributes: [{key: "custom"}] })])),
  );
  const result = await getOrderLines(fetcher, context, order().id);
  assert.deepEqual(result.map(item => item.status), ["unverified", "unavailable", "unavailable"]);
  assert.equal(requests[3].query, linesQuery);
  assert.equal(requests[3].variables.after, "more");
});

test("order detail rejects foreign order and loses all partial results on revoked membership", async () => {
  const foreign = fixture(data(member()), data(linePage([line()], null, { ...entity, location: {id: gid("CompanyLocation", 99)} })));
  await assert.rejects(getOrderLines(foreign.fetcher, context, order().id), /Order authorization/);
  const revoked = fixture(data(member()), data(linePage([line()], "more")), data(member(conn([]))));
  await assert.rejects(getOrderLines(revoked.fetcher, context, order().id), /authorization unavailable/);
});

test("duplicate lines and malformed quantity fail closed", async () => {
  for (const lines of [[line(), line()], [line(8, { quantity: -1 })]]) {
    const { fetcher } = fixture(data(member()), data(linePage(lines)));
    await assert.rejects(getOrderLines(fetcher, context, order().id));
  }
});

test("storefront availability flags unavailable but never asserts company availability", async () => {
  const { fetcher } = fixture(data(member()), data(linePage([line(), line(8, { variantId: gid("ProductVariant", 8) })])));
  const lines = await getOrderLines(fetcher, context, order().id);
  const checked = await checkAvailability(async (query, options) => {
    assert.equal(query, availabilityQuery);
    assert.equal(options.variables.ids.length, 2);
    return { data: { nodes: [{ id: lines[0].variantId, availableForSale: false }, { id: lines[1].variantId, availableForSale: true }] } };
  }, lines);
  assert.deepEqual(checked.map(item => item.status), ["unavailable", "unverified"]);
  assert.deepEqual(await checkAvailability(async () => { throw Error("unavailable"); }, lines), lines);
});

test("quantity edit and remove preserve blocked lines and reject invalid values", async () => {
  const { fetcher } = fixture(data(member()), data(linePage([line(), line(8, { giftCard: true })])));
  const lines = await getOrderLines(fetcher, context, order().id);
  assert.equal(setQuantity(lines, lines[0].id, 8)[0].quantity, 8);
  assert.equal(setQuantity(lines, lines[0].id, 0).length, 1);
  assert.equal(setQuantity(lines, lines[1].id, 9)[1].quantity, 3);
  assert.equal(setQuantity(lines, lines[1].id, 0).length, 1);
  for (const invalid of [NaN, 1.5, -1, 2147483648]) {
    assert.throws(() => setQuantity(lines, lines[0].id, invalid), /valid whole/);
  }
});
