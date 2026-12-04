import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { recordUninstall } from '../app/modules/tenant/uninstall-inbox.server.ts';
test('concurrent signed payload replays persist once without deleting new credentials',async()=>{
 const url=new URL(process.env.DATABASE_URL);
 assert.equal(url.pathname,'/b2b_test');
 assert.equal(url.hostname,'127.0.0.1');
 const db=new PrismaClient();
 const shop='inbox-test.myshopify.com';
 const raw=JSON.stringify({id:123456789,myshopify_domain:shop});
 try{
  await db.shop.create({data:{id:shop,domain:shop,shopifyShopId:'gid://shopify/Shop/123456789',installationId:'gid://shopify/AppInstallation/1'}});
  await db.session.create({data:{id:'offline_'+shop,shop,state:'test',accessToken:'synthetic'}});
  await Promise.all(Array.from({length:8},()=>recordUninstall(db,shop,'APP_UNINSTALLED',raw)));
  assert.equal(await db.uninstallEvent.count({where:{shopId:shop}}),1);
  assert.equal((await db.uninstallEvent.findFirst({where:{shopId:shop}})).deliveries,8);
  await db.shop.update({where:{id:shop},data:{installationId:'gid://shopify/AppInstallation/2'}});
  await recordUninstall(db,shop,'APP_UNINSTALLED',raw);
  assert.equal(await db.uninstallEvent.count({where:{shopId:shop}}),2);
  assert.equal((await db.session.findUnique({where:{id:'offline_'+shop}})).accessToken,'synthetic');
  await assert.rejects(recordUninstall(db,shop,'APP_UNINSTALLED',JSON.stringify({id:999})),e=>e.status===403);
  await assert.rejects(recordUninstall(db,shop,'APP_UNINSTALLED',JSON.stringify({id:123456789,myshopify_domain:'other.myshopify.com'})),e=>e.status===403);
  await assert.rejects(recordUninstall(db,shop,'ORDERS_CREATE',raw),e=>e.status===400);
 }finally{
  await db.session.deleteMany({where:{shop}});
  await db.shop.deleteMany({where:{id:shop}});
  await db.$disconnect();
 }
});
