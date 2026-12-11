// Deliberately unset until the development app origin and network capability
// have been reviewed. Never derive the destination from a merchant setting.
export const REVIEWED_QUOTE_ENDPOINT = "";

// Use variant IDs and quantities alone; all money comes from Shopify.
export function quotePayload(buyer, basket) {
  if (!buyer || !Array.isArray(basket) || !basket.length || basket.length > 100) throw new Error("Basket unavailable.");
  const quantities = new Map();
  for (const item of basket) {
    if (item.status === "unavailable" || typeof item.variantId !== "string" ||
        !/^gid:\/\/shopify\/ProductVariant\/[0-9]+$/.test(item.variantId) ||
        !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 100000) {
      throw new Error("Remove unavailable items or correct quantities before pricing.");
    }
    const quantity = (quantities.get(item.variantId) ?? 0) + item.quantity;
    if (quantity > 100000) throw new Error("Combined quantity exceeds the limit.");
    quantities.set(item.variantId, quantity);
  }
  return { companyId: buyer.companyId, locationId: buyer.locationId,
    lines: [...quantities].map(([variantId, quantity]) => ({ variantId, quantity })) };
}

export async function requestQuote(endpoint, getToken, fetcher, payload) {
  if (!endpoint) throw new Error("Pricing preview is unavailable.");
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      url.pathname !== "/api/buyer/quote") throw new Error("Pricing endpoint unavailable.");
  const token = await getToken();
  if (typeof token !== "string" || !token) throw new Error("Buyer identity unavailable.");
  const response = await fetcher(url.href, {
    method: "POST", redirect: "error", credentials: "omit",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error("Pricing preview unavailable. Check catalog and quantities.");
  const result = await response.json();
  const quote = result?.quote;
  if (!quote || !/^[A-Z]{3}$/.test(quote.currency) || !Array.isArray(quote.lines) ||
      quote.lines.length !== payload.lines.length || typeof quote.checkoutToDraft !== "boolean" ||
      !["subtotal", "tax", "shipping", "total"].every(key => typeof quote[key] === "string" && /^\d+(?:\.\d+)?$/.test(quote[key]))) {
    throw new Error("Invalid pricing response.");
  }
  const seen = new Set();
  for (const line of quote.lines) {
    if (seen.has(line.variantId) || !payload.lines.some(item=>item.variantId===line.variantId && item.quantity===line.quantity) ||
        typeof line.unitPrice !== "string" || !/^\d+(?:\.\d+)?$/.test(line.unitPrice)) throw new Error("Invalid pricing response.");
    seen.add(line.variantId);
  }
  if (quote.paymentTerms !== null && (typeof quote.paymentTerms?.name !== "string" || typeof quote.paymentTerms?.type !== "string")) {
    throw new Error("Invalid pricing response.");
  }
  return quote;
}
