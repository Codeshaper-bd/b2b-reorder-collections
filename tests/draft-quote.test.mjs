import "@shopify/shopify-app-react-router/adapters/node";
import {shopifyApp, ApiVersion, AppDistribution} from "@shopify/shopify-app-react-router/server";
import {createHmac} from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  devQuoteEnabled, quoteScopesGranted, buyerFromToken, validateQuoteInput, readQuoteInput,
  verifyQuoteInstallation, calculateBuyerQuote, identityQuery, contextQuery, variantsQuery, calculateMutation,
} from "../app/modules/buyer/draft-quote.server.mjs";
import { quotePayload, requestQuote, REVIEWED_QUOTE_ENDPOINT } from "../extensions/buyer-reorder/src/quote-client.mjs";

const gid = (type, id) => `gid://shopify/${type}/${id}`;
const shop = "codeshaper-b2b-dev.myshopify.com";
const customerId = gid("Customer", 1);
const companyId = gid("Company", 2);
const locationId = gid("CompanyLocation", 3);
const contactId = gid("CompanyContact", 4);
const publicationId = gid("Publication", 5);
const variantId = gid("ProductVariant", 6);
const tenant = { shopifyShopId: gid("Shop", 7), installationId: gid("AppInstallation", 8) };
const scopes = ["read_companies", "read_customers", "read_products", "read_payment_terms", "write_draft_orders"];
const environment = { NODE_ENV:"development", CODESPACES:"true", B2B_DEV_DRAFT_QUOTE:"1",
  DATABASE_URL:"postgresql://b2b_dev:local_dev_only@postgres:5432/b2b_dev" };
const request = (quantity = 2) => ({ companyId, locationId, lines:[{variantId,quantity}] });
const complete = nodes => ({ nodes, pageInfo:{hasNextPage:false} });
const money = (amount, currencyCode="USD") => ({ amount, currencyCode });
const bag = value => ({ presentmentMoney:money(value) });
const entity = { __typename:"PurchasingCompany", company:{id:companyId}, location:{id:locationId}, contact:{id:contactId} };
function context() {
  return {
    customer:{id:customerId,companyContactProfiles:[{id:contactId,company:{id:companyId},roleAssignments:complete([
      {company:{id:companyId},companyContact:{id:contactId},companyLocation:{id:locationId},role:{id:gid("CompanyContactRole",9)}},
    ])}]},
    companyLocation:{id:locationId,company:{id:companyId},currency:"USD",
      buyerExperienceConfiguration:{checkoutToDraft:true,deposit:null,paymentTermsTemplate:{id:gid("PaymentTermsTemplate",10),name:"Net 30",paymentTermsType:"NET",dueInDays:30}},
      catalogs:complete([{__typename:"CompanyLocationCatalog",id:gid("CompanyLocationCatalog",11),status:"ACTIVE",publication:{id:publicationId}}])},
  };
}
function variants() {
  return {nodes:[{id:variantId,availableForSale:true,requiresComponents:false,publishedOnPublication:true,
    product:{status:"ACTIVE",isGiftCard:false,requiresSellingPlan:false},
    contextualPricing:{price:money("80.00"),quantityRule:{minimum:2,maximum:10,increment:2},quantityPriceBreaks:complete([])}}]};
}
function calculated() {
  return {draftOrderCalculate:{userErrors:[],calculatedDraftOrder:{purchasingEntity:entity,
    presentmentCurrencyCode:"USD",lineItems:[{variant:{id:variantId},quantity:2,originalUnitPriceSet:bag("80")}],
    subtotalPriceSet:bag("160"),totalTaxSet:bag("16"),totalShippingPriceSet:bag("0"),totalPriceSet:bag("176"),warnings:[]}}};
}
function transport(...responses) {
  const calls=[];
  const send=async(document,options)=>{
    calls.push({document,variables:options.variables});
    assert.equal(options.tries,1);
    assert.ok(responses.length,"Unexpected Shopify request");
    return {ok:true,json:async()=>({data:responses.shift()})};
  };
  return {send,calls};
}

test("quote is explicitly dev-only and write scope is required",()=>{
  assert.equal(devQuoteEnabled(environment,shop),true);
  for(const override of [{NODE_ENV:"production"},{CODESPACES:"false"},{B2B_DEV_DRAFT_QUOTE:"0"},{DATABASE_URL:"postgresql://other"}]) {
    assert.equal(devQuoteEnabled({...environment,...override},shop),false);
  }
  assert.equal(devQuoteEnabled(environment,"foreign.myshopify.com"),false);
  assert.equal(quoteScopesGranted(scopes),true);
  assert.equal(quoteScopesGranted(scopes.filter(scope=>scope!=="write_draft_orders")),false);
});

test("validated JWT claims require exact Shopify domain and buyer GID",()=>{
  assert.deepEqual(buyerFromToken({dest:`https://${shop}`,sub:customerId,aud:"fixture"},"fixture"),{shop,customerId});
  for(const token of [{dest:`https://${shop}.evil.test`,sub:customerId},{dest:`http://${shop}`,sub:customerId},
    {dest:`https://${shop}/other`,sub:customerId},{dest:`https://${shop}`,sub:null},{dest:`https://${shop}`,sub:"1"}]) {
    assert.throws(()=>buyerFromToken({...token,aud:"fixture"},"fixture"));
  }
});

test("strict basket rejects identities, price overrides and invalid quantities",()=>{
  for(const input of [{...request(),customerId},{...request(),price:"1"},{...request(),lines:[{variantId,quantity:2,price:"1"}]},
    request(0),request(1.5),request(100001),{...request(),lines:[{variantId:"gid://shopify/Product/6",quantity:1}]}]) {
    assert.throws(()=>validateQuoteInput(input));
  }
  assert.deepEqual(validateQuoteInput({...request(),lines:[{variantId,quantity:1},{variantId,quantity:2}]}).lines,[{variantId,quantity:3}]);
  assert.throws(()=>validateQuoteInput({...request(),lines:[{variantId,quantity:100000},{variantId,quantity:1}]}),/Combined/);
});

test("bounded request parsing rejects oversized or incorrect content",async()=>{
  const make=(body,type="application/json")=>new Request("https://example.invalid/quote",{method:"POST",headers:{"Content-Type":type},body});
  assert.deepEqual(await readQuoteInput(make(JSON.stringify(request()))),request());
  await assert.rejects(readQuoteInput(make("x".repeat(17000))),/too large/);
  await assert.rejects(readQuoteInput(make(JSON.stringify(request()),"application/jsonfoo")),/Invalid/);
  await assert.rejects(readQuoteInput(make("{")));
});

test("live installation and scopes must match the bound tenant",async()=>{
  const identity={shop:{id:tenant.shopifyShopId,myshopifyDomain:shop},currentAppInstallation:{id:tenant.installationId,accessScopes:scopes.map(handle=>({handle}))}};
  const valid=transport(identity);
  await verifyQuoteInstallation(valid.send,shop,tenant);
  assert.equal(valid.calls[0].document,identityQuery);
  for(const update of [{...identity,shop:{...identity.shop,myshopifyDomain:"foreign.myshopify.com"}},
    {...identity,currentAppInstallation:{...identity.currentAppInstallation,id:gid("AppInstallation",99)}},
    {...identity,currentAppInstallation:{...identity.currentAppInstallation,accessScopes:[]}}]) {
    await assert.rejects(verifyQuoteInstallation(transport(update).send,shop,tenant));
  }
});

test("successful calculation sends only Shopify purchasing entity and variant quantities",async()=>{
  const {send,calls}=transport(context(),variants(),calculated(),context());
  const quote=await calculateBuyerQuote(send,customerId,request());
  assert.equal(quote.total,"176");
  assert.equal(quote.lines[0].unitPrice,"80");
  assert.equal(quote.paymentTerms.name,"Net 30");
  assert.equal(quote.checkoutToDraft,true);
  assert.deepEqual(calls.map(call=>call.document),[contextQuery,variantsQuery,calculateMutation,contextQuery]);
  assert.deepEqual(calls[2].variables.input,{purchasingEntity:{purchasingCompany:{companyId,companyLocationId:locationId,companyContactId:contactId}},
    lineItems:[{variantId,quantity:2}],presentmentCurrencyCode:"USD"});
});

test("unauthorized company, revoked role and incomplete membership never calculate",async()=>{
  for(const change of [
    data=>{data.customer.companyContactProfiles=[]},
    data=>{data.companyLocation.company.id=gid("Company",99)},
    data=>{data.customer.companyContactProfiles[0].roleAssignments.pageInfo.hasNextPage=true},
  ]) {
    const data=context();change(data);const {send,calls}=transport(data);
    await assert.rejects(calculateBuyerQuote(send,customerId,request()));
    assert.equal(calls.length,1);
  }
});

test("ambiguous or absent catalog and deposit terms require manual review",async()=>{
  for(const change of [
    data=>{data.companyLocation.catalogs.nodes.push({...data.companyLocation.catalogs.nodes[0],id:gid("CompanyLocationCatalog",99)})},
    data=>{data.companyLocation.catalogs.nodes[0].publication=null},
    data=>{data.companyLocation.buyerExperienceConfiguration.deposit={__typename:"DepositPercentage"}},
  ]) {
    const data=context();change(data);
    const {send,calls}=transport(data);
    await assert.rejects(calculateBuyerQuote(send,customerId,request()),/manual review/);
    assert.equal(calls.length,1);
  }
});

test("unpublished, unavailable, bundled and invalid quantity variants are rejected",async()=>{
  for(const change of [
    v=>{v.publishedOnPublication=false},v=>{v.availableForSale=false},v=>{v.requiresComponents=true},
    v=>{v.product.isGiftCard=true},v=>{v.contextualPricing.quantityRule.minimum=3},
    v=>{v.contextualPricing.quantityPriceBreaks.nodes=[{minimumQuantity:2}]},
  ]) {
    const data=variants();change(data.nodes[0]);const {send,calls}=transport(context(),data);
    await assert.rejects(calculateBuyerQuote(send,customerId,request()));
    assert.equal(calls.length,2);
  }
});

test("price, currency, quantity, purchasing entity mismatch and warnings block quote",async()=>{
  const changes=[
    c=>{c.lineItems[0].originalUnitPriceSet=bag("81")},
    c=>{c.lineItems[0].quantity=1},
    c=>{c.presentmentCurrencyCode="EUR"},
    c=>{c.purchasingEntity={...entity,location:{id:gid("CompanyLocation",99)}}},
    c=>{c.warnings=[{__typename:"DraftOrderWarning"}]},
  ];
  for(const change of changes) {
    const data=calculated();change(data.draftOrderCalculate.calculatedDraftOrder);
    const {send,calls}=transport(context(),variants(),data);
    await assert.rejects(calculateBuyerQuote(send,customerId,request()));
    assert.equal(calls.length,3);
  }
});

test("revocation or changed terms during calculation prevents returning previous quote",async()=>{
  for(const change of [
    data=>{data.customer.companyContactProfiles=[]},
    data=>{data.companyLocation.buyerExperienceConfiguration.paymentTermsTemplate.dueInDays=60},
  ]) {
    const refreshed=context();change(refreshed);
    const {send,calls}=transport(context(),variants(),calculated(),refreshed);
    await assert.rejects(calculateBuyerQuote(send,customerId,request()));
    assert.equal(calls.length,4);
  }
});

test("client payload excludes historical prices and blocks unavailable items",()=>{
  const buyer={companyId,locationId,customerId};
  assert.deepEqual(quotePayload(buyer,[{variantId,quantity:2,status:"unverified",historicalPrice:"1"}]),request());
  assert.throws(()=>quotePayload(buyer,[{variantId,quantity:2,status:"unavailable"}]));
  assert.equal(REVIEWED_QUOTE_ENDPOINT,"");
});

test("client never reads token for unconfigured or invalid endpoint; no redirect or credentials",async()=>{
  for(const endpoint of ["","http://example.invalid/api/buyer/quote","https://user@example.invalid/api/buyer/quote","https://example.invalid/api/other"]) {
    await assert.rejects(requestQuote(endpoint,async()=>assert.fail("token"),async()=>assert.fail("fetch"),request()));
  }
  const quote={currency:"USD",lines:[{variantId,quantity:2,unitPrice:"80"}],subtotal:"160",tax:"16",shipping:"0",total:"176",
    checkoutToDraft:true,paymentTerms:{name:"Net 30",type:"NET"}};
  const result=await requestQuote("https://example.invalid/api/buyer/quote",async()=>"synthetic",async(url,options)=>{
    assert.equal(url,"https://example.invalid/api/buyer/quote");
    assert.equal(options.redirect,"error");assert.equal(options.credentials,"omit");
    assert.equal(options.headers.Authorization,"Bearer synthetic");
    assert.deepEqual(JSON.parse(options.body),request());
    return {ok:true,json:async()=>({quote})};
  },request());
  assert.deepEqual(result,quote);
});

test("official customer account SDK rejects forged or expired JWT, and app audience is independently checked",async()=>{
  const secret="synthetic-draft-quote-secret";
  const app=shopifyApp({apiKey:"fixture",apiSecretKey:secret,apiVersion:ApiVersion.October26,
    appUrl:"https://example.invalid",distribution:AppDistribution.AppStore,
    sessionStorage:{loadSession:async()=>undefined},future:{expiringOfflineAccessTokens:true}});
  const now=Math.floor(Date.now()/1000);
  const payload={dest:shop,sub:customerId,aud:"fixture",iat:now,nbf:now-1,exp:now+300,jti:"synthetic"};
  function jwt(data,key=secret){
    const encoded=Buffer.from(JSON.stringify({alg:"HS256",typ:"JWT"})).toString("base64url")+"."+Buffer.from(JSON.stringify(data)).toString("base64url");
    return encoded+"."+createHmac("sha256",key).update(encoded).digest("base64url");
  }
  const req=token=>new Request("https://example.invalid/api/buyer/quote",{method:"POST",headers:{Authorization:`Bearer ${token}`}});
  const valid=await app.authenticate.public.customerAccount(req(jwt(payload)));
  assert.deepEqual(buyerFromToken(valid.sessionToken,"fixture"),{shop,customerId});
  const foreign=await app.authenticate.public.customerAccount(req(jwt({...payload,aud:"other-app"})));
  assert.throws(()=>buyerFromToken(foreign.sessionToken,"fixture"),/identity unavailable/);
  await assert.rejects(app.authenticate.public.customerAccount(req(jwt(payload,"wrong-secret"))),error=>error.status===401);
  await assert.rejects(app.authenticate.public.customerAccount(req(jwt({...payload,exp:now-100}))),error=>error.status===401);
});
