const devShop = "codeshaper-b2b-dev.myshopify.com";
const requiredScopes = ["read_companies", "read_customers", "read_products", "read_payment_terms", "write_draft_orders"];
const maxLines = 100;
const maxQuantity = 100000;
const maxBytes = 16384;

export function devQuoteEnabled(env, shop) {
  return env.NODE_ENV === "development" && env.CODESPACES === "true" &&
    env.B2B_DEV_DRAFT_QUOTE === "1" &&
    env.DATABASE_URL === "postgresql://b2b_dev:local_dev_only@postgres:5432/b2b_dev" &&
    shop === devShop;
}

export function quoteScopesGranted(scopes) {
  return Array.isArray(scopes) && requiredScopes.every(scope => scopes.includes(scope));
}

function gid(value, type) {
  return typeof value === "string" && new RegExp(`^gid://shopify/${type}/[0-9]+$`).test(value);
}

export function buyerFromToken(token, expectedAudience) {
  // The SDK validates the signature and expiry, but public extension auth
  // disables audience verification. Apply the expected client ID explicitly.
  if (typeof expectedAudience !== "string" || !expectedAudience || token?.aud !== expectedAudience ||
      !gid(token?.sub, "Customer") || typeof token.dest !== "string") {
    throw new Error("Buyer identity unavailable");
  }
  const match = /^(?:https:\/\/)?([a-z0-9][a-z0-9-]*\.myshopify\.com)\/?$/.exec(token.dest);
  if (!match) throw new Error("Buyer identity unavailable");
  return { shop: match[1], customerId: token.sub };
}

function exactKeys(value, keys) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

export function validateQuoteInput(input) {
  if (!exactKeys(input, ["companyId", "locationId", "lines"]) ||
      !gid(input.companyId, "Company") || !gid(input.locationId, "CompanyLocation") ||
      !Array.isArray(input.lines) || !input.lines.length || input.lines.length > maxLines) {
    throw new Error("Invalid basket");
  }
  const quantities = new Map();
  for (const line of input.lines) {
    if (!exactKeys(line, ["variantId", "quantity"]) || !gid(line.variantId, "ProductVariant") ||
        !Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > maxQuantity) {
      throw new Error("Invalid basket line");
    }
    const quantity = (quantities.get(line.variantId) ?? 0) + line.quantity;
    if (quantity > maxQuantity) throw new Error("Combined quantity exceeds limit");
    quantities.set(line.variantId, quantity);
  }
  return { companyId: input.companyId, locationId: input.locationId,
    lines: [...quantities].map(([variantId, quantity]) => ({ variantId, quantity })) };
}

export async function readQuoteInput(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "") || !request.body) {
    throw new Error("Invalid quote request");
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0, body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) throw new Error("Quote request too large");
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
    return validateQuoteInput(JSON.parse(body));
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export const identityQuery = `query QuoteInstallation {
  shop { id myshopifyDomain }
  currentAppInstallation { id accessScopes { handle } }
}`;
export const contextQuery = `query QuoteBuyerContext($customerId: ID!, $locationId: ID!) {
  customer(id: $customerId) {
    id
    companyContactProfiles {
      id company { id }
      roleAssignments(first: 50) {
        nodes { company { id } companyContact { id } companyLocation { id } role { id } }
        pageInfo { hasNextPage }
      }
    }
  }
  companyLocation(id: $locationId) {
    id company { id } currency
    buyerExperienceConfiguration {
      checkoutToDraft deposit { __typename }
      paymentTermsTemplate { id name paymentTermsType dueInDays }
    }
    catalogs(first: 20) {
      nodes { __typename id status publication { id } }
      pageInfo { hasNextPage }
    }
  }
}`;
export const variantsQuery = `query QuoteVariants($ids: [ID!]!, $locationId: ID!, $publicationId: ID!) {
  nodes(ids: $ids) {
    ... on ProductVariant {
      id availableForSale requiresComponents publishedOnPublication(publicationId: $publicationId)
      product { status isGiftCard requiresSellingPlan }
      contextualPricing(context: {companyLocationId: $locationId}) {
        price { amount currencyCode }
        quantityRule { minimum maximum increment }
        quantityPriceBreaks(first: 1) { nodes { minimumQuantity } pageInfo { hasNextPage } }
      }
    }
  }
}`;
const presentment = "presentmentMoney { amount currencyCode }";
export const calculateMutation = `mutation CalculateBuyerDraft($input: DraftOrderInput!) {
  draftOrderCalculate(input: $input) {
    calculatedDraftOrder {
      purchasingEntity { __typename ... on PurchasingCompany { company { id } location { id } contact { id } } }
      presentmentCurrencyCode
      lineItems { variant { id } quantity originalUnitPriceSet { ${presentment} } }
      subtotalPriceSet { ${presentment} }
      totalTaxSet { ${presentment} }
      totalShippingPriceSet { ${presentment} }
      totalPriceSet { ${presentment} }
      warnings { __typename }
    }
    userErrors { field message }
  }
}`;

async function query(send, document, variables = {}) {
  const response = await send(document, { variables, tries: 1 });
  if (!response.ok) throw new Error("Shopify quote unavailable");
  const result = await response.json();
  if (result?.errors?.length || !result?.data) throw new Error("Shopify quote unavailable");
  return result.data;
}

function complete(connection) {
  if (!Array.isArray(connection?.nodes) || connection.pageInfo?.hasNextPage !== false) {
    throw new Error("Incomplete Shopify context");
  }
  return connection.nodes;
}

export async function verifyQuoteInstallation(send, shop, tenant) {
  const result = await query(send, identityQuery);
  const installation = result.currentAppInstallation;
  if (!gid(tenant?.shopifyShopId, "Shop") || !gid(tenant?.installationId, "AppInstallation") ||
      result.shop?.myshopifyDomain !== shop || result.shop?.id !== tenant.shopifyShopId ||
      installation?.id !== tenant.installationId ||
      !quoteScopesGranted(installation?.accessScopes?.map(scope => scope.handle))) {
    throw new Error("Shop installation or scopes unavailable");
  }
}

async function verifyContext(send, customerId, input) {
  const { customer, companyLocation } = await query(send, contextQuery, { customerId, locationId: input.locationId });
  if (customer?.id !== customerId || !Array.isArray(customer.companyContactProfiles) ||
      companyLocation?.id !== input.locationId || companyLocation.company?.id !== input.companyId) {
    throw new Error("Buyer location authorization unavailable");
  }
  const contacts = new Set();
  for (const contact of customer.companyContactProfiles) {
    if (contact.company?.id !== input.companyId || !gid(contact.id, "CompanyContact")) continue;
    const assignments = complete(contact.roleAssignments);
    if (assignments.some(role => role.company?.id === input.companyId && role.companyContact?.id === contact.id &&
        role.companyLocation?.id === input.locationId && gid(role.role?.id, "CompanyContactRole"))) {
      contacts.add(contact.id);
    }
  }
  if (contacts.size !== 1) throw new Error("Buyer location authorization unavailable");
  const [contactId] = contacts;
  const catalogs = complete(companyLocation.catalogs).filter(catalog => catalog.status === "ACTIVE");
  if (catalogs.length !== 1 || catalogs[0].__typename !== "CompanyLocationCatalog" ||
      !gid(catalogs[0].publication?.id, "Publication")) throw new Error("Catalog configuration needs manual review");
  const config = companyLocation.buyerExperienceConfiguration;
  const currency = companyLocation.currency;
  if (!config || typeof config.checkoutToDraft !== "boolean" || config.deposit !== null ||
      !/^[A-Z]{3}$/.test(currency)) throw new Error("Checkout terms need manual review");
  const terms = config.paymentTermsTemplate;
  if (terms !== null && (!gid(terms?.id, "PaymentTermsTemplate") || typeof terms.name !== "string" ||
      typeof terms.paymentTermsType !== "string" || (terms.dueInDays !== null && (!Number.isInteger(terms.dueInDays) || terms.dueInDays < 0)))) {
    throw new Error("Checkout terms unavailable");
  }
  return { contactId, publicationId: catalogs[0].publication.id, currency, checkoutToDraft: config.checkoutToDraft,
    terms: terms ? { id: terms.id, name: terms.name, type: terms.paymentTermsType, dueInDays: terms.dueInDays } : null };
}

function amount(money, currency) {
  if (money?.currencyCode !== currency || typeof money.amount !== "string" ||
      !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(money.amount)) throw new Error("Invalid quote currency or amount");
  return money.amount.includes(".") ? money.amount.replace(/0+$/, "").replace(/\.$/, "") : money.amount;
}

function validRule(quantity, rule) {
  return Number.isSafeInteger(rule?.minimum) && rule.minimum > 0 &&
    Number.isSafeInteger(rule.increment) && rule.increment > 0 &&
    (rule.maximum === null || (Number.isSafeInteger(rule.maximum) && rule.maximum >= rule.minimum)) &&
    quantity >= rule.minimum && (rule.maximum === null || quantity <= rule.maximum) && quantity % rule.increment === 0;
}

async function verifyVariants(send, input, context) {
  const expected = new Map();
  // Limit query complexity with batches.
  for (let index = 0; index < input.lines.length; index += 20) {
    const lines = input.lines.slice(index, index + 20);
    const result = await query(send, variantsQuery, { ids: lines.map(line => line.variantId),
      locationId: input.locationId, publicationId: context.publicationId });
    if (!Array.isArray(result.nodes) || result.nodes.length !== lines.length) throw new Error("Incomplete catalog response");
    for (const line of lines) {
      const matches = result.nodes.filter(node => node?.id === line.variantId);
      const variant = matches[0], pricing = variant?.contextualPricing;
      if (matches.length !== 1 || variant.availableForSale !== true || variant.requiresComponents !== false ||
          variant.publishedOnPublication !== true || variant.product?.status !== "ACTIVE" ||
          variant.product.isGiftCard !== false || variant.product.requiresSellingPlan !== false ||
          !validRule(line.quantity, pricing?.quantityRule) || complete(pricing?.quantityPriceBreaks).length) {
        throw new Error("Variant unavailable, quantity invalid, or volume pricing needs review");
      }
      expected.set(line.variantId, { quantity: line.quantity, unitPrice: amount(pricing.price, context.currency) });
    }
  }
  return expected;
}

// Calculate only. No draft creation, invoice, order, payment or submitted prices.
export async function calculateBuyerQuote(send, customerId, rawInput) {
  if (!gid(customerId, "Customer")) throw new Error("Buyer identity unavailable");
  const input = validateQuoteInput(rawInput);
  const context = await verifyContext(send, customerId, input);
  const expected = await verifyVariants(send, input, context);
  const purchasingCompany = { companyId: input.companyId, companyLocationId: input.locationId, companyContactId: context.contactId };
  const { draftOrderCalculate } = await query(send, calculateMutation, {
    input: { purchasingEntity: { purchasingCompany }, lineItems: input.lines, presentmentCurrencyCode: context.currency },
  });
  const calculated = draftOrderCalculate?.calculatedDraftOrder;
  const entity = calculated?.purchasingEntity;
  if (!Array.isArray(draftOrderCalculate?.userErrors) || draftOrderCalculate.userErrors.length ||
      !Array.isArray(calculated?.warnings) || calculated.warnings.length ||
      entity?.__typename !== "PurchasingCompany" || entity.company?.id !== input.companyId ||
      entity.location?.id !== input.locationId || entity.contact?.id !== context.contactId ||
      calculated.presentmentCurrencyCode !== context.currency ||
      !Array.isArray(calculated.lineItems) || calculated.lineItems.length !== expected.size) {
    throw new Error("Draft calculation did not match buyer context");
  }
  const seen = new Set();
  const lines = calculated.lineItems.map(line => {
    const variantId = line.variant?.id;
    const current = expected.get(variantId);
    const unitPrice = amount(line.originalUnitPriceSet?.presentmentMoney, context.currency);
    if (!current || seen.has(variantId) || current.quantity !== line.quantity || current.unitPrice !== unitPrice) {
      throw new Error("Draft calculation did not match catalog prices");
    }
    seen.add(variantId);
    return { variantId, quantity: line.quantity, unitPrice };
  });
  const refreshed = await verifyContext(send, customerId, input);
  if (JSON.stringify(refreshed) !== JSON.stringify(context)) throw new Error("Buyer context changed");
  return { currency: context.currency, lines,
    subtotal: amount(calculated.subtotalPriceSet?.presentmentMoney, context.currency),
    tax: amount(calculated.totalTaxSet?.presentmentMoney, context.currency),
    shipping: amount(calculated.totalShippingPriceSet?.presentmentMoney, context.currency),
    total: amount(calculated.totalPriceSet?.presentmentMoney, context.currency),
    checkoutToDraft: context.checkoutToDraft,
    paymentTerms: context.terms ? { name: context.terms.name, type: context.terms.type, dueInDays: context.terms.dueInDays } : null,
  };
}
