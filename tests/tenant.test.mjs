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

test("order history coverage reads only completed runs for the current tenant installation", async () => {
 const calls = [];
 const fixture = {
  shop: {findUnique: async ({where}) => where.domain ? {id:"a"} : {installationId:"installation-a"}},
  syncRun: {findFirst: async query => {calls.push(query);return null;}},
 };
 const repo = await scopedRepository(fixture,"a.myshopify.com");
 assert.equal(await repo.orderHistoryCoverage(),null);
 assert.deepEqual(calls[0].where, {shopId:"a",installationId:"installation-a",resource:"orders",status:"completed",checkpoint:{is:{completed:true}}});
});

test("overview counts and account details bind every read to the authenticated tenant", async () => {
  const calls = [];
  const companyId = "gid://shopify/Company/1";
  const foreignId = "gid://shopify/Company/2";
  const count = async query => {calls.push(query);return 3;};
  const findMany = async query => {calls.push(query);return [];};
  const fixture = {
    shop:{findUnique:async()=>({id:"a"})},
    $transaction:async queries=>Promise.all(queries),
    company:{count,findUnique:async ({where})=>where.shopId_id.id===companyId && where.shopId_id.shopId==="a"?{id:companyId,name:"Synthetic"}:null},
    companyLocation:{count,findMany},product:{count},productVariant:{count},order:{count,findMany},orderItem:{count},
  };
  const repo=await scopedRepository(fixture,"a.myshopify.com");
  assert.deepEqual(await repo.workspaceOverview(),{companies:3,locations:3,products:3,variants:3,orders:3,lineItems:3});
  assert.ok(calls.every(query=>query.where.shopId==="a"));
  assert.equal(await repo.companyAccount(foreignId,1),null);
  assert.equal((await repo.companyAccount(companyId,2)).hasPreviousPage,true);
  assert.deepEqual(calls.at(-1).where,{shopId:"a",location:{companyId,shopId:"a"}});
  assert.equal(calls.at(-1).skip,25);
  await assert.rejects(repo.companyAccount(companyId,1001),e=>e.status===400);
});

test("order history, lines and sync activity never query a foreign tenant or installation", async () => {
  const calls = [];
  const orderId = "gid://shopify/Order/1";
  const findMany = async query => {calls.push(query);return [];};
  const fixture = {
    shop:{findUnique:async ({where})=>where.domain?{id:"a"}:{installationId:"installation-a"}},
    order:{findMany,findUnique:async ({where})=>where.shopId_id.id===orderId && where.shopId_id.shopId==="a"
      ?{id:orderId,name:"#1",currency:"USD",total:1,outstanding:0}:null},
    orderItem:{findMany},syncRun:{findMany},
  };
  const repo=await scopedRepository(fixture,"a.myshopify.com");
  assert.equal((await repo.listOrdersPage(1)).hasNextPage,false);
  assert.equal(await repo.orderLinesPage("gid://shopify/Order/2",1),null);
  assert.equal((await repo.orderLinesPage(orderId,2)).hasPreviousPage,true);
  await repo.syncActivity();
  assert.deepEqual(calls.map(query=>query.where),[{shopId:"a"},{shopId:"a",orderId},{shopId:"a",installationId:"installation-a"}]);
  assert.equal(calls[1].skip,25);
  await assert.rejects(repo.listOrdersPage(1001),e=>e.status===400);
});
