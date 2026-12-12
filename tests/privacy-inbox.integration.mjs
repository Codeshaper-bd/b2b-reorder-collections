import test from "node:test";
import assert from "node:assert/strict";
import {PrismaClient} from "@prisma/client";
import {recordPrivacyEvent} from "../app/modules/tenant/privacy-inbox.server.ts";

test("privacy inbox is durable, deduplicated and shop-identity bound", async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.pathname, "/b2b_test");
  assert.equal(url.hostname, "127.0.0.1");
  const db = new PrismaClient();
  const shop = "privacy-fixture.myshopify.com";
  const shopifyShopId = "gid://shopify/Shop/998175";
  const payload = {shop_id: 998175, shop_domain: shop, orders_to_redact: [123], customer: {id: 456}};
  try {
    await db.shop.create({data:{id:shop,domain:shop,shopifyShopId,installationId:"gid://shopify/AppInstallation/1"}});
    await Promise.all([recordPrivacyEvent(db,"CUSTOMERS_REDACT",shop,payload),recordPrivacyEvent(db,"CUSTOMERS_REDACT",shop,payload)]);
    assert.equal(await db.privacyEvent.count({where:{shopifyShopId}}),1);
    await assert.rejects(recordPrivacyEvent(db,"CUSTOMERS_REDACT",shop,{...payload,shop_id:123}),e=>e.status===403);
    await db.shop.update({where:{id:shop},data:{installationId:"gid://shopify/AppInstallation/2"}});
    await recordPrivacyEvent(db,"CUSTOMERS_REDACT",shop,payload);
    assert.equal(await db.privacyEvent.count({where:{shopifyShopId}}),2);
  } finally {
    await db.privacyEvent.deleteMany({where:{shopifyShopId}});
    await db.shop.deleteMany({where:{id:shop}});
    await db.$disconnect();
  }
});

import {redactPrivacyEvent,preparePrivacyDataRequest,confirmPrivacyDataDelivery} from "../app/modules/tenant/redaction.server.ts";
import {persistCompleteOrder} from "../app/modules/sync/order-persistence.server.ts";
import {enqueueOrders,processOrderSyncPage} from "../app/modules/sync/order-worker.server.ts";

test("authorized redaction erases matching order snapshots, fences staging and prevents reimport", async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.pathname,"/b2b_test"); assert.equal(url.hostname,"127.0.0.1");
  const db=new PrismaClient(), shop="erase-fixture.myshopify.com", other="other-erase-fixture.myshopify.com";
  const shopifyShopId="gid://shopify/Shop/998177", installationId="gid://shopify/AppInstallation/1";
  const orderId="gid://shopify/Order/123", companyId="gid://shopify/Company/2", locationId="gid://shopify/CompanyLocation/3";
  const money={amount:"12.34",currencyCode:"USD"};
  const snapshot={id:orderId,companyId,locationId,name:"#1",orderedAt:new Date(),financialStatus:"PAID",
    total:money,outstanding:{amount:"0",currencyCode:"USD"},lines:[{id:"gid://shopify/LineItem/4",variantId:null,sku:null,quantity:1,originalUnitPrice:money,discountedTotal:money}]};
  const identity={shopId:shop,installationId};
  const authorize=async id=>id===shopifyShopId?"synthetic-operator":null;
  const keyFor=async topic=>{const e=await db.privacyEvent.findFirstOrThrow({where:{shopifyShopId,topic}});return {dedupKey:e.dedupKey,observedGeneration:e.observedGeneration};};
  try {
    for(const domain of [shop,other]){
      await db.shop.create({data:{id:domain,domain,shopifyShopId:domain===shop?shopifyShopId:"gid://shopify/Shop/998178",installationId}});
      await db.company.create({data:{shopId:domain,id:companyId,name:"Fixture"}});
      await db.companyLocation.create({data:{shopId:domain,id:locationId,companyId,name:"Fixture"}});
      assert.equal(await persistCompleteOrder(db,{shopId:domain,installationId},snapshot),"persisted");
    }
    await recordPrivacyEvent(db,"CUSTOMERS_DATA_REQUEST",shop,{shop_id:998177,shop_domain:shop,orders_requested:[123],customer:{id:456},data_request:{id:789}});
    const exportKey=await keyFor("CUSTOMERS_DATA_REQUEST");
    assert.equal((await preparePrivacyDataRequest(db,exportKey,authorize)).orders.length,1);
    assert.equal(await confirmPrivacyDataDelivery(db,exportKey,authorize),"delivered");
    assert.equal(await confirmPrivacyDataDelivery(db,exportKey,authorize),"already-processed");
    const runId=await enqueueOrders(db,identity,"before-redact");
    await db.syncCheckpoint.update({where:{shopId_runId:{shopId:shop,runId}},data:{orderWork:{orders:[{id:orderId}]}}});
    await recordPrivacyEvent(db,"CUSTOMERS_REDACT",shop,{shop_id:998177,shop_domain:shop,orders_to_redact:[123],customer:{id:456}});
    const key=await keyFor("CUSTOMERS_REDACT");
    await assert.rejects(redactPrivacyEvent(db,key,async()=>null),e=>e.status===403);
    assert.equal(await redactPrivacyEvent(db,key,authorize),"customer-redacted");
    assert.equal(await redactPrivacyEvent(db,key,authorize),"already-processed");
    assert.equal(await db.order.count({where:{shopId:shop}}),0);
    assert.equal(await db.orderItem.count({where:{shopId:shop}}),0);
    assert.equal(await db.order.count({where:{shopId:other}}),1);
    assert.equal((await db.syncRun.findUniqueOrThrow({where:{shopId_id:{shopId:shop,id:runId}}})).status,"cancelled");
    assert.equal((await db.syncCheckpoint.findUniqueOrThrow({where:{shopId_runId:{shopId:shop,runId}}})).orderWork,null);
    assert.equal(await persistCompleteOrder(db,identity,snapshot),"unresolved");
    const freshRun=await enqueueOrders(db,identity,"after-redact");
    const response=Response.json({data:{shop:{id:shopifyShopId,myshopifyDomain:shop},currentAppInstallation:{id:installationId,accessScopes:[{handle:"read_orders"}]},
      orders:{nodes:[{id:orderId,createdAt:snapshot.orderedAt.toISOString(),updatedAt:snapshot.orderedAt.toISOString(),name:"#1",displayFinancialStatus:"PAID",
        purchasingEntity:{__typename:"PurchasingCompany",company:{id:companyId},location:{id:locationId}},totalPriceSet:{shopMoney:money},totalOutstandingSet:{shopMoney:snapshot.outstanding}}],
        pageInfo:{hasNextPage:false,endCursor:null}}}});
    assert.equal(await processOrderSyncPage(db,identity,async()=>response,freshRun),"completed");
    assert.equal(await db.order.count({where:{shopId:shop}}),0);
    await recordPrivacyEvent(db,"SHOP_REDACT",shop,{shop_id:998177,shop_domain:shop});
    const shopKey=await keyFor("SHOP_REDACT");
    await db.session.create({data:{id:"offline_"+shop,shop,state:"test",accessToken:"synthetic"}});
    await assert.rejects(redactPrivacyEvent(db,shopKey,authorize),e=>e.status===409);
    await db.session.deleteMany({where:{shop}});
    assert.equal(await redactPrivacyEvent(db,shopKey,authorize),"shop-redacted");
    assert.equal(await db.shop.count({where:{id:shop}}),0);
    assert.equal(await db.privacyEvent.count({where:{shopifyShopId}}),0);
    assert.equal(await db.shop.count({where:{id:other}}),1);
  } finally {
    await db.session.deleteMany({where:{shop}});
    await db.privacyEvent.deleteMany({where:{shopifyShopId}});
    await db.order.deleteMany({where:{shopId:{in:[shop,other]}}});
    await db.shop.deleteMany({where:{id:{in:[shop,other]}}});
    await db.$disconnect();
  }
});
