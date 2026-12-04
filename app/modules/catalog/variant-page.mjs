import { fetchCatalogPage } from "../sync/catalog-transport.mjs";

// Read-only query/normalizer for the future reviewed sync transport. No API calls or writes here.
export const VARIANT_QUERY = "query CatalogVariantPage($after: String) {\n  shop { id myshopifyDomain }\n  currentAppInstallation { id }\n  productVariants(first: 25, after: $after, sortKey: ID) {\n    nodes { id sku product { id title } }\n    pageInfo { hasNextPage endCursor }\n  }\n}";
function obj(v){return v!==null&&typeof v==="object"&&!Array.isArray(v)?v:null;}
function validGid(v,kind){return typeof v==="string"&&v.length<=128&&new RegExp("^gid://shopify/"+kind+"/[0-9]+$").test(v);}
function validText(v){return typeof v==="string"&&v.length<=1000&&!v.includes("\0");}
export function parseVariantPage(raw,expected,previousCursor){
 const fail=code=>({ok:false,code});
 const body=obj(raw);
 if(!body||(body.errors!==undefined&&!Array.isArray(body.errors)))return fail("INVALID_PAGE");
 if(body.errors?.length){
  const codes=body.errors.map(e=>obj(obj(e)?.extensions)?.code);
  return fail(codes.every(c=>c==="THROTTLED")?"THROTTLED":codes.every(c=>c==="INTERNAL_SERVER_ERROR")?"SERVER":"PERMISSION");
 }
 const data=obj(body.data),shop=obj(data?.shop),installation=obj(data?.currentAppInstallation);
 if(!validGid(expected?.shopifyShopId,"Shop")||!validGid(expected?.installationId,"AppInstallation")||typeof expected?.domain!=="string"||! /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(expected.domain)||shop?.id!==expected.shopifyShopId||shop?.myshopifyDomain!==expected.domain||installation?.id!==expected.installationId)return fail("AUTH");
 const connection=obj(data?.productVariants),info=obj(connection?.pageInfo),nodes=connection?.nodes;
 if(!Array.isArray(nodes)||nodes.length>25||typeof info?.hasNextPage!=="boolean")return fail("INVALID_PAGE");
 const done=!info.hasNextPage,cursor=done?null:info.endCursor;
 if(!done&&(nodes.length===0||typeof cursor!=="string"||!cursor||cursor.length>1024||cursor===previousCursor))return fail("INVALID_PAGE");
 const items=[],seen=new Set();
 for(const rawNode of nodes){
  const node=obj(rawNode),product=obj(node?.product);
  if(!validGid(node?.id,"ProductVariant")||!validGid(product?.id,"Product")||!validText(product?.title)||(node.sku!==null&&!validText(node.sku))||seen.has(node.id))return fail("INVALID_PAGE");
  seen.add(node.id);
  items.push({id:node.id,productId:product.id,productTitle:product.title,sku:node.sku});
 }
 return {ok:true,page:{items,cursor,done}};
}

export function fetchVariantPage(send, expected, cursor) {
  return fetchCatalogPage(send, VARIANT_QUERY, parseVariantPage, expected, cursor);
}
