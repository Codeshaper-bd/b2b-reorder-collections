import test from 'node:test';
import assert from 'node:assert/strict';
import { scopedRepository } from '../app/modules/tenant/repository.server.ts';
const rows = [{shopId:'a',id:'same'},{shopId:'b',id:'same'},{shopId:'b',id:'foreign'}];
const delegate = {
 findUnique: async ({where:{shopId_id}}) => rows.find(r=>r.shopId===shopId_id.shopId && r.id===shopId_id.id) ?? null,
 findMany: async ({where}) => rows.filter(r=>r.shopId===where.shopId)
};
const db = {shop:{findUnique:async ({where})=>where.domain==='a.myshopify.com'?{id:'a'}:null}};
for(const name of ['company','companyLocation','product','productVariant','order','orderItem','paymentSchedule']) db[name]=delegate;
test('all scoped reads reject foreign identifiers and isolate shared IDs',async()=>{
 const repo=await scopedRepository(db,'a.myshopify.com');
 for(const name of ['getCompany','getLocation','getProduct','getVariant','getOrder','getOrderItem','getPaymentSchedule']){
  assert.equal(await repo[name]('foreign'),null);
  assert.equal((await repo[name]('same')).shopId,'a');
 }
 assert.deepEqual(await repo.listCompanies(),[rows[0]]);
});
test('unknown or malformed authenticated shop fails closed',async()=>{
 for(const domain of ['b.myshopify.com','a.myshopify.com.evil.invalid','']){
  await assert.rejects(scopedRepository(db,domain),e=>e.status===403);
 }
});
