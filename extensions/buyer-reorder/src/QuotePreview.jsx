/** @jsxImportSource preact */
import { useEffect, useState, useRef, useCallback } from "preact/hooks";
import { quotePayload, requestQuote, REVIEWED_QUOTE_ENDPOINT } from "./quote-client.mjs";
import { verifyLocation } from "./buyer-reorder.mjs";

/** @param {{buyer: object, basket: any[], readBuyer: () => object|null, getToken: () => Promise<string>, disabled: boolean}} props */
/* eslint-disable react/prop-types -- Extension props are checked with JSDoc/TypeScript. */
export function QuotePreview({ buyer, basket, readBuyer, getToken, disabled }) {
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState(null);
  const [error, setError] = useState("");
  const tokenRef = useRef(0);
  const invalidate = useCallback(() => { tokenRef.current++; }, []);
  useEffect(() => invalidate, [invalidate]);

  async function preview() {
    if (!REVIEWED_QUOTE_ENDPOINT || busy || disabled) return;
    const token = ++tokenRef.current;
    setBusy(true);
    setError("");
    setQuote(null);
    const current = () => token === tokenRef.current && JSON.stringify(readBuyer()) === JSON.stringify(buyer);
    try {
      const payload = quotePayload(buyer, basket);
      await verifyLocation(fetch, buyer);
      if (!current()) return;
      const result = await requestQuote(REVIEWED_QUOTE_ENDPOINT, getToken, fetch, payload);
      if (current()) setQuote(result);
    } catch {
      if (current()) setError("Pricing preview unavailable. Check location and quantities.");
    } finally {
      if (current()) setBusy(false);
    }
  }

  return <s-section heading="Current pricing preview">
    <s-stack gap="base">
      <s-paragraph>Shopify calculates the current company catalog prices and taxes. Shipping and final payment terms are confirmed at checkout.</s-paragraph>
      {!REVIEWED_QUOTE_ENDPOINT && <s-banner tone="info">Pricing preview is awaiting development-store configuration and verification.</s-banner>}
      {error && <s-banner tone="critical">{error}</s-banner>}
      <s-button disabled={disabled || busy || !REVIEWED_QUOTE_ENDPOINT || basket.length === 0}
        onClick={preview}>Preview current prices</s-button>
      {busy && <s-spinner accessibilityLabel="Calculating prices" />}
      {quote && <s-stack gap="small">
        {quote.lines.map(line => <s-text key={line.variantId}>{basket.find(item=>item.variantId===line.variantId)?.title}: {line.quantity} × {quote.currency} {line.unitPrice}</s-text>)}
        <s-text>Subtotal: {quote.currency} {quote.subtotal}</s-text>
        <s-text>Tax: {quote.currency} {quote.tax}</s-text>
        <s-text>Shipping estimate: {quote.currency} {quote.shipping}</s-text>
        <s-heading>Estimated total: {quote.currency} {quote.total}</s-heading>
        <s-text>Configured payment terms: {quote.paymentTerms?.name ?? "No template configured"}</s-text>
        <s-text>{quote.checkoutToDraft ? "Merchant review configured" : "Checkout configured"}</s-text>
      </s-stack>}
    </s-stack>
  </s-section>;
}
