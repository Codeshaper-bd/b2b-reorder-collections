import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { PrismaSessionStorage } from '@shopify/shopify-app-session-storage-prisma';
import { Session } from '@shopify/shopify-api';
import { provisionWorkspace, uninstallWorkspace } from '../app/modules/tenant/lifecycle.server.ts';
import { scopedRepository } from '../app/modules/tenant/repository.server.ts';
test('PostgreSQL tenant isolation, session replacement and uninstall',async()=>{
 const url=new URL(process.env.DATABASE_URL);
 assert.equal(url.pathname,'/b2b_test');
 assert.equal(url.hostname,'127.0.0.1');
 const db=new PrismaClient();
 const storage=new PrismaSessionStorage(db);
 const a='tenant-a.myshopify.com',b='tenant-b.myshopify.com';
 const make=(shop,token,refresh)=>new Session({id:'offline_'+shop,shop,state:'test',isOnline:false,accessToken:token,refreshToken:refresh,expires:new Date('2030-01-01'),refreshTokenExpires:new Date('2030-02-01')});
 try{
  const x=await provisionWorkspace(db,a),y=await provisionWorkspace(db,b);
  assert.deepEqual(await provisionWorkspace(db,a),x);
  await db.company.createMany({data:[{shopId:x.id,id:'same',name:'A'},{shopId:y.id,id:'same',name:'B'},{shopId:y.id,id:'foreign',name:'B only'}]});
  const scoped=await scopedRepository(db,a);
  assert.equal((await scoped.getCompany('same')).name,'A');
  assert.equal(await scoped.getCompany('foreign'),null);
  assert.equal((await scoped.listCompanies()).length,1);
  await storage.storeSession(make(a,'old','old-refresh'));
  await storage.storeSession(make(a,'new','new-refresh'));
  await storage.storeSession(make(b,'other','other-refresh'));
  const renewed=await storage.loadSession('offline_'+a);
  assert.equal(renewed.accessToken,'new');
  assert.equal(renewed.refreshToken,'new-refresh');
  const old=new Date('2025-01-01');
  await uninstallWorkspace(db,a,old);
  assert.equal((await storage.loadSession('offline_'+a)).accessToken,'new');
  await db.session.update({where:{id:'offline_'+a},data:{updatedAt:old}});
  await uninstallWorkspace(db,a,old);
  await uninstallWorkspace(db,a,old);
  assert.equal(await storage.loadSession('offline_'+a),undefined);
  assert.equal((await storage.loadSession('offline_'+b)).accessToken,'other');
  assert.deepEqual(await provisionWorkspace(db,a),x);
 }finally{
  await db.session.deleteMany({where:{shop:{in:[a,b]}}});
  await db.shop.deleteMany({where:{domain:{in:[a,b]}}});
  await db.$disconnect();
 }
});
