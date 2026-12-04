// Read-only adapter. The caller must supply a verified Shopify Admin transport.
// No credentials, URL selection, scheduling, or real API calls in this module.
const PRODUCT_QUERY = "query SyncProducts($after: String) {\n  shop { id myshopifyDomain }\n  currentAppInstallation { id }\n  products(first: 25, after: $after, sortKey: ID) {\n    nodes { id title }\n    pageInfo { hasNextPage endCursor }\n  }\n}";
function object(value){return value!==null&&typeof value==="object"&&!Array.isArray(value)?value:null;}
function delayFromCost(body){
 const cost=object(object(body.extensions)?.cost);
 const throttle=object(cost?.throttleStatus);
 const requested=cost?.requestedQueryCost, available=throttle?.currentlyAvailable, rate=throttle?.restoreRate;
 if(![requested,available,rate].every(v=>typeof v==="number"&&Number.isFinite(v)&&v>=0)||rate===0)return 2000;
 return Math.max(1000,Math.ceil(Math.max(0,requested-available)/rate*1000));
}
function retryHeader(value,now){
 if(!value)return 0;
 if(/^\d+$/.test(value))return Number(value)*1000;
 const date=Date.parse(value);return Number.isFinite(date)?Math.max(0,date-now):0;
}
function failure(code,delay=0){return {ok:false,code,delayMs:delay};}
export function parseProductResponse(body,expected,cursor){
 const root=object(body);if(!root)return failure("INVALID_PAGE");
 if(root.errors!==undefined&&!Array.isArray(root.errors))return failure("INVALID_PAGE");
 if(root.errors?.length){
  const codes=root.errors.map(e=>object(object(e)?.extensions)?.code);
  if(codes.every(c=>c==="THROTTLED"))return failure("THROTTLED",delayFromCost(root));
  if(codes.some(c=>c==="ACCESS_DENIED"||c==="FORBIDDEN"))return failure("PERMISSION");
  if(codes.every(c=>c==="INTERNAL_SERVER_ERROR"))return failure("SERVER");
  return failure("PERMISSION");
 }
 const data=object(root.data),shop=object(data?.shop),installation=object(data?.currentAppInstallation);
 if(!shop||!installation||shop.id!==expected.shopifyShopId||shop.myshopifyDomain!==expected.domain||installation.id!==expected.installationId)return failure("AUTH");
 const products=object(data?.products),info=object(products?.pageInfo),nodes=products?.nodes;
 if(!Array.isArray(nodes)||nodes.length>25||typeof info?.hasNextPage!=="boolean")return failure("INVALID_PAGE");
 const done=!info.hasNextPage,next=done?null:info.endCursor;
 if(!done&&(nodes.length===0||typeof next!=="string"||!next||next.length>1024||next===cursor))return failure("INVALID_PAGE");
 const items=[];
 for(const node of nodes){
  const n=object(node);
  if(typeof n?.id!=="string"||!/^gid:\/\/shopify\/Product\/\d+$/.test(n.id)||typeof n.title!=="string"||n.title.length>1000||n.title.includes("\0"))return failure("INVALID_PAGE");
  items.push({id:n.id,title:n.title});
 }
 return {ok:true,page:{items,cursor:next,done},delayMs:delayFromCost(root)};
}
export async function fetchProductPage(send,expected,cursor){
 if(!/^gid:\/\/shopify\/Shop\/\d+$/.test(expected.shopifyShopId)||!/^gid:\/\/shopify\/AppInstallation\/\d+$/.test(expected.installationId)||!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(expected.domain))return failure("AUTH");
 if(cursor!==null&&(typeof cursor!=="string"||!cursor||cursor.length>1024))return failure("INVALID_PAGE");
 try{
  const response=await send(PRODUCT_QUERY,{variables:{after:cursor},signal:AbortSignal.timeout(10000)});
  const delay=retryHeader(response.headers.get("Retry-After"),Date.now());
  if(response.status===429)return failure("THROTTLED",Math.max(2000,delay));
  if(response.status===401)return failure("AUTH");
  if(response.status===403)return failure("PERMISSION");
  if(response.status>=500)return failure("SERVER",delay);
  if(!response.ok)return failure("PERMISSION");
  let body;try{body=await response.json();}catch{return failure("INVALID_PAGE");}
  const result=parseProductResponse(body,expected,cursor);
  return {...result,delayMs:Math.max(result.delayMs,delay)};
 }catch{return failure("NETWORK");}
}
export { retryHeader };
