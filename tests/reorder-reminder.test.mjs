import test from "node:test";
import assert from "node:assert/strict";
import { reminderToken, verifyReminderToken, sandboxConfig } from "../app/modules/reorder/reminder-links.server.ts";
import { tickReminder, setReminderPreference } from "../app/modules/reorder/reminder.server.ts";
import { cancelSupersededReminders } from "../app/modules/reorder/reminder-cancellation.server.ts";

const secret="synthetic-secret-for-reminder-token-tests";
const origin="https://example.invalid";
const id="8943c240-2871-4faa-afa4-7366352b3ef7";
const key={shopId:"fixture",installationId:"installation",locationId:"gid://shopify/CompanyLocation/1"};
const now=new Date("2026-12-08T10:00:00Z");
const scope="read_orders,read_all_orders";
test("signed links are purpose-bound, expire and reject tampering",()=>{
 const token=reminderToken(secret,id,"review",now);
 assert.equal(verifyReminderToken(secret,token,"review",now),id);
 assert.equal(verifyReminderToken(secret,token,"opt-out",now),null);
 assert.equal(verifyReminderToken(secret,"a"+token.slice(1),"review",now),null);
 assert.equal(verifyReminderToken(secret,token,"review",new Date("2026-12-15T10:00:00Z")),null);
 assert.equal(verifyReminderToken(secret+"x",token,"review",now),null);
 assert.equal(verifyReminderToken(secret,token,"review",new Date(NaN)),null);
});
test("sandbox is default-off and rejects production, foreign databases and unsafe link origins",()=>{
 const env={NODE_ENV:"development",CODESPACES:"true",B2B_REMINDER_SANDBOX:"1",
 DATABASE_URL:"postgresql://b2b_dev:local_dev_only@postgres:5432/b2b_dev",B2B_REMINDER_SECRET:secret,SHOPIFY_APP_URL:origin};
 assert.deepEqual(sandboxConfig(env),{origin,secret});
 for(const overrides of [{NODE_ENV:"production"},{B2B_REMINDER_SANDBOX:"0"},{DATABASE_URL:"postgresql://other"},
 {SHOPIFY_APP_URL:"http://example.invalid"},{SHOPIFY_APP_URL:"https://user@example.invalid"},{B2B_REMINDER_SECRET:"short"}]){
  assert.equal(sandboxConfig({...env,...overrides}),null);
 }
});
function fixture({enabled=true,complete=true}={}){
 const dates=[3,4,5,6,7].map(day=>new Date(Date.UTC(2026,11,day)));
 let job=null;
 const anchor={id:"order",orderedAt:dates.at(-1),financialStatus:"PAID",total:{gt:()=>true}};
 let captures=0;
 const tx={
  companyLocation:{findUnique:async()=>({id:key.locationId,name:"Fixture",company:{id:"company",name:"Fixture"}})},
  shop:{findUnique:async()=>({installationId:key.installationId})},
  uninstallEvent:{fields:{deliveries:0},findFirst:async()=>null},
  syncRun:{findFirst:async()=>({status:complete?"completed":"running",checkpoint:{completed:complete},updatedAt:new Date("2026-12-07T10:00:00Z"),orderHistoryAccess:"extended",orderHistoryCount:5,orderHistoryOldestAt:dates[0],orderHistoryNewestAt:dates.at(-1)})},
  order:{count:async()=>5,findMany:async()=>dates.map(orderedAt=>({orderedAt})),findFirst:async()=>anchor},
  reminderPreference:{
   findUnique:async({where})=>{assert.deepEqual(where.shopId_locationId_installationId,key);return{enabled}},
   upsert:async({update})=>{enabled=update.enabled},
  },
  reorderReminder:{
   upsert:async({where,create})=>{assert.equal(where.shopId_locationId_installationId_cycleDay.cycleDay,"2026-12-07");return job??=( {...create,id,state:"pending"} )},
   updateMany:async({where,data})=>{
    if(!job||job.state!=="pending"||(where.anchorOrderId&&where.anchorOrderId.not===job.anchorOrderId)||
       (where.anchorOrderedAt&&job.anchorOrderedAt>where.anchorOrderedAt.lte))return{count:0};
    if(data.state==="captured")captures++;
    Object.assign(job,data);return{count:1};
   },
  }
 };
 return {tx,anchor,job:()=>job,captures:()=>captures};
}
test("future schedule reuses its cycle and captures exactly one sandbox message when due",async()=>{
 const f=fixture(),config={origin,secret};
 const before=new Date("2026-12-08T08:00:00Z");
 assert.equal(await tickReminder(f.tx,key,scope,before,config),"scheduled");
 assert.equal(f.job().dueAt.toISOString(),"2026-12-08T09:00:00.000Z");
 assert.equal(await tickReminder(f.tx,key,scope,now,config),"captured");
 assert.equal(await tickReminder(f.tx,key,scope,now,config),"captured");
 assert.equal(f.captures(),1);
 assert.equal(f.job().sandboxMessage.to,"reorder@example.invalid");
 const token=new URL(f.job().sandboxMessage.optOutUrl).searchParams.get("token");
 assert.equal(verifyReminderToken(secret,token,"opt-out",now),id);
});
test("opt-out and incomplete evidence never create messages",async()=>{
 for(const [f,status] of [[fixture({enabled:false}),"opted-out"],[fixture({complete:false}),"insufficient"]]){
  assert.equal(await tickReminder(f.tx,key,scope,now,{origin,secret}),status);
  assert.equal(f.job(),null);
 }
});
test("new order cancels pending reminder, while replay and older orders leave it pending",async()=>{
 const f=fixture(), config={origin,secret};
 await tickReminder(f.tx,key,scope,new Date("2026-12-08T08:00:00Z"),config);
 await cancelSupersededReminders(f.tx,key.shopId,key.locationId,f.anchor.id,now);
 await cancelSupersededReminders(f.tx,key.shopId,key.locationId,"older",new Date("2026-12-06"));
 assert.equal(f.job().state,"pending");
 await cancelSupersededReminders(f.tx,key.shopId,key.locationId,"newer",now);
 assert.equal(await tickReminder(f.tx,key,scope,now,config),"cancelled");
 assert.equal(f.captures(),0);
});
test("disabling preference cancels pending cycle and suppresses capture",async()=>{
 const f=fixture(), config={origin,secret};
 await tickReminder(f.tx,key,scope,new Date("2026-12-08T08:00:00Z"),config);
 await setReminderPreference(f.tx,key,false);
 assert.equal(f.job().state,"cancelled");
 assert.equal(await tickReminder(f.tx,key,scope,now,config),"opted-out");
 assert.equal(f.captures(),0);
});
