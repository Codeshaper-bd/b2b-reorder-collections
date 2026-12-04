import assert from 'node:assert/strict';
const shop=process.env.SHOPIFY_SHOP;
assert.equal(shop,'codeshaper-b2b-dev.myshopify.com','Unexpected test shop');
assert.notEqual(process.env.DEVOS_ENABLED,'true');
assert(process.env.SHOPIFY_CLIENT_ID&&process.env.SHOPIFY_CLIENT_SECRET,'Missing credentials');
const base='https://'+shop;
const auth=await fetch(base+'/admin/oauth/access_token',{method:'POST',redirect:'error',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'client_credentials',client_id:process.env.SHOPIFY_CLIENT_ID,client_secret:process.env.SHOPIFY_CLIENT_SECRET}),signal:AbortSignal.timeout(30000)});
if(!auth.ok)throw Error('Shopify authentication HTTP '+auth.status);
const t=await auth.json();assert(t.access_token,'Missing access token');
const scopes=(t.scope||'').split(',').map(s=>s.trim()).filter(Boolean);
const allowed=['read_companies','read_customers','read_orders','read_products','read_draft_orders','read_payment_terms'];
assert(allowed.every(s=>scopes.includes(s)),'Required scopes missing: '+allowed.filter(s=>!scopes.includes(s)).join(','));
assert(scopes.every(s=>allowed.includes(s)),'Unexpected granted scopes');
console.log('Authentication passed; six expected read-only scopes granted');
async function query(label,q,variables={}){
 assert(q.trim().startsWith('query '));
 const r=await fetch(base+'/admin/api/2026-10/graphql.json',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','X-Shopify-Access-Token':t.access_token},body:JSON.stringify({query:q,variables}),signal:AbortSignal.timeout(30000)});
 if(!r.ok)throw Error(label+' HTTP '+r.status);
 const actual=r.headers.get('x-shopify-api-version');assert.equal(actual,'2026-10','API version mismatch');
 const b=await r.json();if(b.errors?.length){console.log(label+' errors: '+JSON.stringify(b.errors.map(e=>({code:e.extensions?.code||'UNKNOWN',path:e.path||[],field:e.extensions?.fieldName||null}))));throw Error(label+' GraphQL error');}
 assert(b.data,label+' missing data');return b.data;
}
const a=await query('Company','query Company($id: ID!) { company(id:$id){ id name locations(first:10){nodes{id name} pageInfo{hasNextPage}} } }',{id:'gid://shopify/Company/12253102267'});
assert.equal(a.company?.name,'Demo Wholesale Ltd');assert(a.company.locations.nodes.length>0);console.log('Company and locations verified; location count '+a.company.locations.nodes.length);
const p=await query('Products','query Products { products(first:10){nodes{id variants(first:10){nodes{id sku}}}} }');assert(p.products.nodes.length>0);console.log('Products sampled '+p.products.nodes.length+'; variants '+p.products.nodes.reduce((n,x)=>n+x.variants.nodes.length,0)+'; SKU populated '+p.products.nodes.flatMap(x=>x.variants.nodes).filter(x=>x.sku).length);
const o=await query('Orders','query Orders($id: ID!) { company(id:$id){ orders(first:50){nodes{id name displayFinancialStatus totalOutstandingSet{shopMoney{amount currencyCode}} purchasingEntity{__typename} paymentTerms{paymentTermsName} } pageInfo{hasNextPage}} } }',{id:'gid://shopify/Company/12253102267'});
const rows=o.company.orders.nodes;const target=rows.filter(x=>['#1001','#1002','#1003','#1004','#1005','#1006'].includes(x.name));assert.equal(target.length,6);assert(target.every(x=>x.purchasingEntity?.__typename==='PurchasingCompany'));console.log('Six B2B orders verified; API version 2026-10');
for(const x of target){console.log(JSON.stringify({order:x.name,status:x.displayFinancialStatus,outstanding:x.totalOutstandingSet.shopMoney,terms:x.paymentTerms?.paymentTermsName||null}));}
const schedule=await query('PaymentSchedules','query Schedules($id: ID!) { company(id:$id){orders(first:50){nodes{name paymentTerms{paymentSchedules(first:10){nodes{dueAt completedAt}}}}}}}',{id:'gid://shopify/Company/12253102267'});
const overdue=schedule.company.orders.nodes.filter(x=>target.some(y=>y.name===x.name)&&x.paymentTerms?.paymentSchedules.nodes.some(s=>s.dueAt&&!s.completedAt&&Date.parse(s.dueAt)<Date.now()));console.log('Orders with overdue incomplete schedules: '+overdue.length);
const d=await query('DraftOrders','query DraftOrders { draftOrders(first:1){nodes{id}} }');console.log('Draft order read permission verified; sample count '+d.draftOrders.nodes.length);
console.log('READ_ONLY_SHOPIFY_VALIDATION_COMPLETE');
