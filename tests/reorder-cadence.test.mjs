import test from "node:test";
import assert from "node:assert/strict";
import { cadenceFromPaidOrders, cadenceCoverage, DAY_MS, MAX_LOCATION_ORDERS } from "../app/modules/reorder/cadence.mjs";
import { scopedRepository } from "../app/modules/tenant/repository.server.ts";

const origin = Date.UTC(2026, 8, 1);
const date = (day, hour = 0) => new Date(origin + day * DAY_MS + hour * 3600000);
const dates = days => days.map(day => date(day));
const access = "read_orders,read_all_orders";

test("regular extended history produces median and high evidence confidence", () => {
  const result = cadenceFromPaidOrders(dates([0,7,14,21,28,35,42,49]), date(55), "extended");
  assert.equal(result.medianIntervalDays, 7);
  assert.equal(result.estimatedNextDay, date(56).toISOString().slice(0,10));
  assert.equal(result.status, "upcoming");
  assert.equal(result.daysUntilEstimate, 1);
  assert.equal(result.confidence, "high");
  assert.deepEqual(result.backtest, { samples:5, medianAbsoluteErrorDays:0, maxAbsoluteErrorDays:0 });
});

test("standard history confidence cannot be high even for regular intervals", () => {
  const result = cadenceFromPaidOrders(dates([0,7,14,21,28,35,42,49]), date(56), "standard");
  assert.equal(result.confidence, "moderate");
  assert.equal(result.status, "due");
  assert.equal(result.daysUntilEstimate,0);
});

test("same UTC date collapses distinct orders; sort and median are deterministic", () => {
  const result = cadenceFromPaidOrders([date(5),date(0,23),date(2),date(0),date(5,20)],date(6),"extended");
  assert.equal(result.paidOrderCount,5);
  assert.equal(result.purchaseDays,3);
  assert.equal(result.medianIntervalDays,2.5);
  assert.equal(result.estimatedNextDay,null);
  assert.equal(result.confidence,"insufficient");
});

test("zero, one and four purchase days never produce an estimate",()=>{
  for(const sample of [[],[0],[0,7,14,21]]) {
    const result=cadenceFromPaidOrders(dates(sample),date(28),"extended");
    assert.equal(result.status,"insufficient-history");
    assert.equal(result.estimatedNextDay,null);
  }
});

test("walk-forward backtest uses preceding days only and suppresses irregular history",()=>{
  const result=cadenceFromPaidOrders(dates([0,10,20,50,60]),date(61),"extended");
  // Predictions: day 30 for day 50 (20-day miss), day 60 for day 60 (0).
  assert.deepEqual(result.backtest,{samples:2,medianAbsoluteErrorDays:10,maxAbsoluteErrorDays:20});
  assert.equal(result.confidence,"low");
  assert.equal(result.status,"irregular-history");
  assert.equal(result.estimatedNextDay,null);
});

test("overdue estimate is the single original date; stale cadence suppresses date",()=>{
  const history=dates([0,7,14,21,28]);
  const overdue=cadenceFromPaidOrders(history,date(40),"extended");
  assert.equal(overdue.status,"overdue");
  assert.equal(overdue.daysUntilEstimate,-5);
  const stale=cadenceFromPaidOrders(history,date(50),"extended");
  assert.equal(stale.status,"cadence-stale");
  assert.equal(stale.estimatedNextDay,null);
});

test("invalid or future dates and over-limit inputs fail closed",()=>{
  assert.throws(()=>cadenceFromPaidOrders([new Date(NaN)],date(1),"extended"));
  assert.throws(()=>cadenceFromPaidOrders(dates([2]),date(1),"extended"));
  assert.throws(()=>cadenceFromPaidOrders(Array.from({length:MAX_LOCATION_ORDERS+1},()=>date(0)),date(1),"extended"));
  assert.throws(()=>cadenceFromPaidOrders([],date(1),"unknown"));
});

function run(overrides={}) {
  return {status:"completed",checkpoint:{completed:true},updatedAt:date(65),orderHistoryAccess:"extended",
    orderHistoryCount:5,orderHistoryOldestAt:date(0),orderHistoryNewestAt:date(60),...overrides};
}

test("only verified recent completed scan with matching current scopes qualifies",()=>{
  assert.equal(cadenceCoverage(run(),access,date(66)).status,"ready");
  for(const change of [{status:"queued"},{checkpoint:{completed:false}},{orderHistoryAccess:null},{orderHistoryNewestAt:date(67)}]) {
    assert.equal(cadenceCoverage(run(change),access,date(66)).status,"coverage-unverified");
  }
  assert.equal(cadenceCoverage(run(),"read_orders",date(66)).status,"coverage-unverified");
  assert.equal(cadenceCoverage(run(),"read_products",date(66)).status,"coverage-unverified");
  assert.equal(cadenceCoverage(run(),access,date(73)).status,"coverage-stale");
});

test("standard access trims retained data to current 60-day window",()=>{
  const result=cadenceCoverage(run({orderHistoryAccess:"standard"}),"read_orders",date(66));
  assert.equal(result.status,"ready");
  assert.equal(result.start.toISOString(),date(6).toISOString());
  assert.equal(result.oldest.toISOString(),date(0).toISOString());
});

test("empty or inconsistent history never establishes coverage",()=>{
  assert.equal(cadenceCoverage(run({orderHistoryCount:0,orderHistoryOldestAt:null,orderHistoryNewestAt:null}),access,date(66)).status,"no-history");
  assert.equal(cadenceCoverage(run({orderHistoryCount:0}),access,date(66)).status,"coverage-unverified");
});

function repositoryFixture({scan=run(),storedCount=5,orders=dates([4,18,32,46,60]),pending=false,foreign=false}={}) {
  const calls=[];
  const locationId="gid://shopify/CompanyLocation/1";
  const record=(name,query)=>calls.push({name,query});
  const tx={
    companyLocation:{findUnique:async q=>{record("location",q);return !foreign&&q.where.shopId_id.shopId==="a"&&q.where.shopId_id.id===locationId?
      {id:locationId,name:"Synthetic",company:{id:"gid://shopify/Company/1",name:"Synthetic company"}}:null}},
    shop:{findUnique:async q=>{record("shop",q);return{installationId:"installation-a"}}},
    uninstallEvent:{fields:{deliveries:"deliveries"},findFirst:async q=>{record("uninstall",q);return pending?{digest:"fixture"}:null}},
    syncRun:{findFirst:async q=>{record("run",q);return scan}},
    order:{count:async q=>{record("count",q);return storedCount},findMany:async q=>{record("orders",q);return orders.map(orderedAt=>({orderedAt}))}},
  };
  const db={shop:{findUnique:async q=>q.where.domain==="a.myshopify.com"?{id:"a"}:null},
    $transaction:async (callback,options)=>{assert.equal(options.isolationLevel,"RepeatableRead");return callback(tx)}};
  return {db,calls,locationId};
}

test("tenant repository checks installation, order count and location-scoped paid reads",async()=>{
  const {db,calls,locationId}=repositoryFixture();
  const repo=await scopedRepository(db,"a.myshopify.com");
  const report=await repo.locationCadence(locationId,access,date(66));
  assert.equal(report.status,"ready");
  assert.equal(report.cadence.medianIntervalDays,14);
  assert.deepEqual(calls.find(c=>c.name==="run").query.where,{shopId:"a",installationId:"installation-a",resource:"orders"});
  assert.deepEqual(calls.find(c=>c.name==="run").query.orderBy,[{createdAt:"desc"},{id:"desc"}]);
  const where=calls.find(c=>c.name==="orders").query.where;
  assert.equal(where.shopId,"a");assert.equal(where.locationId,locationId);assert.equal(where.financialStatus,"PAID");
  assert.deepEqual(where.total,{gt:0});
  assert.equal(calls.find(c=>c.name==="orders").query.take,MAX_LOCATION_ORDERS+1);
  assert.equal(calls.find(c=>c.name==="count").query.where.shopId,"a");
});

test("foreign location and malformed identifier do not read order data",async()=>{
  const {db,calls}=repositoryFixture({foreign:true});
  const repo=await scopedRepository(db,"a.myshopify.com");
  assert.equal(await repo.locationCadence("gid://shopify/CompanyLocation/2",access,date(66)),null);
  assert.deepEqual(calls.map(c=>c.name),["location"]);
  await assert.rejects(repo.locationCadence("foreign",access,date(66)),e=>e.status===400);
});

test("incomplete newer scan, pending reconciliation, mismatched count and history bound block estimates",async()=>{
  for(const [options,status] of [
    [{scan:run({status:"running"})},"coverage-unverified"],
    [{pending:true},"coverage-unverified"],
    [{storedCount:6},"coverage-mismatch"],
    [{orders:Array.from({length:MAX_LOCATION_ORDERS+1},()=>date(1))},"history-limit"],
  ]) {
    const {db,calls,locationId}=repositoryFixture(options);
    const repo=await scopedRepository(db,"a.myshopify.com");
    const report=await repo.locationCadence(locationId,access,date(66));
    assert.equal(report.status,status);assert.equal(report.cadence,null);
    if(status!=="history-limit")assert.ok(!calls.some(c=>c.name==="orders"));
  }
});
