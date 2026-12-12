import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { reconcileCredential } from '../app/modules/tenant/reconcile.server.ts';
test('reconciliation preserves renewable and concurrently replaced credentials',async()=>{
 const url=new URL(process.env.DATABASE_URL);
 assert.equal(url.pathname,'/b2b_test');
 assert.equal(url.hostname,'127.0.0.1');
 const db=new PrismaClient(),shop='reconcile.myshopify.com',id='offline_'+shop;
 const old=new Date('2025-01-01'),future=new Date('2030-01-01'),now=new Date('2026-12-04');
 try {
  await db.shop.create({data:{id:shop,domain:shop,shopifyShopId:'gid://shopify/Shop/1',installationId:'gid://shopify/AppInstallation/1'}});
  await db.session.create({data:{id,shop,state:'test',accessToken:'old',expires:old,refreshToken:'refresh',refreshTokenExpires:future}});
  const unauthorized=async()=>({kind:'unauthorized'});
  assert.equal(await reconcileCredential(db,shop,unauthorized,now),'deferred');
  assert.equal(await reconcileCredential(db,shop,async()=>({kind:'indeterminate'}),now),'deferred');
  await db.session.update({where:{id},data:{refreshTokenExpires:old}});
  assert.equal(await reconcileCredential(db,shop,async()=>{
   await db.session.update({where:{id},data:{accessToken:'new',refreshToken:'new-refresh',expires:future,refreshTokenExpires:future}});
   return {kind:'unauthorized'};
  },now),'changed');
  assert.equal((await db.session.findUnique({where:{id}})).accessToken,'new');
  const oldRun = await db.syncRun.create({data:{shopId:shop,installationId:"gid://shopify/AppInstallation/1",
    resource:"orders",idempotencyKey:"old",queryVersion:"orders-v1",windowKey:"full",status:"queued",checkpoint:{create:{}}}});
  const unrelated = await db.syncRun.create({data:{shopId:shop,installationId:"gid://shopify/AppInstallation/2",
    resource:"orders",idempotencyKey:"new",queryVersion:"orders-v1",windowKey:"full",status:"queued",checkpoint:{create:{}}}});
  assert.equal(await reconcileCredential(db,shop,async()=>({kind:'active',shopifyShopId:'gid://shopify/Shop/1',installationId:'gid://shopify/AppInstallation/2'}),now),'active');
  assert.equal((await db.shop.findUnique({where:{id:shop}})).installationId,'gid://shopify/AppInstallation/2');
  assert.equal((await db.syncRun.findUniqueOrThrow({where:{shopId_id:{shopId:shop,id:oldRun.id}}})).status,"cancelled");
  assert.equal((await db.syncRun.findUniqueOrThrow({where:{shopId_id:{shopId:shop,id:unrelated.id}}})).status,"queued");
  await db.session.update({where:{id},data:{expires:old,refreshTokenExpires:old}});
  assert.equal(await reconcileCredential(db,shop,unauthorized,now),'expired-credential-removed');
  assert.equal(await db.session.findUnique({where:{id}}),null);
 }finally{
  await db.session.deleteMany({where:{shop}});
  await db.shop.deleteMany({where:{id:shop}});
  await db.$disconnect();
 }
});
