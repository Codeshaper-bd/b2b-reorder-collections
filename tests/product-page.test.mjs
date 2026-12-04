import test from "node:test";
import assert from "node:assert/strict";
import { parseProductResponse, retryHeader, fetchProductPage } from "../app/modules/sync/product-page.mjs";
const expected = {"shopifyShopId":"gid://shopify/Shop/1","installationId":"gid://shopify/AppInstallation/2","domain":"fixture.myshopify.com"};
function fixture(){return {data:{shop:{id:expected.shopifyShopId,myshopifyDomain:expected.domain},currentAppInstallation:{id:expected.installationId},products:{nodes:[{id:"gid://shopify/Product/1",title:"Synthetic"}],pageInfo:{hasNextPage:true,endCursor:"c1"}}},extensions:{cost:{requestedQueryCost:25,throttleStatus:{currentlyAvailable:5,restoreRate:10}}}};}
test("valid product page and cost delay", ()=>{const r=parseProductResponse(fixture(),expected,null);assert.ok(r.ok);assert.equal(r.page.cursor,"c1");assert.equal(r.page.items[0].title,"Synthetic");assert.equal(r.delayMs,2000);});
test("terminal page uses null checkpoint", ()=>{const f=fixture();f.data.products.pageInfo.hasNextPage=false;const r=parseProductResponse(f,expected,"c1");assert.ok(r.ok);assert.equal(r.page.cursor,null);assert.equal(r.page.done,true);});
test("partial data with throttle error never commits", ()=>{const f=fixture();f.errors=[{extensions:{code:"THROTTLED"}}];const r=parseProductResponse(f,expected,null);assert.equal(r.ok,false);assert.equal(r.code,"THROTTLED");});
test("identity mismatch rejected", ()=>{const f=fixture();f.data.currentAppInstallation.id="gid://shopify/AppInstallation/3";assert.equal(parseProductResponse(f,expected,null).code,"AUTH");});
test("repeated cursor and malformed product rejected", ()=>{assert.equal(parseProductResponse(fixture(),expected,"c1").code,"INVALID_PAGE");const f=fixture();f.data.products.nodes[0].id="gid://shopify/Order/1";assert.equal(parseProductResponse(f,expected,null).code,"INVALID_PAGE");});
test("missing cost uses conservative delay", ()=>{const f=fixture();delete f.extensions;assert.equal(parseProductResponse(f,expected,null).delayMs,2000);});
test("access denied blocks partial data", ()=>{const f=fixture();f.errors=[{extensions:{code:"ACCESS_DENIED"}}];assert.equal(parseProductResponse(f,expected,null).code,"PERMISSION");});
test("empty nonterminal page rejected", ()=>{const f=fixture();f.data.products.nodes=[];assert.equal(parseProductResponse(f,expected,null).code,"INVALID_PAGE");});
test("retry header supports seconds and date", ()=>{assert.equal(retryHeader("15",0),15000);assert.equal(retryHeader("Thu, 01 Jan 1970 00:00:15 GMT",0),15000);});
test("transport uses fixed query, cursor and abort signal", async () => {
 const result = await fetchProductPage(async (query, options) => {
  assert.match(query, /products\(first: 25/);
  assert.equal(options.variables.after, "old");
  assert.ok(options.signal);
  return new Response(JSON.stringify(fixture()), {status:200});
 },expected,"old");
 assert.equal(result.ok,true);
});
test("HTTP 429 honors Retry-After", async () => {
 const r=await fetchProductPage(async()=>new Response(null,{status:429,headers:{"Retry-After":"15"}}),expected,null);
 assert.equal(r.code,"THROTTLED");assert.equal(r.delayMs,15000);
});
test("transport failure is sanitized", async () => {
 const r=await fetchProductPage(async()=>{throw Error("synthetic secret");},expected,null);
 assert.deepEqual(r,{ok:false,code:"NETWORK",delayMs:0});
});
