// Synthetic reference model only. No DB, network, app imports, credentials or scheduling.
// Not a production queue; transaction and concurrency are simulated, not proven.
export class SyntheticSync {
  constructor(){this.shops=new Map();this.runs=new Map();this.leases=new Map();this.rows=new Map();}
  install(shop,installation){this.shops.set(shop,installation);}
  enqueue({shop,installation,key,window}){
    if(this.shops.get(shop)!==installation||!installation)throw Error("identity");
    const id=JSON.stringify([shop,installation,"products",key]);
    const existing=this.runs.get(id);
    if(existing){if(existing.window!==window)throw Error("key-conflict");return id;}
    this.runs.set(id,{shop,installation,window,cursor:null,status:"queued",due:0,attempts:0,pages:0,seen:[]});
    return id;
  }
  claim(id,now){
    const r=this.runs.get(id);if(!r||this.shops.get(r.shop)!==r.installation||["completed","exhausted","blocked"].includes(r.status)||r.due>now)return null;
    const old=this.leases.get(r.shop);
    if(old&&old.until>now)return null;
    if(r.attempts>=5){r.status="exhausted";return null;}
    const lease={id,shop:r.shop,installation:r.installation,epoch:(old?.epoch??0)+1,until:now+60_000,cursor:r.cursor};
    this.leases.set(r.shop,lease);r.status="running";r.attempts++;return {...lease};
  }
  fenced(lease,now){
    const active=this.leases.get(lease.shop),r=this.runs.get(lease.id);
    if(!r||!active||active.id!==lease.id||active.epoch!==lease.epoch||active.until<=now||
       r.status!=="running"||r.cursor!==lease.cursor||r.shop!==lease.shop||r.installation!==lease.installation||
       this.shops.get(lease.shop)!==lease.installation)throw Error("stale-lease");
    return r;
  }
  release(lease){this.leases.set(lease.shop,{...lease,until:0});}
  commit(lease,now,{items,cursor,done},injectFailure=false){
    const r=this.fenced(lease,now);
    if(!Array.isArray(items)||items.length>25||typeof done!=="boolean"||
       (!done&&(typeof cursor!=="string"||!cursor||cursor.length>1024||r.seen.includes(cursor)))||
       (done&&cursor!==null))throw Error("invalid-page");
    const next=new Map(this.rows);
    for(const item of items){
      if(!item||typeof item.id!=="string"||!item.id||typeof item.title!=="string"||Object.keys(item).some(k=>!["id","title"].includes(k)))throw Error("invalid-row");
      next.set(JSON.stringify([r.shop,item.id]),{id:item.id,title:item.title});
    }
    if(injectFailure)throw Error("injected-before-commit");
    this.rows=next;
    this.runs.set(lease.id,{...r,cursor,status:done?"completed":r.pages+1>=1000?"blocked":"queued",attempts:0,pages:r.pages+1,seen:done?r.seen:[...r.seen,cursor]});
    this.release(lease);
  }
  fail(lease,now,code,retryAfterMs=0){
    const r=this.fenced(lease,now);
    const retryable=["THROTTLED","NETWORK","SERVER","INVALID_PAGE"].includes(code);
    const validDelay=Number.isSafeInteger(retryAfterMs)&&retryAfterMs>=0&&retryAfterMs<=86_400_000;
    const status=!retryable||!validDelay?"blocked":r.attempts>=5?"exhausted":"retry_wait";
    const delay=validDelay?Math.max(retryAfterMs,Math.min(300_000,2000*2**(r.attempts-1))):0;
    this.runs.set(lease.id,{...r,status,due:now+delay});
    this.release(lease);
  }
  snapshot(id){const r=this.runs.get(id);return r?{...r,seen:[...r.seen]}:null;}
  count(shop){return [...this.rows.keys()].filter(k=>JSON.parse(k)[0]===shop).length;}
}
