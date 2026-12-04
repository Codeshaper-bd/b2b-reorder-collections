import test from "node:test";
import assert from "node:assert/strict";
import { fetchVariantPage, parseVariantPage, VARIANT_QUERY } from "../app/modules/catalog/variant-page.mjs";
const identity = {"shopifyShopId":"gid://shopify/Shop/1","installationId":"gid://shopify/AppInstallation/2","domain":"fixture.myshopify.com"};
function sample(){return {data:{shop:{id:identity.shopifyShopId,myshopifyDomain:identity.domain},currentAppInstallation:{id:identity.installationId},productVariants:{nodes:[{id:"gid://shopify/ProductVariant/11",sku:"DUP",product:{id:"gid://shopify/Product/1",title:"Synthetic A"}},{id:"gid://shopify/ProductVariant/12",sku:"DUP",product:{id:"gid://shopify/Product/1",title:"Synthetic A"}}],pageInfo:{hasNextPage:true,endCursor:"next"}}}};}
test("duplicate SKUs retain distinct variant IDs", ()=>{const r=parseVariantPage(sample(),identity,null);assert.equal(r.ok,true);assert.equal(r.page.items.length,2);assert.equal(r.page.items[0].sku,r.page.items[1].sku);assert.notEqual(r.page.items[0].id,r.page.items[1].id);});
test("missing and empty SKU remain distinct", ()=>{const f=sample();f.data.productVariants.nodes[0].sku=null;f.data.productVariants.nodes[1].sku="";const r=parseVariantPage(f,identity,null);assert.equal(r.page.items[0].sku,null);assert.equal(r.page.items[1].sku,"");});
test("next cursor and terminal page validated", ()=>{const f=sample();assert.equal(parseVariantPage(f,identity,null).page.cursor,"next");assert.equal(parseVariantPage(f,identity,"next").code,"INVALID_PAGE");f.data.productVariants.pageInfo.hasNextPage=false;assert.equal(parseVariantPage(f,identity,"next").page.cursor,null);});
test("foreign installation cannot return variants", ()=>{const f=sample();f.data.currentAppInstallation.id="gid://shopify/AppInstallation/3";assert.equal(parseVariantPage(f,identity,null).code,"AUTH");});
test("partial response never returns rows", ()=>{const f=sample();f.errors=[{extensions:{code:"THROTTLED"}}];assert.deepEqual(parseVariantPage(f,identity,null),{ok:false,code:"THROTTLED"});});
test("invalid parent and duplicate ID fail closed", ()=>{const f=sample();f.data.productVariants.nodes[0].product.id="gid://shopify/Order/1";assert.equal(parseVariantPage(f,identity,null).code,"INVALID_PAGE");const g=sample();g.data.productVariants.nodes[1].id=g.data.productVariants.nodes[0].id;assert.equal(parseVariantPage(g,identity,null).code,"INVALID_PAGE");});
test("empty nonterminal page is rejected", ()=>{const f=sample();f.data.productVariants.nodes=[];assert.equal(parseVariantPage(f,identity,null).code,"INVALID_PAGE");f.data.productVariants.pageInfo.hasNextPage=false;assert.equal(parseVariantPage(f,identity,null).page.done,true);});
test("absent SKU and malformed response fail closed", ()=>{const f=sample();delete f.data.productVariants.nodes[0].sku;assert.equal(parseVariantPage(f,identity,null).code,"INVALID_PAGE");assert.equal(parseVariantPage(null,identity,null).code,"INVALID_PAGE");});
test("fixed query selects variant and parent IDs with cursor",()=>{assert.match(VARIANT_QUERY,/productVariants\(first: 25, after: \$after, sortKey: ID\)/);assert.match(VARIANT_QUERY,/nodes \{ id sku product \{ id title \} \}/);});

test("variant transport binds pagination to the verified shop and preserves duplicate SKUs", async () => {
  const result = await fetchVariantPage(async (query, options) => {
    assert.equal(query, VARIANT_QUERY);
    assert.equal(options.variables.after, "previous");
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json(sample());
  }, identity, "previous");
  assert.equal(result.ok, true);
  assert.equal(result.page.cursor, "next");
  assert.equal(result.page.items.length, 2);
  assert.deepEqual(result.page.items.map(item => item.sku), ["DUP", "DUP"]);
});

test("variant transport honors throttling and rejects foreign installation data", async () => {
  const throttled = await fetchVariantPage(async () => new Response(null, {
    status: 429, headers: { "Retry-After": "6" },
  }), identity, null);
  assert.deepEqual(throttled, { ok: false, code: "THROTTLED", delayMs: 6000 });

  const foreign = sample();
  foreign.data.currentAppInstallation.id = "gid://shopify/AppInstallation/3";
  const rejected = await fetchVariantPage(async () => Response.json(foreign), identity, null);
  assert.deepEqual(rejected, { ok: false, code: "AUTH", delayMs: 0 });
});
