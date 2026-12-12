import assert from "node:assert/strict";
import test from "node:test";
import { MAX_ORDERS, summarizeReceivables } from "../app/modules/receivables/aging.mjs";
import { fetchSchedules } from "../app/modules/receivables/schedules.mjs";

const asOf = new Date("2026-12-12T00:05:00Z");
const order = { id:"gid://shopify/Order/1", name:"#1", locationId:"gid://shopify/CompanyLocation/1", currency:"USD", outstanding:"90" };
const schedule = { currency:"USD", verifiedAt:asOf, completedAt:null };
const due = days => new Date(asOf.getTime() - days * 86400000);
const identity = { shopifyShopId:"gid://shopify/Shop/1", domain:"test.myshopify.com", installationId:"gid://shopify/AppInstallation/1" };

test("allocates unpaid installment balances at UTC day boundaries and separates currencies", () => {
  const schedules = [0, 1, 30, 31, 60, 61, 90, 91, null].map(days=>({
    ...schedule, dueAt:days===null ? null : due(days), balanceDue:"10",
  }));
  const report = summarizeReceivables([{...order,schedules},{...order,currency:"CAD",outstanding:"1234567890123456.1234",schedules:[]}],asOf);
  assert.deepEqual(report.currencies[1],{currency:"USD",total:"90.0000",amounts:{
    current:"10.0000",days1to30:"20.0000",days31to60:"20.0000",days61to90:"20.0000",days91plus:"10.0000",unallocated:"10.0000",
  }});
  assert.equal(report.currencies[0].amounts.unallocated,"1234567890123456.1234");
  assert.equal(report.rows[0].status,"Missing due date");
});

test("puts the full order in unallocated when schedule evidence is stale or inconsistent", () => {
  for (const changes of [{verifiedAt:due(2)},{balanceDue:null},{balanceDue:"89.9999"},{currency:"CAD"},{completedAt:due(1)}]) {
    const report = summarizeReceivables([{...order,schedules:[{...schedule,balanceDue:"90",dueAt:due(1),...changes}]}],asOf);
    assert.equal(report.currencies[0].amounts.unallocated,"90.0000");
    assert.equal(report.currencies[0].amounts.days1to30,"0.0000");
  }
  assert.equal(summarizeReceivables(Array(MAX_ORDERS+1).fill(order),asOf).status,"order-limit");
});

function page(id, hasNextPage, {domain=identity.domain, updatedAt=asOf.toISOString()}={}) {
  return Response.json({data:{
    shop:{id:identity.shopifyShopId,myshopifyDomain:domain},
    currentAppInstallation:{id:identity.installationId,accessScopes:[{handle:"read_orders"},{handle:"read_payment_terms"}]},
    order:{id:order.id,updatedAt,purchasingEntity:{__typename:"PurchasingCompany",location:{id:order.locationId}},
      totalOutstandingSet:{shopMoney:{amount:"90.00",currencyCode:"USD"}},
      paymentTerms:{paymentSchedules:{nodes:[{id:`gid://shopify/PaymentSchedule/${id}`,dueAt:due(5).toISOString(),completedAt:null,
        totalBalance:{amount:"80.00",currencyCode:"USD"},balanceDue:{amount:"45.00",currencyCode:"USD"}}],
      pageInfo:{hasNextPage,endCursor:"next"}}}},
  }});
}

test("reads each installment page and preserves remaining balance", async () => {
  const cursors = [];
  const { rows } = await fetchSchedules(async (_, {variables})=>{
    cursors.push(variables.after);
    return variables.after ? page(2,false) : page(1,true);
  },identity,order);
  assert.deepEqual(cursors,[null,"next"]);
  assert.deepEqual(rows.map(({amount,balanceDue})=>[amount,balanceDue]),[["80.00","45.00"],["80.00","45.00"]]);
  const report = summarizeReceivables([{...order,schedules:rows.map(row=>({...row,verifiedAt:asOf}))}],asOf);
  assert.equal(report.currencies[0].amounts.days1to30,"90.0000");
});

test("rejects foreign shops, repeated installments and concurrent source changes", async () => {
  await assert.rejects(fetchSchedules(async()=>page(1,false,{domain:"foreign.myshopify.com"}),identity,order),/schedule-identity/);
  await assert.rejects(fetchSchedules(async (_,{variables})=>page(1,!variables.after),identity,order),/schedule-invalid/);
  await assert.rejects(fetchSchedules(async (_,{variables})=>variables.after ? page(2,false,{updatedAt:due(1).toISOString()}) : page(1,true),identity,order),/order-changed/);
});
