import { fetchCatalogPage, failure } from "../sync/catalog-transport.mjs";

// Company and location identifiers and names are the only fields requested.
export const DIRECTORY_QUERIES = Object.freeze({"companies":"query SyncCompanies($after: String) { shop { id myshopifyDomain } currentAppInstallation { id } companies(first: 25, after: $after, sortKey: ID) { nodes { id name } pageInfo { hasNextPage endCursor } } }","locations":"query SyncCompanyLocations($after: String) { shop { id myshopifyDomain } currentAppInstallation { id } companyLocations(first: 25, after: $after, sortKey: ID) { nodes { id name company { id name } } pageInfo { hasNextPage endCursor } } }"});
function obj(v){return v!==null&&typeof v==="object"&&!Array.isArray(v)?v:null;}
function gid(v,kind){return typeof v==="string"&&v.length<=128&&new RegExp("^gid://shopify/"+kind+"/[0-9]+$").test(v);}
function name(v){return typeof v==="string"&&v.length<=1000&&!v.includes("\0");}
export function parseDirectoryPage(raw,kind,expected,previousCursor){
 const fail=code=>({ok:false,code});
 if(kind!=="companies"&&kind!=="locations")return fail("INVALID_PAGE");
 const body=obj(raw);
 if(!body||(body.errors!==undefined&&!Array.isArray(body.errors)))return fail("INVALID_PAGE");
 if(body.errors?.length){
  const codes=body.errors.map(e=>obj(obj(e)?.extensions)?.code);
  return fail(codes.every(c=>c==="THROTTLED")?"THROTTLED":codes.every(c=>c==="INTERNAL_SERVER_ERROR")?"SERVER":"PERMISSION");
 }
 const data=obj(body.data),shop=obj(data?.shop),installation=obj(data?.currentAppInstallation);
 if(!gid(expected?.shopifyShopId,"Shop")||!gid(expected?.installationId,"AppInstallation")||typeof expected?.domain!=="string"||!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(expected.domain)||shop?.id!==expected.shopifyShopId||shop?.myshopifyDomain!==expected.domain||installation?.id!==expected.installationId)return fail("AUTH");
 const connection=obj(kind==="companies"?data?.companies:data?.companyLocations),info=obj(connection?.pageInfo),nodes=connection?.nodes;
 if(!Array.isArray(nodes)||nodes.length>25||typeof info?.hasNextPage!=="boolean")return fail("INVALID_PAGE");
 const done=!info.hasNextPage,cursor=done?null:info.endCursor;
 if(!done&&(nodes.length===0||typeof cursor!=="string"||!cursor||cursor.length>1024||cursor===previousCursor))return fail("INVALID_PAGE");
 const items=[],seen=new Set(),parents=new Map();
 for(const rawNode of nodes){
  const node=obj(rawNode);
  if(!gid(node?.id,kind==="companies"?"Company":"CompanyLocation")||!name(node?.name)||seen.has(node.id))return fail("INVALID_PAGE");
  seen.add(node.id);
  if(kind==="companies"){items.push({id:node.id,name:node.name});continue;}
  const company=obj(node.company);
  if(!gid(company?.id,"Company")||!name(company?.name))return fail("INVALID_PAGE");
  if(parents.has(company.id)&&parents.get(company.id)!==company.name)return fail("INVALID_PAGE");
  parents.set(company.id,company.name);
  items.push({id:node.id,name:node.name,companyId:company.id,companyName:company.name});
 }
 return {ok:true,page:{items,cursor,done}};
}

export function fetchDirectoryPage(send, kind, expected, cursor) {
  if (kind !== "companies" && kind !== "locations") return Promise.resolve(failure("INVALID_PAGE"));
  return fetchCatalogPage(send, DIRECTORY_QUERIES[kind],
    (body, identity, after) => parseDirectoryPage(body, kind, identity, after), expected, cursor);
}
