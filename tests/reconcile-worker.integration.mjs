import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { processReconciliation, recoverExhausted } from '../app/modules/tenant/reconcile-worker.server.ts';
import { recordUninstall } from '../app/modules/tenant/uninstall-inbox.server.ts';
test('durable worker claims once, retries and processes later deliveries',async()=>{
 const url=new URL(process.env.DATABASE_URL);
 assert.equal(url.pathname,'/b2b_test'); assert.equal(url.hostname,'127.0.0.1');
 const db=new PrismaClient(),shop='worker.myshopify.com',id='offline_'+shop;
 const raw=JSON.stringify({id:2468,myshopify_domain:shop});
 try{
  await db.shop.create({data:{id:shop,domain:shop,shopifyShopId:'gid://shopify/Shop/2468',installationId:'gid://shopify/AppInstallation/1'}});
  await db.session.create({data:{id,shop,state:'test',accessToken:'synthetic'}});
  await recordUninstall(db,shop,'APP_UNINSTALLED',raw);
  let calls=0;
  const probe=async()=>{calls++;return {kind:'indeterminate'}};
  await Promise.all([processReconciliation(db,probe),processReconciliation(db,probe)]);
  assert.equal(calls,1);
  assert.equal(await processReconciliation(db,probe),'idle');
  const row=await db.uninstallEvent.findFirst({where:{shopId:shop}});
  assert.equal(row.processedDeliveries,0); assert.equal(row.attempts,1);
  const active=async()=>({kind:'active',shopifyShopId:'gid://shopify/Shop/2468',installationId:'gid://shopify/AppInstallation/1'});
  await db.uninstallEvent.updateMany({where:{shopId:shop},data:{nextAttemptAt:new Date(0)}});
  assert.equal(await processReconciliation(db,active),'active');
  await recordUninstall(db,shop,'APP_UNINSTALLED',raw);
  const due=await db.uninstallEvent.findFirstOrThrow({where:{shopId:shop}});
  assert.equal(due.deliveries,2);
  assert.equal(due.processedDeliveries,1);
  assert.equal(await processReconciliation(db,active),'active');
  assert.equal((await db.uninstallEvent.findFirst({where:{shopId:shop}})).processedDeliveries,2);
 }finally{await db.session.deleteMany({where:{shop}});await db.shop.deleteMany({where:{id:shop}});await db.$disconnect()}
});

test('lost lease prevents credential deletion and retry budget is bounded',async()=>{
 const url=new URL(process.env.DATABASE_URL);
 assert.equal(url.pathname,'/b2b_test');assert.equal(url.hostname,'127.0.0.1');
 const db=new PrismaClient(),shop='fence.myshopify.com',id='offline_'+shop;
 const old=new Date('2025-01-01');
 try {
  await db.shop.create({data:{id:shop,domain:shop,shopifyShopId:'gid://shopify/Shop/9876',installationId:'gid://shopify/AppInstallation/1'}});
  await db.session.create({data:{id,shop,state:'test',accessToken:'synthetic',expires:old,refreshTokenExpires:old}});
  await recordUninstall(db,shop,'APP_UNINSTALLED',JSON.stringify({id:9876,myshopify_domain:shop}));
  const now=new Date(Date.now()+1000);
  assert.equal(await processReconciliation(db,async()=>{
   await db.uninstallEvent.updateMany({where:{shopId:shop},data:{leaseId:'replacement',leaseUntil:new Date(now.getTime()+120000)}});
   return {kind:'unauthorized'};
  }),'lease-lost');
  assert.ok(await db.session.findUnique({where:{id}}));
  await db.uninstallEvent.updateMany({where:{shopId:shop},data:{leaseId:null,leaseUntil:null,attempts:7}});
  assert.equal(await processReconciliation(db,async()=>({kind:'indeterminate'})),'retry-exhausted');
  assert.equal(await processReconciliation(db,async()=>{throw Error('must not retry')}),'idle');
  const exhausted=await db.uninstallEvent.findFirstOrThrow({where:{shopId:shop}});
  assert.equal(exhausted.attempts,8);
  assert.equal((await recoverExhausted(db,{shopId:shop,digest:exhausted.digest,observedGeneration:exhausted.observedGeneration})).count,1);
  assert.equal(await processReconciliation(db,async()=>({kind:'unauthorized'})),'expired-credential-removed');
  assert.equal(await db.session.findUnique({where:{id}}),null);
 }finally{await db.session.deleteMany({where:{shop}});await db.shop.deleteMany({where:{id:shop}});await db.$disconnect()}
});
