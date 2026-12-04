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
 let rows=[{shop:'a.myshopify.com'},{shop:'a.myshopify.com'},{shop:'b.myshopify.com'}];
 const db={session:{deleteMany:async ({where})=>{rows=rows.filter(s=>s.shop!==where.shop)}}};
 await uninstallWorkspace(db,'a.myshopify.com');
 await uninstallWorkspace(db,'a.myshopify.com');
 assert.deepEqual(rows,[{shop:'b.myshopify.com'}]);
});
