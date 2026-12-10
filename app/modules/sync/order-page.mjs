import { delayFromCost, failure, fetchCatalogPage } from "./catalog-transport.mjs";

const pageSize = 25;
const identity = "shop { id myshopifyDomain } currentAppInstallation { id accessScopes { handle } }";
const purchasingEntity = `
  purchasingEntity {
    __typename
    ... on PurchasingCompany { company { id } location { id } }
  }
`;
const ordersQuery = `
  query SyncB2BOrders($after: String) {
    ${identity}
    orders(first: ${pageSize}, after: $after, sortKey: ID) {
      nodes {
        id createdAt updatedAt name displayFinancialStatus
        totalPriceSet { shopMoney { amount currencyCode } }
        totalOutstandingSet { shopMoney { amount currencyCode } }
        ${purchasingEntity}
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;
const linesQuery = `
  query SyncB2BOrderLines($orderId: ID!, $after: String) {
    ${identity}
    order(id: $orderId) {
      id updatedAt
      ${purchasingEntity}
      lineItems(first: ${pageSize}, after: $after) {
        nodes {
          id quantity sku variant { id }
          originalUnitPriceSet { shopMoney { amount currencyCode } }
          discountedTotalSet { shopMoney { amount currencyCode } }
        }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
`;

function isId(value, resource) {
  return typeof value === "string" &&
    value.startsWith(`gid://shopify/${resource}/`) &&
    /^\d+$/.test(value.slice(`gid://shopify/${resource}/`.length));
}

function validCompany(entity) {
  return entity?.__typename === "PurchasingCompany" &&
    isId(entity.company?.id, "Company") &&
    isId(entity.location?.id, "CompanyLocation");
}

function parseResponse(body, expected, cursor, selectConnection, parseItem) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return failure("INVALID_PAGE");
  if (body.errors !== undefined && !Array.isArray(body.errors)) return failure("INVALID_PAGE");
  if (body.errors?.length) {
    const codes = body.errors.map(error => error?.extensions?.code);
    if (codes.every(code => code === "THROTTLED")) return failure("THROTTLED", delayFromCost(body));
    if (codes.every(code => code === "INTERNAL_SERVER_ERROR")) return failure("SERVER");
    return failure("PERMISSION");
  }

  const { shop, currentAppInstallation } = body.data ?? {};
  if (shop?.id !== expected.shopifyShopId || shop?.myshopifyDomain !== expected.domain ||
      currentAppInstallation?.id !== expected.installationId) return failure("AUTH");

  const scopes = currentAppInstallation.accessScopes;
  if (!Array.isArray(scopes) || scopes.some(scope => typeof scope?.handle !== "string")) return failure("INVALID_PAGE");
  if (!scopes.some(scope => scope.handle === "read_orders")) return failure("PERMISSION");
  const historyAccess = scopes.some(scope => scope.handle === "read_all_orders") ? "extended" : "standard";

  const connection = selectConnection(body.data);
  const { nodes, pageInfo } = connection ?? {};
  if (!Array.isArray(nodes) || nodes.length > pageSize ||
      typeof pageInfo?.hasNextPage !== "boolean") return failure("INVALID_PAGE");

  const done = !pageInfo.hasNextPage;
  const next = done ? null : pageInfo.endCursor;
  if (!done && (!nodes.length || typeof next !== "string" ||
      !next || next.length > 1024 || next === cursor)) return failure("INVALID_PAGE");

  const items = [];
  const ids = new Set();
  for (const node of nodes) {
    const item = parseItem(node);
    if (!item || ids.has(item.id)) return failure("INVALID_PAGE");
    ids.add(item.id);
    items.push(item);
  }
  return { ok: true, page: { items, cursor: next, done, historyAccess } };
}

function parseOrder(node) {
  if (!isId(node?.id, "Order") || typeof node.createdAt !== "string" ||
      !Number.isFinite(Date.parse(node.createdAt))) return null;

  const { id, createdAt, purchasingEntity: entity } = node;
  if (entity === null || entity?.__typename === "Customer") {
    return { id, createdAt, classification: "retail" };
  }
  if (!validCompany(entity)) return { id, createdAt, classification: "unresolved" };

  const total = parseMoney(node.totalPriceSet);
  const outstanding = parseMoney(node.totalOutstandingSet, true);
  if (!total || !outstanding || total.currencyCode !== outstanding.currencyCode ||
      typeof node.name !== "string" || !node.name ||
      (node.displayFinancialStatus !== null && typeof node.displayFinancialStatus !== "string") ||
      typeof node.updatedAt !== "string" || !Number.isFinite(Date.parse(node.updatedAt))) return null;

  return {
    id, createdAt, classification: "b2b",
    updatedAt: node.updatedAt,
    name: node.name,
    financialStatus: node.displayFinancialStatus ?? "UNKNOWN",
    total,
    outstanding,
    companyId: entity.company.id,
    locationId: entity.location.id,
  };
}

function parseMoney(value, signed = false) {
  const money = value?.shopMoney;
  if (typeof money?.amount !== "string" || money.amount.length > 64 ||
      !(signed ? /^-?\d+(?:\.\d+)?$/ : /^\d+(?:\.\d+)?$/).test(money.amount) ||
      typeof money.currencyCode !== "string" || !/^[A-Z]{3}$/.test(money.currencyCode)) return null;
  return { amount: money.amount, currencyCode: money.currencyCode };
}

function parseLine(node) {
  if (!isId(node?.id, "LineItem") || !Number.isSafeInteger(node.quantity) || node.quantity < 0 ||
      (node.sku !== null && (typeof node.sku !== "string" ||
       node.sku.length > 1000 || node.sku.includes("\0"))) ||
      (node.variant !== null && !isId(node.variant?.id, "ProductVariant"))) return null;
  const originalUnitPrice = parseMoney(node.originalUnitPriceSet);
  const discountedTotal = parseMoney(node.discountedTotalSet);
  if (!originalUnitPrice || !discountedTotal ||
      originalUnitPrice.currencyCode !== discountedTotal.currencyCode) return null;
  return {
    id: node.id,
    quantity: node.quantity,
    sku: node.sku,
    variantId: node.variant?.id ?? null,
    originalUnitPrice,
    discountedTotal,
  };
}

export function fetchOrderPage(send, expected, cursor) {
  const parse = (body, tenant, after) =>
    parseResponse(body, tenant, after, data => data.orders, parseOrder);
  return fetchCatalogPage(send, ordersQuery, parse, expected, cursor);
}

// Bind each separately paginated line response to the selected B2B order.
export function fetchOrderLinePage(send, expected, order, cursor) {
  if (order?.classification !== "b2b" || !isId(order.id, "Order") ||
      !isId(order.companyId, "Company") || !isId(order.locationId, "CompanyLocation")) {
    return Promise.resolve(failure("INVALID_PAGE"));
  }

  const parse = (body, tenant, after) => parseResponse(body, tenant, after, data => {
    const result = data.order;
    const entity = result?.purchasingEntity;
    if (result?.id !== order.id || result.updatedAt !== order.updatedAt || !validCompany(entity) ||
        entity.company.id !== order.companyId || entity.location.id !== order.locationId) return null;
    return result.lineItems;
  }, parseLine);

  return fetchCatalogPage(send, linesQuery, parse, expected, cursor, { orderId: order.id });
}
