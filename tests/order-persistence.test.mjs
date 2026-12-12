import assert from "node:assert/strict";
import test from "node:test";
import { persistCompleteOrder } from "../app/modules/sync/order-persistence.server.ts";

const identity = { shopId: "synthetic-shop", installationId: "synthetic-installation" };
const money = (amount, currencyCode = "USD") => ({ amount, currencyCode });
const snapshot = {
  id: "gid://shopify/Order/1",
  companyId: "gid://shopify/Company/2",
  locationId: "gid://shopify/CompanyLocation/3",
  name: "#1001",
  orderedAt: new Date("2026-12-08T00:00:00Z"),
  financialStatus: "PAID",
  total: money("20.6900"),
  outstanding: money("0"),
  lines: [{
    id: "gid://shopify/LineItem/4", variantId: null, sku: "SYNTHETIC", quantity: 2,
    originalUnitPrice: money("12.345000000001"), discountedTotal: money("20.690"),
  }],
};

function database({ companyId = snapshot.companyId, foreignLine = null, installationId = identity.installationId } = {}) {
  const orders = new Map();
  const lines = new Map();
  const cancellations = [];
  const db = {
    async $transaction(run) {
      let locked = false;
      const result = await run({
        $queryRaw: async (query, shopId) => {
          if (/FOR UPDATE/.test(query.join(""))) {
            assert.equal(shopId, identity.shopId);
            locked = true;
            return [{ installationId }];
          }
          return [{ now: new Date() }];
        },
        uninstallEvent: { fields: { deliveries: 0 }, count: async () => 0 },
        companyLocation: { findUnique: async ({ where }) => {
          assert.equal(locked, true);
          assert.deepEqual(where.shopId_id, { shopId: identity.shopId, id: snapshot.locationId });
          return { companyId };
        } },
        reorderReminder: { updateMany: async ({where,data}) => {
          assert.equal(locked,true);
          assert.deepEqual(where,{shopId:identity.shopId,locationId:snapshot.locationId,state:"pending",
            anchorOrderId:{not:snapshot.id},anchorOrderedAt:{lte:snapshot.orderedAt}});
          assert.deepEqual(data,{state:"cancelled"});
          cancellations.push(where);
        } },
        orderItem: {
          findFirst: async ({ where }) => {
            assert.equal(where.shopId, identity.shopId);
            assert.deepEqual(where.orderId, { not: snapshot.id });
            return foreignLine;
          },
          upsert: async ({ create, update }) => {
            assert.equal(create.shopId, identity.shopId);
            lines.set(create.id, lines.has(create.id) ? { ...lines.get(create.id), ...update } : create);
          },
        },
        order: { findUnique: async ({where}) => orders.get(where.shopId_id.id) ?? null, upsert: async ({ create, update }) => {
          assert.equal(create.shopId, identity.shopId);
          orders.set(create.id, orders.has(create.id) ? { ...orders.get(create.id), ...update } : create);
        } },
      });
      return result;
    },
  };
  return { db, orders, lines, cancellations };
}

test("complete snapshot retries keep one order and preserve exact historical money", async () => {
  const { db, orders, lines, cancellations } = database();
  assert.equal(await persistCompleteOrder(db, identity, snapshot), "persisted");
  assert.equal(await persistCompleteOrder(db, identity, snapshot), "persisted");
  assert.equal(cancellations.length, 1);
  assert.equal(orders.size, 1);
  assert.equal(lines.size, 1);
  assert.equal(lines.get(snapshot.lines[0].id).originalUnitPrice, "12.345000000001");
  assert.equal(lines.get(snapshot.lines[0].id).currency, "USD");
  assert.equal(lines.get(snapshot.lines[0].id).variantId, null);
});

test("rejects mismatched directory, installation and line owner before writing", async () => {
  const wrongLocation = database({ companyId: "gid://shopify/Company/99" });
  const wrongInstallation = database({ installationId: "reinstalled" });
  const wrongOrder = database({ foreignLine: { id: snapshot.lines[0].id } });
  assert.equal(await persistCompleteOrder(wrongLocation.db, identity, snapshot), "unresolved");
  await assert.rejects(persistCompleteOrder(wrongInstallation.db, identity, snapshot), /identity-mismatch/);
  await assert.rejects(persistCompleteOrder(wrongOrder.db, identity, snapshot), /order-line-owner-mismatch/);
  for (const { orders, lines } of [wrongLocation, wrongInstallation, wrongOrder]) {
    assert.equal(orders.size, 0);
    assert.equal(lines.size, 0);
  }
});

test("rejects mixed currency or excess precision before a transaction", async () => {
  const db = { $transaction: () => assert.fail("invalid data must be rejected before writes") };
  for (const discountedTotal of [money("20.690", "EUR"), money("0.0000000000001")]) {
    await assert.rejects(persistCompleteOrder(db, identity, {
      ...snapshot, lines: [{ ...snapshot.lines[0], discountedTotal }],
    }), /invalid-order-line/);
  }
});
