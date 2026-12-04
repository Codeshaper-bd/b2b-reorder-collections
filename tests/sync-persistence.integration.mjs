import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { recordUninstall } from "../app/modules/tenant/uninstall-inbox.server.ts";
import { processProductPage } from "../app/modules/sync/product-worker.server.ts";
import { enqueueProducts, claimProductRun, commitProductPage, failProductRun } from "../app/modules/sync/persistence.server.ts";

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
