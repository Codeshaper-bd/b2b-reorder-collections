import { customerAccountDestination } from "./payment-destination.mjs";
import { MAX_SCHEDULES, moneyUnits } from "./aging.mjs";

export const scheduleQuery = `query ReceivableSchedules($id: ID!, $after: String) {
  shop { id myshopifyDomain customerAccountsV2 { customerAccountsVersion url } }
  currentAppInstallation { id accessScopes { handle } }
  order(id: $id) {
    id updatedAt totalOutstandingSet { shopMoney { amount currencyCode } }
    purchasingEntity { __typename ... on PurchasingCompany { location { id } } }
    paymentTerms { paymentSchedules(first: 25, after: $after) {
      nodes { id dueAt completedAt totalBalance { amount currencyCode } balanceDue { amount currencyCode } }
      pageInfo { hasNextPage endCursor }
    } }
  }
}`;

function date(value) {
  if (value === null) return null;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw new Error("invalid-date");
  return new Date(value);
}

export async function fetchSchedules(send, identity, order) {
  let after = null, updatedAt, accountUrl;
  const rows = [], cursors = new Set(), ids = new Set();
  do {
    const response = await send(scheduleQuery,{variables:{id:order.id,after},tries:1,signal:AbortSignal.timeout(10000)});
    if (!response.ok) throw new Error("schedule-transport");
    const result = await response.json();
    const {shop,currentAppInstallation,order: remote} = result.data ?? {};
    const scopes = currentAppInstallation?.accessScopes?.map(scope=>scope.handle) ?? [];
    if (result.errors?.length || shop?.id !== identity.shopifyShopId || shop?.myshopifyDomain !== identity.domain ||
        currentAppInstallation?.id !== identity.installationId || !scopes.includes("read_orders") ||
        !scopes.includes("read_payment_terms") || remote?.id !== order.id ||
        remote.purchasingEntity?.__typename !== "PurchasingCompany" || remote.purchasingEntity.location?.id !== order.locationId) {
      throw new Error("schedule-identity");
    }
    const destination = customerAccountDestination(shop.customerAccountsV2, identity);
    if (after === null) accountUrl = destination;
    else if (accountUrl !== destination) accountUrl = null;
    if (!date(remote.updatedAt) || (updatedAt && updatedAt !== remote.updatedAt)) throw new Error("order-changed");
    updatedAt = remote.updatedAt;
    const money = remote.totalOutstandingSet?.shopMoney;
    if (money?.currencyCode !== order.currency || moneyUnits(money.amount) !== moneyUnits(order.outstanding.toString())) throw new Error("order-changed");
    if (remote.paymentTerms === null && after === null) return { rows: [], accountUrl: null };
    const {nodes,pageInfo} = remote.paymentTerms?.paymentSchedules ?? {};
    if (!Array.isArray(nodes) || nodes.length > 25 || typeof pageInfo?.hasNextPage !== "boolean") throw new Error("schedule-incomplete");
    for (const row of nodes) {
      if (!/^gid:\/\/shopify\/PaymentSchedule\/\d{1,30}$/.test(row?.id ?? "") || ids.has(row.id) ||
          row.balanceDue?.currencyCode !== order.currency || row.totalBalance?.currencyCode !== order.currency) throw new Error("schedule-invalid");
      moneyUnits(row.balanceDue.amount);
      moneyUnits(row.totalBalance.amount);
      ids.add(row.id);
      rows.push({id:row.id, dueAt:date(row.dueAt), completedAt:date(row.completedAt), currency:order.currency,
        amount:row.totalBalance.amount,balanceDue:row.balanceDue.amount});
      if (rows.length > MAX_SCHEDULES) throw new Error("schedule-limit");
    }
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
    if (pageInfo.hasNextPage && (typeof after !== "string" || !after || after.length > 1024 || cursors.has(after) || !nodes.length)) throw new Error("schedule-cursor");
    if (after) cursors.add(after);
  } while (after);
  return { rows, accountUrl };
}
