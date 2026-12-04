import test from 'node:test';
import assert from 'node:assert/strict';
import { provisionWorkspace, uninstallWorkspace } from '../app/modules/tenant/lifecycle.server.ts';

test('verified workspace provisioning is idempotent and malformed domain rejected', async () => {
 const shops = new Map();
 const db = {shop:{upsert:async ({where,create})=>{
   if (!shops.has(where.domain)) shops.set(where.domain,create);
   return {id:shops.get(where.domain).id};
 }}};
 assert.deepEqual(await provisionWorkspace(db,'a.myshopify.com'),await provisionWorkspace(db,'a.myshopify.com'));
 await provisionWorkspace(db,'b.myshopify.com');
 assert.equal(shops.size,2);
 await assert.rejects(provisionWorkspace(db,'a.myshopify.com.evil.invalid'),e=>e.status===403);
 assert.equal(shops.size,2);
});
test('duplicate uninstall cleans only the verified shop sessions',async()=>{
 const cutoff=new Date('2025-01-02');
 let rows=[{shop:'a.myshopify.com',updatedAt:new Date('2025-01-01')},{shop:'a.myshopify.com',updatedAt:new Date('2025-01-03')},{shop:'b.myshopify.com',updatedAt:new Date('2025-01-01')}];
 const db={session:{deleteMany:async ({where})=>{rows=rows.filter(s=>s.shop!==where.shop || s.updatedAt>where.updatedAt.lte)}}};
 await uninstallWorkspace(db,'a.myshopify.com',cutoff);
 await uninstallWorkspace(db,'a.myshopify.com',cutoff);
 assert.deepEqual(rows.map(s=>s.shop),['a.myshopify.com','b.myshopify.com']);
 await assert.rejects(uninstallWorkspace(db,'a.myshopify.com',new Date('invalid')),e=>e.status===400);
});
