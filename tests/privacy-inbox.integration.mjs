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
