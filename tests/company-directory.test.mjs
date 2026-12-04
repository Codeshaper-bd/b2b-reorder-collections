import test from "node:test";
import assert from "node:assert/strict";
import { scopedRepository } from "../app/modules/tenant/repository.server.ts";

test("directory scopes both companies and locations to the verified tenant",async()=>{
 const calls=[];
 const db={
  shop:{findUnique:async ({where})=>where.domain==="fixture.myshopify.com"?{id:"tenant-a"}:null},
  company:{findMany:async q=>{calls.push(q);return [{id:"c1",name:"Synthetic company"}];}},
  companyLocation:{findMany:async q=>{calls.push(q);return [{id:"l1",name:"Synthetic location",company:{name:"Synthetic company"}}];}}
 };
 const repository=await scopedRepository(db,"fixture.myshopify.com");
 assert.deepEqual((await repository.listCompanyDirectory(1,"companies")).rows,[{id:"c1",name:"Synthetic company",companyName:null}]);
 assert.deepEqual((await repository.listCompanyDirectory(2,"locations")).rows,[{id:"l1",name:"Synthetic location",companyName:"Synthetic company"}]);
 assert.deepEqual(calls,[
  {where:{shopId:"tenant-a"},orderBy:{id:"asc"},skip:0,take:51,select:{id:true,name:true}},
  {where:{shopId:"tenant-a"},orderBy:{id:"asc"},skip:50,take:51,select:{id:true,name:true,company:{select:{name:true}}}}
 ]);
 for(const page of [0,1001,NaN,1.5]) await assert.rejects(repository.listCompanyDirectory(page,"companies"),e=>e.status===400);
 await assert.rejects(repository.listCompanyDirectory(1,"contacts"),e=>e.status===400);
 await assert.rejects(scopedRepository(db,"foreign.myshopify.com"),e=>e.status===403);
 assert.equal(calls.length,2);
});

test("directory bounds pagination and does not invent records",async()=>{
 const db={
  shop:{findUnique:async()=>({id:"tenant-a"})},
  company:{findMany:async()=>[]},
  companyLocation:{findMany:async()=>Array.from({length:51},(_,i)=>({id:"l"+i,name:"Synthetic",company:{name:"Synthetic"}}))}
 };
 const repository=await scopedRepository(db,"fixture.myshopify.com");
 assert.deepEqual(await repository.listCompanyDirectory(1,"companies"),{rows:[],hasPreviousPage:false,hasNextPage:false,limitReached:false});
 const page=await repository.listCompanyDirectory(1000,"locations");
 assert.equal(page.rows.length,50);
 assert.equal(page.hasPreviousPage,true);
 assert.equal(page.hasNextPage,false);
 assert.equal(page.limitReached,true);
});
