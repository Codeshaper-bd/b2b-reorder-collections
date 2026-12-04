import test from "node:test";
import assert from "node:assert/strict";
import { scopedRepository } from "../app/modules/tenant/repository.server.ts";

test("catalog listing binds verified tenant and returns only selected product fields", async () => {
  const calls = [];
  const records = Array.from({length: 51}, (_,i) => ({id:String(i),title:"Synthetic product "+i}));
  const db = {
    shop:{findUnique:async ({where}) => where.domain==="fixture.myshopify.com"?{id:"tenant-a"}:null},
    product:{findMany:async query => {calls.push(query);return records;}},
  };
  const repo = await scopedRepository(db,"fixture.myshopify.com");
  const result = await repo.listProductsPage(2);
  assert.deepEqual(calls,[{where:{shopId:"tenant-a"},select:{id:true,title:true},orderBy:{id:"asc"},skip:50,take:51}]);
  assert.equal(result.products.length,50);
  assert.equal(result.hasPreviousPage,true);
  assert.equal(result.hasNextPage,true);
  assert.equal(result.limitReached,false);
  const capped = await repo.listProductsPage(1000);
  assert.equal(capped.hasNextPage,false);
  assert.equal(capped.limitReached,true);
  for (const page of [0,1.5,1001,NaN,Infinity,"2",null,{}]) {
    await assert.rejects(repo.listProductsPage(page),error=>error.status===400);
  }
  assert.equal(calls.length,2);
});

test("empty catalog is not fabricated and unknown shops cannot list products", async () => {
  let reads=0;
  const db = {
    shop:{findUnique:async ({where})=>where.domain==="fixture.myshopify.com"?{id:"tenant-a"}:null},
    product:{findMany:async()=>{reads++;return [];}},
  };
  const repo=await scopedRepository(db,"fixture.myshopify.com");
  assert.deepEqual(await repo.listProductsPage(1),{products:[],hasPreviousPage:false,hasNextPage:false,limitReached:false});
  await assert.rejects(scopedRepository(db,"unknown.myshopify.com"),error=>error.status===403);
  assert.equal(reads,1);
});
