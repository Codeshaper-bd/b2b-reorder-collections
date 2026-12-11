import test from "node:test";
import assert from "node:assert/strict";
import {suggestQuantities,verifySuggestedVariants,generateSuggestedBasket,currentVariantsQuery} from "../extensions/buyer-reorder/src/suggested-basket.mjs";
import {setQuantity,membershipQuery,suggestionOrdersQuery,paidSuggestionLinesQuery} from "../extensions/buyer-reorder/src/buyer-reorder.mjs";
import {quotePayload} from "../extensions/buyer-reorder/src/quote-client.mjs";
const gid=(type,id)=>`gid://shopify/${type}/${id}`;
const buyer={customerId:gid("Customer",1),companyId:gid("Company",2),locationId:gid("CompanyLocation",3)};
const date=day=>new Date(Date.UTC(2026,10,day)).toISOString();
const variantId=gid("ProductVariant",1);
let id=0;
const line=(quantity=4,extra={})=>({id:gid("LineItem",++id),variantId,sku:"SKU1",title:"Demo product",variantTitle:"Default",quantity,status:"unverified",reason:"Company catalog availability needs verification",...extra});
const purchase=(day,lines)=>({id:gid("Order",++id),processedAt:date(day),lines});
const history=()=>[purchase(1,[line(2)]),purchase(5,[line(4)]),purchase(10,[line(6)]),purchase(15,[line(8)]),purchase(20,[line(10)])];
const current=(item,extra={})=>({id:item.variantId,sku:item.sku,title:item.variantTitle,availableForSale:true,currentlyNotInStock:false,requiresComponents:false,
  product:{title:item.title,isGiftCard:false,requiresSellingPlan:false},...extra});

test("median of purchase-day quantities is explainable and editable",()=>{
  const result=suggestQuantities(history());
  assert.equal(result.status,"ready");assert.equal(result.purchaseDays,5);
  assert.equal(result.items[0].quantity,6);assert.equal(result.items[0].purchaseDays,5);
  assert.equal(result.items[0].lastPurchaseDay,"2026-11-20");assert.equal(result.items[0].variantId,variantId);
  assert.equal(setQuantity(result.items,variantId,9)[0].quantity,9);
  assert.deepEqual(quotePayload(buyer,result.items).lines,[{variantId,quantity:6}]);
});

test("same UTC day aggregates quantities, and one-off variants are not suggested",()=>{
  const h=history();
  h.push(purchase(1,[line(8)]));
  h[1].lines.push(line(20,{variantId:gid("ProductVariant",2),sku:"ONE"}));
  const r=suggestQuantities(h);
  assert.equal(r.purchaseDays,5); assert.equal(r.items.length,1);assert.equal(r.items[0].quantity,8);
});

test("insufficient purchase days suppress suggestions",()=>{
  const h=history().slice(0,4);
  h.push(purchase(1,[line(8)]));
  assert.equal(suggestQuantities(h).status,"insufficient-history");
  assert.equal(suggestQuantities(h).items.length,0);
});

test("different variant IDs sharing SKU are never substituted or merged",()=>{
  const h=history();
  const second=gid("ProductVariant",2);
  h[0].lines.push(line(10,{variantId:second}));
  h[1].lines.push(line(12,{variantId:second}));
  const r=suggestQuantities(h);
  assert.equal(r.items.length,2);
  assert.equal(r.items.find(x=>x.variantId===second).quantity,11);
});

test("deleted, changed and manual historical lines are retained as blocked flags",()=>{
  const h=history();
  h[0].lines[0].sku="OLD";
  h[1].lines.push(line(1,{variantId:null,status:"unavailable",reason:"Variant no longer available"}));
  h[2].lines.push(line(1,{variantId:gid("ProductVariant",2),status:"unavailable",reason:"Requires manual selection"}));
  const r=suggestQuantities(h);
  assert.equal(r.items.length,3);assert.ok(r.items.every(item=>item.status==="unavailable"));
  assert.match(r.items[0].reason,/changed/);
  assert.throws(()=>quotePayload(buyer,r.items));
});

test("quantity ceiling flags huge historical day and prevents editable overflow",()=>{
  const h=history();
  h[0].lines[0].quantity=100001;
  const r=suggestQuantities(h);
  assert.equal(r.items[0].status,"unavailable");
  assert.throws(()=>setQuantity(r.items,variantId,100001));
});

test("storefront stock, removed variant, SKU and title changes are flagged by exact ID",async()=>{
  const item=suggestQuantities(history()).items[0];
  for(const node of [null,current(item,{availableForSale:false}),current(item,{currentlyNotInStock:true}),
    current(item,{sku:"NEW"}),current(item,{title:"Renamed"}),current(item,{product:{...current(item).product,title:"New product"}}),current(item,{requiresComponents:true})]){
    const result=await verifySuggestedVariants(async(document,options)=>{
      assert.equal(document,currentVariantsQuery);assert.deepEqual(options.variables.ids,[variantId]);
      return {data:{nodes:[node]}};
    },[item]);
    assert.equal(result[0].variantId,variantId);assert.equal(result[0].sku,"SKU1");assert.equal(result[0].status,"unavailable");
  }
  const result=await verifySuggestedVariants(async()=>({data:{nodes:[current(item)]}}),[item]);
  assert.equal(result[0].status,"unverified");
});

test("partial or mismatched current catalog never yields a supposedly valid basket",async()=>{
  const item=suggestQuantities(history()).items[0];
  for(const response of [{data:{nodes:[]}}, {errors:[{message:"denied"}],data:{nodes:[current(item)]}},
    {data:{nodes:[current(item,{id:gid("ProductVariant",99)})]}}]){
    await assert.rejects(verifySuggestedVariants(async()=>response,[item]));
  }
});

const conn=(nodes,cursor=null)=>({nodes,pageInfo:{hasNextPage:cursor!==null,endCursor:cursor}});
const entity={__typename:"PurchasingCompany",company:{id:buyer.companyId},location:{id:buyer.locationId}};
const header=(day,n,extra={})=>({id:gid("Order",n),name:`#${n}`,processedAt:date(day),financialStatus:"PAID",cancelledAt:null,totalPrice:{amount:"100",currencyCode:"USD"},purchasingEntity:entity,...extra});
const rawLine=n=>({id:gid("LineItem",n),variantId,sku:"SKU1",title:"Demo product",variantTitle:"Default",quantity:n,giftCard:false,group:null,customAttributes:[]});
function fixture(headers,{revoked=false,changed=false,repeat=false}={}){
  const calls=[];
  const fetcher=async(url,options)=>{
    assert.equal(url,"shopify://customer-account/api/2026-10/graphql.json");
    const {query,variables}=JSON.parse(options.body);
    calls.push({query,variables});
    let data;
    if(query===membershipQuery)data={customer:{id:buyer.customerId,companyContacts:conn(revoked?[]:[{id:gid("CompanyContact",4),company:{id:buyer.companyId},locations:conn([{id:buyer.locationId,name:"Demo location"}])}])}};
    else if(query===suggestionOrdersQuery)data={companyLocation:{id:buyer.locationId,orders:conn(headers,repeat?"repeat":null)}};
    else if(query===paidSuggestionLinesQuery){
      const order=headers.find(row=>row.id===variables.orderId);
      data={order:{...order,...(changed?{financialStatus:"REFUNDED"}:{}),lineItems:conn([rawLine(Number(order.id.split("/").at(-1)))])}};
    }else assert.fail("unexpected query");
    return {ok:true,json:async()=>({data})};
  };
  const query=async(document,options)=>{assert.equal(document,currentVariantsQuery);assert.deepEqual(options.variables.ids,[variantId]);
    return {data:{nodes:[current({variantId,sku:"SKU1",variantTitle:"Default",title:"Demo product"})]}}};
  return {fetcher,query,calls};
}

test("authorized live-query path excludes unpaid, cancelled and zero-total orders",async()=>{
  const f=fixture([header(1,1),header(5,2),header(10,3),header(15,4),header(20,5),
    header(21,6,{financialStatus:"PENDING"}),header(22,7,{cancelledAt:date(23)}),header(24,8,{totalPrice:{amount:"0.00",currencyCode:"USD"}})]);
  const result=await generateSuggestedBasket(f.fetcher,f.query,buyer,new Date(date(28)));
  assert.equal(result.purchaseDays,5);assert.equal(result.items[0].quantity,3);
  assert.equal(f.calls.filter(c=>c.query===paidSuggestionLinesQuery).length,5);
});

test("insufficient history requires no line reads and revoked location cannot query orders",async()=>{
  const f=fixture([header(1,1),header(5,2)]);
  assert.equal((await generateSuggestedBasket(f.fetcher,f.query,buyer,new Date(date(28)))).status,"insufficient-history");
  assert.equal(f.calls.filter(c=>c.query===paidSuggestionLinesQuery).length,0);
  const revoked=fixture([header(1,1)],{revoked:true});
  await assert.rejects(generateSuggestedBasket(revoked.fetcher,revoked.query,buyer,new Date(date(28))));
  assert.equal(revoked.calls.length,1);
});

test("changed order eligibility after listing and repeated history pages fail closed",async()=>{
  const headers=[header(1,1),header(5,2),header(10,3),header(15,4),header(20,5)];
  const changed=fixture(headers,{changed:true});
  await assert.rejects(generateSuggestedBasket(changed.fetcher,changed.query,buyer,new Date(date(28))),/Purchase evidence changed/);
  const repeated=fixture(headers,{repeat:true});
  await assert.rejects(generateSuggestedBasket(repeated.fetcher,repeated.query,buyer,new Date(date(28))),/Repeated order|limit|Invalid pagination/);
});

test("foreign location order never reaches line lookup",async()=>{
  const f=fixture([header(1,1,{purchasingEntity:{...entity,location:{id:gid("CompanyLocation",99)}}})]);
  await assert.rejects(generateSuggestedBasket(f.fetcher,f.query,buyer,new Date(date(28))),/authorization/);
  assert.equal(f.calls.filter(c=>c.query===paidSuggestionLinesQuery).length,0);
});
