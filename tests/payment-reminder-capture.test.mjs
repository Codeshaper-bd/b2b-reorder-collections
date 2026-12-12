import assert from "node:assert/strict";
import test from "node:test";
import { refreshSchedules } from "../app/modules/receivables/repository.server.ts";

test("sandbox capture deduplicates and skips writes after dispute hold or live settlement", async () => {
  const identity = { shopId: "local", installationId: "install", domain: "test.myshopify.com" };
  const id = "gid://shopify/Order/1";
  const locationId = "gid://shopify/CompanyLocation/1";
  let held = false;
  let liveBalance = "10";
  let writeCalls = 0;
  const seen = new Set();
  const order = { id, name: "#1001", locationId, currency: "USD", outstanding: { toString: () => "10", equals: () => true } };
  const tx = {
    $queryRaw: async (query) => query.join("").includes("FOR UPDATE")
      ? [{ installationId: identity.installationId }] : [{ now: new Date("2026-12-12T10:00Z") }],
    uninstallEvent: { fields: { deliveries: "deliveries" }, count: async () => 0 },
    order: { findUnique: async () => ({ ...order, reminderDisputeHeld: held, reminderDisputeInstallationId: "install" }), update: async () => {} },
    paymentSchedule: { findFirst: async () => null, deleteMany: async () => {}, createMany: async () => {} },
    paymentReminderCapture: { createMany: async ({ data, skipDuplicates }) => {
      writeCalls++;
      assert.equal(skipDuplicates, true);
      assert.equal(data.length, 1);
      assert.match(data[0].body, /open order #1001/);
      assert.match(data[0].body, /https:\/\/test.myshopify.com\/account$/);
      const [{ shopId, installationId, orderId, scheduleId, phase }] = data;
      const key = JSON.stringify([shopId, installationId, orderId, scheduleId, phase]);
      if (seen.has(key)) return { count: 0 };
      seen.add(key);
      return { count: 1 };
    } },
  };
  const db = {
    order: tx.order,
    shop: { findUnique: async () => ({ ...identity, shopifyShopId: "gid://shopify/Shop/1" }) },
    $transaction: run => run(tx),
  };
  const send = async () => Response.json({ data: {
    shop: { id: "gid://shopify/Shop/1", myshopifyDomain: identity.domain, customerAccountsV2: { customerAccountsVersion: "NEW_CUSTOMER_ACCOUNTS", url: "https://test.myshopify.com/account" } },
    currentAppInstallation: { id: "install", accessScopes: [{ handle: "read_orders" }, { handle: "read_payment_terms" }] },
    order: { id, updatedAt: "2026-12-12T09:00Z", purchasingEntity: { __typename: "PurchasingCompany", location: { id: locationId } },
      totalOutstandingSet: { shopMoney: { amount: liveBalance, currencyCode: "USD" } },
      paymentTerms: { paymentSchedules: { nodes: [{ id: "gid://shopify/PaymentSchedule/1", dueAt: "2026-12-11T00:00Z",
        completedAt: null, totalBalance: { amount: "10", currencyCode: "USD" }, balanceDue: { amount: liveBalance, currencyCode: "USD" } }],
        pageInfo: { hasNextPage: false } } } },
  } });
  assert.equal((await refreshSchedules(db, identity, id, send, true)).capturedCount, 1);
  assert.equal((await refreshSchedules(db, identity, id, send, true)).capturedCount, 0);
  held = true;
  assert.equal((await refreshSchedules(db, identity, id, send, true)).preview.status, "dispute-hold");
  held = false;
  liveBalance = "0";
  await assert.rejects(refreshSchedules(db, identity, id, send, true), /order-changed/);
  assert.equal(writeCalls, 2);
});
