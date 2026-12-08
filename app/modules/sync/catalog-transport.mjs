function object(value){return value!==null&&typeof value==="object"&&!Array.isArray(value)?value:null;}
export function delayFromCost(body){
 const cost=object(object(body.extensions)?.cost);
 const throttle=object(cost?.throttleStatus);
 const requested=cost?.requestedQueryCost, available=throttle?.currentlyAvailable, rate=throttle?.restoreRate;
 if(![requested,available,rate].every(v=>typeof v==="number"&&Number.isFinite(v)&&v>=0)||rate===0)return 2000;
 return Math.max(1000,Math.ceil(Math.max(0,requested-available)/rate*1000));
}
export function retryHeader(value,now){
 if(!value)return 0;
 if(/^\d+$/.test(value))return Number(value)*1000;
 const date=Date.parse(value);return Number.isFinite(date)?Math.max(0,date-now):0;
}
export function failure(code,delay=0){return {ok:false,code,delayMs:delay};}
export async function fetchCatalogPage(send, query, parseResponse, expected, cursor, variables = {}){
 if(!/^gid:\/\/shopify\/Shop\/\d+$/.test(expected.shopifyShopId)||!/^gid:\/\/shopify\/AppInstallation\/\d+$/.test(expected.installationId)||!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(expected.domain))return failure("AUTH");
 if(cursor!==null&&(typeof cursor!=="string"||!cursor||cursor.length>1024))return failure("INVALID_PAGE");
 try{
  const response=await send(query,{variables:{...variables,after:cursor},signal:AbortSignal.timeout(10000)});
  const delay=retryHeader(response.headers.get("Retry-After"),Date.now());
  if(response.status===429)return failure("THROTTLED",Math.max(2000,delay));
  if(response.status===401)return failure("AUTH");
  if(response.status===403)return failure("PERMISSION");
  if(response.status>=500)return failure("SERVER",delay);
  if(!response.ok)return failure("PERMISSION");
  let body;try{body=await response.json();}catch{return failure("INVALID_PAGE");}
  const result=parseResponse(body,expected,cursor);
  return {...result,delayMs:Math.max(result.delayMs ?? (result.ok || result.code === "THROTTLED" ? delayFromCost(body) : 0), delay)};
 }catch{return failure("NETWORK");}
}
