import { getOrderPage, getOrderLines, verifyLocation } from "./buyer-reorder.mjs";

const DAY_MS = 86400000;
export const MIN_PURCHASE_DAYS = 5;
const MAX_ORDERS = 100;
const MAX_LINES = 2500;
const MAX_REQUESTS = 250;
const MAX_ITEMS = 100;
const MAX_QUANTITY = 100000;

export const currentVariantsQuery = `query SuggestionCurrentVariants($ids: [ID!]!) {
  nodes(ids: $ids) {
    ... on ProductVariant {
      id sku title availableForSale currentlyNotInStock requiresComponents
      product { title isGiftCard requiresSellingPlan }
    }
  }
}`;

const dateDay = value => new Date(value).toISOString().slice(0, 10);
function median(values) {
  const sorted = [...values].sort((a,b)=>a-b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle-1] + sorted[middle]) / 2;
}

// The five distinct purchase-day threshold follows the cadence evidence
// policy. Quantities are descriptive medians, not demand forecasts.
export function suggestQuantities(purchases) {
  const days = new Set(purchases.map(purchase => dateDay(purchase.processedAt)));
  if (days.size < MIN_PURCHASE_DAYS) return { status: "insufficient-history", purchaseDays: days.size, items: [] };
  const groups = new Map();
  const orderIds = new Set();
  const lineIds = new Set();
  let totalLines = 0;
  for (const purchase of purchases) {
    if (orderIds.has(purchase.id) || !Array.isArray(purchase.lines)) throw new Error("Invalid purchase history");
    orderIds.add(purchase.id);
    const day = dateDay(purchase.processedAt);
    for (const line of purchase.lines) {
      if (++totalLines > MAX_LINES || lineIds.has(line.id) ||
          !Number.isSafeInteger(line.quantity) || line.quantity < 0) throw new Error("Invalid purchase history");
      lineIds.add(line.id);
      if (!line.quantity) continue;
      // Exact historical variant ID only. A deleted variant without an ID
      // remains a separate historical flagged row; never match by SKU.
      const key = line.variantId ?? line.id;
      const group = groups.get(key) ?? { latest: line, date: purchase.processedAt, quantities: new Map(), changed: false, blocked: false };
      if (group.latest.sku !== line.sku || group.latest.title !== line.title || group.latest.variantTitle !== line.variantTitle) group.changed = true;
      if (line.status === "unavailable") group.blocked = true;
      if (Date.parse(purchase.processedAt) > Date.parse(group.date)) {
        group.latest = line;
        group.date = purchase.processedAt;
      }
      const total = (group.quantities.get(day) ?? 0) + line.quantity;
      if (total > MAX_QUANTITY) group.blocked = true;
      group.quantities.set(day, total);
      groups.set(key, group);
    }
  }
  const items = [];
  for (const [id, group] of groups) {
    const recurring = group.quantities.size >= 2;
    if (!recurring && !group.blocked) continue;
    const quantity = Math.round(median([...group.quantities.values()]));
    const blocked = group.blocked || group.changed || quantity > MAX_QUANTITY;
    items.push({
      ...group.latest, id, quantity, maxQuantity: MAX_QUANTITY,
      purchaseDays: group.quantities.size, lastPurchaseDay: dateDay(group.date),
      status: blocked ? "unavailable" : "unverified",
      reason: group.changed ? "Historical product details changed; select manually" :
        blocked ? group.latest.status === "unavailable" ? group.latest.reason : "Historical quantity or item needs manual review" :
          "Company catalog availability needs verification",
    });
  }
  items.sort((a,b)=>b.purchaseDays-a.purchaseDays || b.lastPurchaseDay.localeCompare(a.lastPurchaseDay) || a.id.localeCompare(b.id));
  if (items.length > MAX_ITEMS) return { status:"history-limit", purchaseDays:days.size, items:[] };
  return {status:items.length ? "ready" : "no-recurring-items", purchaseDays:days.size, items};
}

// Recheck exact IDs in the public storefront. No name/SKU-based substitute.
// Missing or incomplete lookups remain flagged and cannot be auto-selected.
export async function verifySuggestedVariants(query, items) {
  const ids = [...new Set(items.filter(item=>item.status==="unverified").map(item=>item.variantId))];
  const current = new Map();
  for (let index=0;index<ids.length;index+=50) {
    const batch=ids.slice(index,index+50);
    const result=await query(currentVariantsQuery,{variables:{ids:batch}});
    if (result?.errors?.length || !Array.isArray(result?.data?.nodes) || result.data.nodes.length!==batch.length) {
      throw new Error("Current catalog lookup incomplete");
    }
    for (let offset=0; offset<batch.length; offset++) {
      const node=result.data.nodes[offset];
      if (node!==null && node?.id!==batch[offset]) throw new Error("Current catalog identity mismatch");
      current.set(batch[offset],node);
    }
  }
  return items.map(item=>{
    if (item.status==="unavailable") return item;
    const node=current.get(item.variantId);
    let reason=null;
    if (!node) reason="Variant no longer visible; select manually";
    else if (node.availableForSale!==true || node.currentlyNotInStock!==false) reason="Out of stock or unavailable in storefront";
    else if (node.requiresComponents!==false || node.product?.isGiftCard!==false || node.product.requiresSellingPlan!==false) reason="Product requires manual selection";
    else if (typeof node.title!=="string" || typeof node.product?.title!=="string" ||
      (node.sku??"")!==item.sku || node.title!==item.variantTitle || node.product.title!==item.title) reason="Current product or SKU changed; select manually";
    return reason ? {...item,status:"unavailable",reason} : item;
  });
}

export async function generateSuggestedBasket(fetcher, query, buyer, asOf = new Date()) {
  if (!(asOf instanceof Date) || !Number.isFinite(asOf.getTime())) throw new Error("Invalid history date");
  let requests=0;
  const boundedFetch=(url,options)=>{
    if (++requests>MAX_REQUESTS) throw new Error("History exceeds suggestion limit");
    return fetcher(url,options);
  };
  const orders=[];
  const orderIds=new Set(), cursors=new Set();
  let cursor=null;
  do {
    const page=await getOrderPage(boundedFetch,buyer,cursor,true);
    for(const order of page.orders) {
      if(orderIds.has(order.id)) throw new Error("Repeated order");
      orderIds.add(order.id);
      if(orderIds.size>MAX_ORDERS) throw new Error("History exceeds suggestion limit");
      const time=Date.parse(order.processedAt);
      if(time>asOf.getTime()) throw new Error("Invalid purchase date");
      if(order.eligible && time>=asOf.getTime()-60*DAY_MS) orders.push(order);
    }
    cursor=page.nextCursor;
    if(cursor && (cursors.has(cursor)||orderIds.size>=MAX_ORDERS)) throw new Error("History exceeds suggestion limit");
    if(cursor)cursors.add(cursor);
  }while(cursor);
  const purchaseDays=new Set(orders.map(order=>dateDay(order.processedAt))).size;
  if(purchaseDays<MIN_PURCHASE_DAYS)return {status:"insufficient-history",purchaseDays,items:[]};
  const purchases=[];
  let lines=0;
  for(const order of orders){
    const items=await getOrderLines(boundedFetch,buyer,order.id,order);
    lines+=items.length;
    if(lines>MAX_LINES)throw new Error("History exceeds suggestion limit");
    purchases.push({...order,lines:items});
  }
  const result=suggestQuantities(purchases);
  const checked=await verifySuggestedVariants(query,result.items);
  await verifyLocation(boundedFetch,buyer);
  return {...result,items:checked};
}
