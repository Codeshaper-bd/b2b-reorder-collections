import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { processReconciliation } from '../app/modules/tenant/reconcile-worker.server.ts';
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
  const now=new Date(Date.now()+1000);
  await Promise.all([processReconciliation(db,probe,now),processReconciliation(db,probe,now)]);
  assert.equal(calls,1);
  assert.equal(await processReconciliation(db,probe,now),'idle');
  const row=await db.uninstallEvent.findFirst({where:{shopId:shop}});
  assert.equal(row.processedDeliveries,0); assert.equal(row.attempts,1);
  const active=async()=>({kind:'active',shopifyShopId:'gid://shopify/Shop/2468',installationId:'gid://shopify/AppInstallation/1'});
  const later=new Date(now.getTime()+10000);
  assert.equal(await processReconciliation(db,active,later),'active');
  await recordUninstall(db,shop,'APP_UNINSTALLED',raw);
  assert.equal(await processReconciliation(db,active,later),'active');
  assert.equal((await db.uninstallEvent.findFirst({where:{shopId:shop}})).processedDeliveries,2);
 }finally{await db.session.deleteMany({where:{shop}});await db.shop.deleteMany({where:{id:shop}});await db.$disconnect()}
});
