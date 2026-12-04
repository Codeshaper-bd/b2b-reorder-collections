import { delayFromCost, failure, fetchCatalogPage } from "./catalog-transport.mjs";

// Read-only adapter. The caller must supply a verified Shopify Admin transport.
// No credentials, URL selection, scheduling, or real API calls in this module.
const PRODUCT_QUERY = "query SyncProducts($after: String) {\n  shop { id myshopifyDomain }\n  currentAppInstallation { id }\n  products(first: 25, after: $after, sortKey: ID) {\n    nodes { id title }\n    pageInfo { hasNextPage endCursor }\n  }\n}";
function object(value){return value!==null&&typeof value==="object"&&!Array.isArray(value)?value:null;}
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
export function fetchProductPage(send, expected, cursor) {
  return fetchCatalogPage(send, PRODUCT_QUERY, parseProductResponse, expected, cursor);
}
export { retryHeader } from "./catalog-transport.mjs";
