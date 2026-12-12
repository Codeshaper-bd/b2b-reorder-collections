import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { recordUninstall } from "../app/modules/tenant/uninstall-inbox.server.ts";
import { processDirectoryPage, processProductPage, processVariantPage } from "../app/modules/sync/product-worker.server.ts";
import { enqueueOrders, processOrderSyncPage } from "../app/modules/sync/order-worker.server.ts";
import { enqueueDirectoryRun, enqueueProducts, enqueueVariants, claimProductRun, claimVariantRun, commitProductPage, failProductRun } from "../app/modules/sync/persistence.server.ts";

const product = (n, title = "Synthetic") => ({ id: "gid://shopify/Product/" + n, title });

test("PostgreSQL queue persists checkpoints, deduplicates and fences tenants", async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.pathname, "/b2b_test");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  const db = new PrismaClient();
  const suffix = randomUUID();
  const a = {shopId:"sync-a-"+suffix,installationId:"synthetic-install-a"};
  const b = {shopId:"sync-b-"+suffix,installationId:"synthetic-install-b"};
  const rows = identity => db.product.count({where:{shopId:identity.shopId}});
  const state = (identity,id) => db.syncRun.findUniqueOrThrow({where:{shopId_id:{shopId:identity.shopId,id}},include:{checkpoint:true}});
  try {
    for (const identity of [a,b]) await db.shop.create({data:{id:identity.shopId,domain:identity.shopId+".invalid",installationId:identity.installationId}});
    const [id1,id2] = await Promise.all([enqueueProducts(db,a,"initial"),enqueueProducts(db,a,"initial")]);
    assert.equal(id1,id2);
    const claims = await Promise.all([claimProductRun(db,a),claimProductRun(db,a)]);
    assert.equal(claims.filter(Boolean).length,1);
    const first = claims.find(Boolean);
    const bId = await enqueueProducts(db,b,"initial");
    const bLease = await claimProductRun(db,b);
    assert.ok(bLease);
    await commitProductPage(db,bLease,{items:[product(1)],cursor:null,done:true});
    assert.equal((await state(b,bId)).status,"completed");
    await assert.rejects(commitProductPage(db,{...first,shopId:b.shopId,installationId:b.installationId},{items:[product(7)],cursor:null,done:true}),/stale-lease/);
    // Force an actual database constraint failure on the second upsert.
    // This runs only in the guarded synthetic database.
    const marker = "rollback-" + suffix;
    const constraint = "sync_rollback_" + suffix.replace(/-/g,"");
    await db.$executeRawUnsafe(`ALTER TABLE "Product" ADD CONSTRAINT "${constraint}" CHECK ("title" <> '${marker}')`);
    try {
      await assert.rejects(commitProductPage(db,first,{items:[product(1),product(2,marker)],cursor:"c1",done:false}));
    } finally {
      await db.$executeRawUnsafe(`ALTER TABLE "Product" DROP CONSTRAINT "${constraint}"`);
    }
    await assert.rejects(commitProductPage(db,first,{items:[],cursor:"c1",done:false}),/invalid-page/);
    await assert.rejects(commitProductPage(db,first,{items:[product(1),product(1)],cursor:"c1",done:false}),/invalid-row/);
    assert.equal(await rows(a),0);
    assert.equal((await state(a,id1)).checkpoint.cursor,null);
    await db.syncRun.update({where:{shopId_id:{shopId:a.shopId,id:id1}},data:{leaseUntil:new Date(0)}});
    const retry = await claimProductRun(db,a);
    assert.ok(retry);
    assert.notEqual(retry.leaseId,first.leaseId);
    await assert.rejects(commitProductPage(db,first,{items:[product(9)],cursor:null,done:true}),/stale-lease/);
    await commitProductPage(db,retry,{items:[product(1),product(2)],cursor:"c1",done:false});
    assert.equal(await rows(a),2);
    const next = await claimProductRun(db,a);
    assert.equal(next.cursor,"c1");
    await assert.rejects(commitProductPage(db,next,{items:[product(9)],cursor:"c1",done:false}),/repeated-cursor/);
    assert.equal(await rows(a),2);
    const before = Date.now();
    assert.equal(await failProductRun(db,next,"THROTTLED",15000),"retry_wait");
    assert.ok((await state(a,id1)).nextAttemptAt.getTime()>=before+14000);
    const queued = await enqueueProducts(db,a,"another-job");
    assert.equal(await claimProductRun(db,a),null);
    assert.ok((await db.syncThrottle.findUniqueOrThrow({where:{shopId:a.shopId}})).nextEligibleAt.getTime()>=before+14000);
    await db.syncRun.update({where:{shopId_id:{shopId:a.shopId,id:queued}},data:{status:"cancelled"}});
    await db.syncThrottle.update({where:{shopId:a.shopId},data:{nextEligibleAt:new Date(0)}});
    await db.syncRun.update({where:{shopId_id:{shopId:a.shopId,id:id1}},data:{nextAttemptAt:new Date(0)}});
    const resumed = await claimProductRun(db,a);
    assert.equal(resumed.cursor,"c1");
    await commitProductPage(db,resumed,{items:[product(2,"Updated"),product(3)],cursor:null,done:true});
    assert.equal(await rows(a),3);
    assert.equal(await rows(b),1);
    assert.equal((await state(a,id1)).status,"completed");
    const oldId = await enqueueProducts(db,a,"second");
    const oldLease = await claimProductRun(db,a);
    await db.shop.update({where:{id:a.shopId},data:{installationId:"synthetic-reinstalled"}});
    await assert.rejects(commitProductPage(db,oldLease,{items:[product(9)],cursor:null,done:true}),/identity-mismatch/);
    const fresh = {...a,installationId:"synthetic-reinstalled"};
    await enqueueProducts(db,fresh,"second");
    const freshLease = await claimProductRun(db,fresh);
    assert.ok(freshLease);
    assert.equal((await state(a,oldId)).status,"cancelled");
    assert.equal(await failProductRun(db,freshLease,"AUTH"),"blocked");
    assert.equal(await rows(a),3);
  } finally {
    await db.shop.deleteMany({where:{id:{in:[a.shopId,b.shopId]}}});
    await db.$disconnect();
  }
});

test("bounded worker commits only a verified Shopify product page", async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.pathname, "/b2b_test");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  const db = new PrismaClient();
  const suffix = randomUUID();
  const identity = {shopId:"worker-"+suffix,installationId:"gid://shopify/AppInstallation/201"};
  const domain = "worker-"+suffix+".myshopify.com";
  const shopifyShopId = "gid://shopify/Shop/"+BigInt("0x"+suffix.replace(/-/g,"")).toString();
  try {
    await db.shop.create({data:{id:identity.shopId,domain,shopifyShopId,installationId:identity.installationId}});
    const runId = await enqueueProducts(db,identity,"initial");
    const send = async (query, options) => {
      assert.match(query,/products\(first: 25/);
      assert.equal(options.variables.after,null);
      return new Response(JSON.stringify({data:{
        shop:{id:shopifyShopId,myshopifyDomain:domain},
        currentAppInstallation:{id:identity.installationId},
        products:{nodes:[product(1)],pageInfo:{hasNextPage:false,endCursor:"last"}}
      }}),{status:200});
    };
    assert.equal(await processProductPage(db,identity,send),"completed");
    assert.equal(await db.product.count({where:{shopId:identity.shopId}}),1);
    assert.equal((await db.syncRun.findUniqueOrThrow({where:{shopId_id:{shopId:identity.shopId,id:runId}}})).status,"completed");
    await db.syncThrottle.update({where:{shopId:identity.shopId},data:{nextEligibleAt:new Date(0)}});
    await enqueueProducts(db,identity,"foreign");
    const foreign = async () => new Response(JSON.stringify({data:{
      shop:{id:shopifyShopId,myshopifyDomain:"foreign.myshopify.com"},
      currentAppInstallation:{id:identity.installationId},
      products:{nodes:[product(2)],pageInfo:{hasNextPage:false,endCursor:null}}
    }}),{status:200});
    assert.equal(await processProductPage(db,identity,foreign),"blocked");
    assert.equal(await db.product.count({where:{shopId:identity.shopId}}),1);
  } finally {
    await db.shop.deleteMany({where:{id:identity.shopId}});
    await db.$disconnect();
  }
});

test("a targeted manual run cannot claim another job or commit after uninstall delivery", async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.pathname,"/b2b_test");
  assert.ok(["localhost","127.0.0.1"].includes(url.hostname));
  const db = new PrismaClient();
  const suffix = randomUUID();
  const domain = "interlock-"+suffix+".myshopify.com";
  const identity = {shopId:"interlock-"+suffix,installationId:"gid://shopify/AppInstallation/1"};
  const shopifyShopId = "gid://shopify/Shop/789123";
  try {
    await db.shop.create({data:{id:identity.shopId,domain,shopifyShopId,installationId:identity.installationId}});
    const otherId = await enqueueProducts(db,identity,"unrelated");
    const targetId = await enqueueProducts(db,identity,"manual");
    const lease = await claimProductRun(db,identity,targetId);
    assert.equal(lease.runId,targetId);
    assert.equal((await db.syncRun.findUniqueOrThrow({where:{shopId_id:{shopId:identity.shopId,id:otherId}}})).status,"queued");
    await recordUninstall(db,domain,"APP_UNINSTALLED",JSON.stringify({id:789123,myshopify_domain:domain}));
    await assert.rejects(commitProductPage(db,lease,{items:[product(9)],cursor:null,done:true}),/lifecycle-pending/);
    assert.equal(await db.product.count({where:{shopId:identity.shopId}}),0);
    assert.equal((await db.syncCheckpoint.findUniqueOrThrow({where:{shopId_runId:{shopId:identity.shopId,runId:targetId}}})).completed,false);
  } finally {
    await db.shop.deleteMany({where:{id:identity.shopId}});
    await db.$disconnect();
  }
});

test("variant worker resumes by cursor and upserts variant IDs without collapsing duplicate SKUs", async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.pathname, "/b2b_test");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  const db = new PrismaClient();
  const suffix = randomUUID();
  const identity = { shopId: "variants-" + suffix, installationId: "gid://shopify/AppInstallation/42" };
  const domain = "variants-" + suffix + ".myshopify.com";
  const shopifyShopId = "gid://shopify/Shop/42";
  try {
    await db.shop.create({ data: { id: identity.shopId, domain, shopifyShopId, installationId: identity.installationId } });
    const parentId = "gid://shopify/Product/1";
    const missingId = "gid://shopify/ProductVariant/9";
    const otherShop = identity.shopId + "-other";
    await db.shop.create({ data: { id: otherShop, domain: otherShop + ".myshopify.com" } });
    for (const shopId of [identity.shopId, otherShop]) {
      await db.product.create({ data: { shopId, id: parentId, title: "Previously imported parent" } });
      await db.productVariant.create({ data: { shopId, id: missingId, productId: parentId, sku: "OLD" } });
    }
    const getOldVariant = (shopId = identity.shopId) =>
      db.productVariant.findUniqueOrThrow({ where: { shopId_id: { shopId, id: missingId } } });
    const resetThrottle = () => db.syncThrottle.update({
      where: { shopId: identity.shopId }, data: { nextEligibleAt: new Date(0) },
    });
    const unrelated = await enqueueProducts(db, identity, "catalog");
    const runId = await enqueueVariants(db, identity, "catalog");
    assert.notEqual(runId, unrelated);
    assert.equal(await enqueueVariants(db, identity, "catalog"), runId);
    assert.equal(await claimVariantRun(db, identity, unrelated), null);
    await assert.rejects(enqueueVariants(db, identity, "another-scan"), /variant-scan-in-progress/);
    const variant = (id, sku) => ({
      id: "gid://shopify/ProductVariant/" + id, sku,
      product: { id: "gid://shopify/Product/1", title: "Synthetic parent" },
    });
    const response = (nodes, hasNextPage, endCursor) => Response.json({ data: {
      shop: { id: shopifyShopId, myshopifyDomain: domain },
      currentAppInstallation: { id: identity.installationId },
      productVariants: { nodes, pageInfo: { hasNextPage, endCursor } },
    } });
    assert.equal(await processVariantPage(db, identity, async (query, { variables }) => {
      assert.match(query, /productVariants\(first: 25/);
      assert.equal(variables.after, null);
      return response([variant(1, "DUP"), variant(2, "DUP")], true, "page-1");
    }, runId), "page-committed");
    assert.equal((await getOldVariant()).missingFromCatalog, false);
    await resetThrottle();
    assert.equal(await processVariantPage(db, identity, async (_, { variables }) => {
      assert.equal(variables.after, "page-1");
      return response([variant(1, "DUP"), variant(3, null)], false, null);
    }, runId), "completed");
    const variants = await db.productVariant.findMany({ where: { shopId: identity.shopId }, orderBy: { id: "asc" } });
    assert.deepEqual(variants.filter(row => !row.missingFromCatalog).map(row => row.sku), ["DUP", "DUP", null]);
    assert.equal((await getOldVariant()).missingFromCatalog, true);
    assert.equal((await getOldVariant()).sku, "OLD");
    assert.equal((await getOldVariant(otherShop)).missingFromCatalog, false);
    assert.equal(await db.product.count({ where: { shopId: identity.shopId } }), 1);
    assert.equal(await db.syncRun.findUniqueOrThrow({ where: { shopId_id: { shopId: identity.shopId, id: unrelated } } }).then(run => run.status), "queued");
    assert.equal(await processVariantPage(db, identity, async () => assert.fail("completed run must not fetch again"), runId), "idle");
    const recoveryRun = await enqueueVariants(db, identity, "reappearance");
    await resetThrottle();
    assert.equal(await processVariantPage(db, identity, async () =>
      response([variant(1, "DUP"), variant(2, "DUP"), variant(3, null), variant(9, "NEW")], false, null),
    recoveryRun), "completed");
    assert.equal((await getOldVariant()).missingFromCatalog, false);
    assert.equal((await getOldVariant()).sku, "NEW");
  } finally {
    await db.shop.deleteMany({ where: { id: { in: [identity.shopId, identity.shopId + "-other"] } } });
    await db.$disconnect();
  }
});

test("directory workers resume independently and bind locations to companies within the same shop", async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.pathname, "/b2b_test");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  const db = new PrismaClient();
  const shopId = "directory-" + randomUUID();
  const otherShop = shopId + "-other";
  const domain = shopId + ".myshopify.com";
  const shopifyShopId = "gid://shopify/Shop/75";
  const installationId = "gid://shopify/AppInstallation/28";
  const identity = { shopId, installationId };
  const company = { id: "gid://shopify/Company/10", name: "Synthetic company" };
  const location = { id: "gid://shopify/CompanyLocation/19", name: "Synthetic location", company };
  const response = (connection, nodes, endCursor = null, installation = installationId) =>
    Response.json({ data: {
      shop: { id: shopifyShopId, myshopifyDomain: domain },
      currentAppInstallation: { id: installation },
      [connection]: { nodes, pageInfo: { endCursor, hasNextPage: endCursor !== null } },
    } });
  try {
    await db.shop.create({ data: { id: shopId, domain, shopifyShopId, installationId } });
    await db.shop.create({ data: { id: otherShop, domain: otherShop + ".invalid" } });
    await db.company.create({ data: { shopId: otherShop, id: company.id, name: "Other tenant" } });
    const companies = await enqueueDirectoryRun(db, identity, "companies", "directory");
    const locations = await enqueueDirectoryRun(db, identity, "locations", "directory");
    assert.notEqual(companies, locations);
    assert.equal(await processDirectoryPage(db, identity, async () => assert.fail("wrong run"), "locations", companies), "idle");
    assert.equal(await processDirectoryPage(db, identity, async (query, { variables }) => {
      assert.match(query, /companies\(first: 25/);
      assert.equal(variables.after, null);
      return response("companies", [company], "company-page-1");
    }, "companies", companies), "page-committed");
    const resetThrottle = () => db.syncThrottle.update({ where: { shopId }, data: { nextEligibleAt: new Date(0) } });
    await resetThrottle();
    assert.equal(await processDirectoryPage(db, identity, async (query, { variables }) => {
      assert.match(query, /companyLocations\(first: 25/);
      assert.equal(variables.after, null);
      return response("companyLocations", [location]);
    }, "locations", locations), "completed");
    await resetThrottle();
    assert.equal(await processDirectoryPage(db, identity, async (_, { variables }) => {
      assert.equal(variables.after, "company-page-1");
      return response("companies", [company]);
    }, "companies", companies), "completed");
    const stored = await db.companyLocation.findUniqueOrThrow({
      where: { shopId_id: { shopId, id: location.id } }, include: { company: true },
    });
    assert.equal(stored.company.shopId, shopId);
    assert.equal(stored.company.name, company.name);
    assert.equal(await db.company.count({ where: { shopId } }), 1);
    assert.equal(await db.companyLocation.count({ where: { shopId: otherShop } }), 0);
    assert.equal((await db.company.findUniqueOrThrow({ where: { shopId_id: { shopId: otherShop, id: company.id } } })).name, "Other tenant");
    await resetThrottle();
    const foreign = await enqueueDirectoryRun(db, identity, "locations", "foreign");
    assert.equal(await processDirectoryPage(db, identity, async () =>
      response("companyLocations", [{ ...location, name: "Foreign change" }], null, "gid://shopify/AppInstallation/99"),
    "locations", foreign), "blocked");
    assert.equal((await db.companyLocation.findUniqueOrThrow({ where: { shopId_id: { shopId, id: location.id } } })).name, location.name);
  } finally {
    await db.shop.deleteMany({ where: { id: { in: [shopId, otherShop] } } });
    await db.$disconnect();
  }
});

test("B2B worker resumes an interrupted line page before advancing the order cursor", async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.pathname, "/b2b_test");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  const db = new PrismaClient();
  const suffix = randomUUID();
  const shopId = "orders-" + suffix;
  const domain = shopId + ".myshopify.com";
  const gid = (type, n) => "gid://shopify/" + type + "/" + n;
  const shopifyShopId = gid("Shop", 901);
  const installationId = gid("AppInstallation", 902);
  const identity = { shopId, installationId };
  const companyId = gid("Company", 903);
  const locationId = gid("CompanyLocation", 904);
  const orderId = gid("Order", 905);
  const updatedAt = "2026-12-08T00:00:00Z";
  const purchasingEntity = { __typename: "PurchasingCompany", company: { id: companyId }, location: { id: locationId } };
  const money = amount => ({ shopMoney: { amount, currencyCode: "USD" } });
  const header = { id: orderId, updatedAt, createdAt: updatedAt, name: "#905",
    displayFinancialStatus: "PAID", purchasingEntity,
    totalPriceSet: money("19.00"), totalOutstandingSet: money("0") };
  const line = n => ({ id: gid("LineItem", n), quantity: 1, sku: null, variant: null,
    originalUnitPriceSet: money("10.000000000001"), discountedTotalSet: money("9.50") });
  const connection = (nodes, endCursor) => ({ nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor } });
  const response = fields => Response.json({ data: {
    shop: { id: shopifyShopId, myshopifyDomain: domain },
    currentAppInstallation: { id: installationId, accessScopes: [{ handle: "read_orders" }] }, ...fields,
  } });

  try {
    await db.shop.create({ data: { id: shopId, domain, shopifyShopId, installationId } });
    await db.company.create({ data: { shopId, id: companyId, name: "Synthetic company" } });
    await db.companyLocation.create({ data: { shopId, id: locationId, companyId, name: "Synthetic location" } });
    const runId = await enqueueOrders(db, identity, "synthetic-order-sync");
    const key = { shopId_id: { shopId, id: runId } };
    const checkpoint = () => db.syncCheckpoint.findUniqueOrThrow({ where: { shopId_runId: { shopId, runId } } });
    const step = async (variables, getResponse) => {
      await db.syncThrottle.deleteMany({ where: { shopId } });
      await db.syncRun.update({ where: key, data: { nextAttemptAt: new Date(0) } });
      return processOrderSyncPage(db, identity, (_, options) => {
        assert.deepEqual(options.variables, variables);
        return getResponse();
      }, runId);
    };
    const visibleOrders = () => db.order.count({ where: { shopId } });

    assert.equal(await step({ after: null }, () => response({ orders: connection([header], "order-next") })), "page-committed");
    assert.equal(await step({ orderId, after: null }, () => response({
      order: { ...header, lineItems: connection([line(1)], "line-next") },
    })), "page-committed");
    assert.equal(await visibleOrders(), 0);
    assert.equal((await checkpoint()).cursor, null);
    assert.equal((await checkpoint()).orderWork.lineCursor, "line-next");

    assert.equal(await step({ orderId, after: "line-next" }, () => new Response(null, { status: 503 })), "retry_wait");
    assert.equal((await checkpoint()).orderWork.lineCursor, "line-next");
    assert.equal(await visibleOrders(), 0);
    assert.equal(await step({ orderId, after: "line-next" }, () => response({
      order: { ...header, lineItems: connection([line(2)], null) },
    })), "page-committed");
    assert.equal(await visibleOrders(), 1);
    const rows = await db.orderItem.findMany({ where: { shopId, orderId }, orderBy: { id: "asc" } });
    assert.equal(rows.length, 2);
    assert.equal(rows[0].originalUnitPrice.toString(), "10.000000000001");
    assert.equal(rows[0].discountedTotal.plus(rows[1].discountedTotal).toString(), "19");
    assert.equal((await checkpoint()).cursor, "order-next");
    assert.equal((await checkpoint()).orderWork, null);

    assert.equal(await step({ after: "order-next" }, () => response({ orders: connection([], null) })), "completed");
    assert.equal((await checkpoint()).completed, true);
    const coverage = await db.syncRun.findUniqueOrThrow({ where: key });
    assert.equal(coverage.orderHistoryAccess, "standard");
    assert.equal(coverage.orderHistoryCount, 1);
    assert.equal(coverage.orderHistoryOldestAt.toISOString(), new Date(updatedAt).toISOString());
    assert.equal(coverage.orderHistoryNewestAt.toISOString(), new Date(updatedAt).toISOString());
  } finally {
    await db.order.deleteMany({ where: { shopId } });
    await db.shop.deleteMany({ where: { id: shopId } });
    await db.$disconnect();
  }
});
