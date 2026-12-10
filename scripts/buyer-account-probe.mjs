// Read-only feasibility probe for a synthetic buyer in a Customer Account extension.
export const BUYER_CONTEXT_QUERY = `query BuyerContext {
  customer {
    id
    companyContacts(first: 50) {
      nodes {
        company { id }
        locations(first: 50) {
          nodes { id }
          pageInfo { hasNextPage }
        }
      }
      pageInfo { hasNextPage }
    }
  }
}`;

export const BUYER_ORDERS_QUERY = `query BuyerLocationOrders($locationId: ID!) {
  companyLocation(id: $locationId) {
    id
    orders(first: 50) {
      nodes {
        id
        purchasingEntity {
          __typename
          ... on PurchasingCompany {
            company { id }
            location { id }
          }
        }
      }
      pageInfo { hasNextPage }
    }
  }
}`;

const customerAccountEndpoint = "shopify://customer-account/api/2026-10/graphql.json";

async function query(fetcher, document, variables = {}) {
  const response = await fetcher(customerAccountEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: document, variables }),
  });
  if (!response.ok) throw new Error("Customer Account API request failed");
  const envelope = await response.json();
  if (envelope.errors?.length || !envelope.data) {
    throw new Error("Customer Account API did not return complete data");
  }
  return envelope.data;
}

function completeNodes(connection) {
  if (connection?.pageInfo?.hasNextPage !== false || !Array.isArray(connection.nodes)) {
    throw new Error("Probe requires complete small synthetic fixtures");
  }
  return connection.nodes;
}

function validId(id, type) {
  return typeof id === "string" && new RegExp(`^gid://shopify/${type}/[0-9]+$`).test(id);
}

// The extension runtime authenticates these requests. Never supply an Admin token.
export async function probeBuyerLocation(fetcher, locationId) {
  if (!validId(locationId, "CompanyLocation")) throw new Error("Invalid location");
  const { customer } = await query(fetcher, BUYER_CONTEXT_QUERY);
  if (!validId(customer?.id, "Customer")) throw new Error("Buyer identity unavailable");

  const companies = new Set();
  for (const contact of completeNodes(customer.companyContacts)) {
    if (!validId(contact.company?.id, "Company")) continue;
    const locations = completeNodes(contact.locations);
    if (locations.some((location) => location.id === locationId)) {
      companies.add(contact.company.id);
    }
  }
  if (companies.size !== 1) throw new Error("Location authorization unavailable");
  const [companyId] = companies;

  const { companyLocation } = await query(fetcher, BUYER_ORDERS_QUERY, { locationId });
  if (companyLocation?.id !== locationId) throw new Error("Location response mismatch");

  const seen = new Set();
  for (const order of completeNodes(companyLocation.orders)) {
    const entity = order.purchasingEntity;
    if (!validId(order.id, "Order") || seen.has(order.id) ||
        entity?.__typename !== "PurchasingCompany" ||
        entity.company?.id !== companyId || entity.location?.id !== locationId) {
      throw new Error("Order identity or purchasing entity mismatch");
    }
    seen.add(order.id);
  }

  // Report counts only, never IDs, customer details or tokens.
  return { authorized: true, orderCount: seen.size };
}

export const LOCATION_PRICE_QUERY = `query LocationPrice($variantId: ID!, $locationId: ID!) {
  productVariant(id: $variantId) {
    id
    contextualPricing(context: { companyLocationId: $locationId }) {
      price { amount currencyCode }
    }
  }
}`;

// Use only with an authenticated Admin client in the synthetic dev store.
// Expected values must come from the configured location catalog.
export async function probeLocationPrice(send, { variantId, locationId, expectedAmount, expectedCurrency }) {
  if (!validId(variantId, "ProductVariant") || !validId(locationId, "CompanyLocation")) {
    throw new Error("Invalid price fixture");
  }
  const response = await send(LOCATION_PRICE_QUERY, { variables: { variantId, locationId } });
  if (!response.ok) throw new Error("Contextual price request failed");
  const envelope = await response.json();
  const variant = envelope.data?.productVariant;
  if (envelope.errors?.length || variant?.id !== variantId) throw new Error("Contextual price unavailable");
  const price = variant.contextualPricing?.price;
  const decimal = /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;
  const normalize = (amount) => amount.includes(".") ? amount.replace(/0+$/, "").replace(/\.$/, "") : amount;
  if (typeof price?.amount !== "string" || !decimal.test(price.amount) ||
      typeof expectedAmount !== "string" || !decimal.test(expectedAmount) ||
      !/^[A-Z]{3}$/.test(expectedCurrency) || price.currencyCode !== expectedCurrency ||
      normalize(price.amount) !== normalize(expectedAmount)) {
    throw new Error("Contextual price does not match configured fixture");
  }
  return { matched: true };
}
