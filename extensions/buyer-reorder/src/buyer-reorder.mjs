const endpoint = "shopify://customer-account/api/2026-10/graphql.json";
const pageSize = 25;
const maxPages = 100;

const entityFields = `purchasingEntity {
  __typename
  ... on PurchasingCompany { company { id } location { id } }
}`;

export const membershipQuery = `query BuyerMembership($after: String, $locationAfter: String) {
  customer {
    id
    companyContacts(first: 1, after: $after) {
      nodes {
        id
        company { id }
        locations(first: 50, after: $locationAfter) {
          nodes { id name }
          pageInfo { hasNextPage endCursor }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;

export const ordersQuery = `query LocationOrders($locationId: ID!, $after: String) {
  companyLocation(id: $locationId) {
    id
    orders(first: ${pageSize}, after: $after) {
      nodes { id name processedAt ${entityFields} }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;

export const linesQuery = `query OrderLines($orderId: ID!, $after: String) {
  order(id: $orderId) {
    id
    ${entityFields}
    lineItems(first: ${pageSize}, after: $after) {
      nodes {
        id title variantTitle variantId sku quantity giftCard
        group { id }
        customAttributes { key }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;

export const suggestionOrdersQuery = ordersQuery.replace("query LocationOrders", "query SuggestionOrders")
  .replace("id name processedAt", "id name processedAt financialStatus cancelledAt totalPrice { amount currencyCode }");
export const paidSuggestionLinesQuery = linesQuery.replace("query OrderLines", "query SuggestionLines")
  .replace("    id\n", "    id processedAt financialStatus cancelledAt totalPrice { amount currencyCode }\n");

export const availabilityQuery = `query ReorderAvailability($ids: [ID!]!) {
  nodes(ids: $ids) {
    ... on ProductVariant { id availableForSale }
  }
}`;

function gid(id, type) {
  return typeof id === "string" && new RegExp(`^gid://shopify/${type}/[0-9]+$`).test(id);
}

export function buyerContext(customer, purchasingCompany) {
  const rawId = customer?.id;
  const customerId = typeof rawId === "string" && /^[0-9]+$/.test(rawId)
    ? `gid://shopify/Customer/${rawId}` : rawId;
  const companyId = purchasingCompany?.company?.id;
  const locationId = purchasingCompany?.location?.id;
  if (!gid(customerId, "Customer") || !gid(companyId, "Company") || !gid(locationId, "CompanyLocation")) return null;
  return { customerId, companyId, locationId };
}

async function accountQuery(fetcher, query, variables) {
  const response = await fetcher(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) throw new Error("Buyer data unavailable");
  const result = await response.json();
  if (result.errors?.length || !result.data) throw new Error("Buyer data unavailable");
  return result.data;
}

function connection(value, previous = null) {
  if (!Array.isArray(value?.nodes) || value.nodes.some(node => !node || typeof node !== "object") || typeof value.pageInfo?.hasNextPage !== "boolean") {
    throw new Error("Incomplete buyer data");
  }
  const cursor = value.pageInfo.hasNextPage ? value.pageInfo.endCursor : null;
  if (value.pageInfo.hasNextPage && (typeof cursor !== "string" || !cursor || cursor === previous)) {
    throw new Error("Invalid pagination");
  }
  return { nodes: value.nodes, cursor };
}

export async function verifyLocation(fetcher, context) {
  let after = null;
  const visitedContacts = new Set();
  for (let page = 0; page < maxPages; page++) {
    const data = await accountQuery(fetcher, membershipQuery, { after, locationAfter: null });
    if (data.customer?.id !== context.customerId) throw new Error("Buyer identity changed");
    const contacts = connection(data.customer.companyContacts, after);
    if (contacts.nodes.length > 1) throw new Error("Invalid contact response");
    const contact = contacts.nodes[0];
    if (contact?.company?.id === context.companyId) {
      const name = await findLocation(fetcher, context, contact, after);
      if (name !== null) return name;
    }
    if (!contacts.cursor) break;
    if (visitedContacts.has(contacts.cursor)) throw new Error("Invalid pagination");
    visitedContacts.add(contacts.cursor);
    after = contacts.cursor;
  }
  throw new Error("Company location authorization unavailable");
}

async function findLocation(fetcher, context, contact, after) {
  if (!gid(contact.id, "CompanyContact")) throw new Error("Invalid contact");
  let page = connection(contact.locations);
  const visited = new Set();
  for (let index = 0; index < maxPages; index++) {
    const location = page.nodes.find(node => node.id === context.locationId);
    if (location && typeof location.name === "string") return location.name;
    if (!page.cursor) return null;
    if (visited.has(page.cursor)) throw new Error("Invalid pagination");
    visited.add(page.cursor);
    const locationAfter = page.cursor;
    const { customer } = await accountQuery(fetcher, membershipQuery, { after, locationAfter });
    if (customer?.id !== context.customerId) throw new Error("Buyer identity changed");
    const contacts = connection(customer.companyContacts, after);
    const nextContact = contacts.nodes[0];
    if (contacts.nodes.length !== 1 || nextContact.id !== contact.id ||
        nextContact.company?.id !== context.companyId) throw new Error("Contact changed");
    page = connection(nextContact.locations, locationAfter);
  }
  throw new Error("Company location pagination limit reached");
}

function assertOrder(order, context, expectedId) {
  const entity = order?.purchasingEntity;
  if (!gid(order?.id, "Order") || (expectedId && order.id !== expectedId) ||
      entity?.__typename !== "PurchasingCompany" || entity.company?.id !== context.companyId ||
      entity.location?.id !== context.locationId) throw new Error("Order authorization unavailable");
}

function suggestionEligibility(order) {
  const processedAt = Date.parse(order.processedAt);
  const amount = order.totalPrice?.amount;
  if (!Number.isFinite(processedAt) || !Object.hasOwn(order, "financialStatus") ||
      !Object.hasOwn(order, "cancelledAt") || (order.cancelledAt !== null && typeof order.cancelledAt !== "string") ||
      typeof amount !== "string" || !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(amount)) {
    throw new Error("Incomplete purchase evidence");
  }
  return order.financialStatus === "PAID" && order.cancelledAt === null && /[1-9]/.test(amount);
}

export async function getOrderPage(fetcher, context, after = null, forSuggestion = false) {
  const locationName = await verifyLocation(fetcher, context);
  const { companyLocation } = await accountQuery(fetcher, forSuggestion ? suggestionOrdersQuery : ordersQuery, { locationId: context.locationId, after });
  if (companyLocation?.id !== context.locationId) throw new Error("Location response mismatch");
  const page = connection(companyLocation.orders, after);
  const seen = new Set();
  const orders = page.nodes.map(order => {
    assertOrder(order, context);
    if (seen.has(order.id) || typeof order.name !== "string" || typeof order.processedAt !== "string") {
      throw new Error("Invalid order response");
    }
    seen.add(order.id);
    return { id: order.id, name: order.name, processedAt: order.processedAt, ...(forSuggestion ? { eligible: suggestionEligibility(order) } : {}) };
  });
  return { locationName, orders, nextCursor: page.cursor };
}

function normalizeLine(line) {
  if (!gid(line?.id, "LineItem") || typeof line.title !== "string" ||
      !Number.isSafeInteger(line.quantity) || line.quantity < 0 ||
      typeof line.giftCard !== "boolean" || !Array.isArray(line.customAttributes)) {
    throw new Error("Invalid order line");
  }
  const variantId = gid(line.variantId, "ProductVariant") ? line.variantId : null;
  const blocked = !variantId || line.giftCard || line.group != null || line.customAttributes.length > 0 || line.quantity < 1;
  return {
    id: line.id, variantId, title: line.title, variantTitle: line.variantTitle ?? "",
    sku: line.sku ?? "", quantity: line.quantity,
    status: blocked ? "unavailable" : "unverified",
    reason: !variantId ? "Variant no longer available" : blocked ? "Requires manual selection" : "Company catalog availability needs verification",
  };
}

export async function getOrderLines(fetcher, context, orderId, expectedPurchase = null) {
  if (!gid(orderId, "Order")) throw new Error("Invalid order");
  const lines = [];
  const seen = new Set();
  const visited = new Set();
  let after = null;
  for (let page = 0; page < maxPages; page++) {
    await verifyLocation(fetcher, context);
    const { order } = await accountQuery(fetcher, expectedPurchase ? paidSuggestionLinesQuery : linesQuery, { orderId, after });
    assertOrder(order, context, orderId);
    if (expectedPurchase && (!suggestionEligibility(order) || order.processedAt !== expectedPurchase.processedAt)) throw new Error("Purchase evidence changed");
    const result = connection(order.lineItems, after);
    for (const raw of result.nodes) {
      const line = normalizeLine(raw);
      if (seen.has(line.id)) throw new Error("Duplicate order line");
      seen.add(line.id);
      lines.push(line);
    }
    if (!result.cursor) return lines;
    if (visited.has(result.cursor)) throw new Error("Invalid pagination");
    visited.add(result.cursor);
    after = result.cursor;
  }
  throw new Error("Order has too many lines to load safely");
}

// Public storefront availability is advisory. Never claim a B2B location can buy
// a variant on the basis of public availability or use historical prices as quotes.
export async function checkAvailability(query, lines) {
  const ids = [...new Set(lines.filter(line => line.status === "unverified").map(line => line.variantId))];
  const unavailable = new Set();
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    try {
      const result = await query(availabilityQuery, { variables: { ids: batch } });
      if (result.errors?.length || !Array.isArray(result.data?.nodes)) continue;
      for (const node of result.data.nodes) {
        if (batch.includes(node?.id) && node.availableForSale === false) unavailable.add(node.id);
      }
    } catch {
      // An unavailable lookup cannot establish eligibility.
    }
  }
  return lines.map(line => unavailable.has(line.variantId) && line.status === "unverified"
    ? { ...line, status: "unavailable", reason: "Currently unavailable in storefront" } : line);
}

export function isValidQuantity(quantity, maximum = 2147483647) {
  return Number.isSafeInteger(quantity) && quantity >= 0 && quantity <= maximum;
}

export function setQuantity(basket, lineId, quantity) {
  const line = basket.find(item => item.id === lineId);
  if (!isValidQuantity(quantity, line?.maxQuantity ?? 2147483647)) throw new Error("Enter a valid whole quantity");
  return basket.flatMap(line => line.id !== lineId
    ? [line] : quantity === 0 ? [] : line.status === "unavailable" ? [line] : [{ ...line, quantity }]);
}
