import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { PrismaSessionStorage } from '@shopify/shopify-app-session-storage-prisma';
import { Session } from '@shopify/shopify-api';
test('official session storage round trip including refresh token', async () => {
 const url = new URL(process.env.DATABASE_URL);
 assert.equal(url.pathname,'/b2b_test');
 assert.equal(url.hostname,'127.0.0.1');
 const db = new PrismaClient();
 const storage = new PrismaSessionStorage(db);
 const id = 'offline_synthetic.invalid';
 try {
   const s = new Session({id,shop:'synthetic.invalid',state:'test',isOnline:false,scope:'read_orders',accessToken:'synthetic-only',expires:new Date('2030-01-01T00:00:00Z'),refreshToken:'synthetic-refresh',refreshTokenExpires:new Date('2030-02-01T00:00:00Z')});
   assert.equal(await storage.storeSession(s),true);
   const loaded=await storage.loadSession(id);
   assert.equal(loaded.accessToken,s.accessToken);
   assert.equal(loaded.refreshToken,s.refreshToken);
   assert.equal(loaded.refreshTokenExpires.toISOString(),s.refreshTokenExpires.toISOString());
   assert.equal((await storage.findSessionsByShop(s.shop)).length,1);
   assert.equal(await storage.deleteSession(id),true);
   assert.equal(await storage.loadSession(id),undefined);
 } finally {await db.session.deleteMany({where:{id}});await db.$disconnect();}
});
