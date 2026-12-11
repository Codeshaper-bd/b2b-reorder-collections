/// <reference types="@shopify/ui-extensions/customer-account.page.render" />
/** @jsxImportSource preact */
import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState, useRef, useCallback } from "preact/hooks";
import { QuickOrder } from "./QuickOrder.jsx";
import { QuotePreview } from "./QuotePreview.jsx";
import { SuggestedBasket } from "./SuggestedBasket.jsx";
import { buyerContext, getOrderPage, getOrderLines, checkAvailability, isValidQuantity, setQuantity } from "./buyer-reorder.mjs";

const api = /** @type {import("@shopify/ui-extensions/customer-account.page.render").Api} */ (/** @type {unknown} */ (shopify));

export default function extension() {
  render(<BuyerReorder />, document.body);
}

const account = api.authenticatedAccount;
const read = () => buyerContext(account.customer.value, account.purchasingCompany.value);

function useBuyer() {
  const [buyer, setBuyer] = useState(read);
  useEffect(() => {
    const update = () => {
      const current = read();
      setBuyer(previous => JSON.stringify(previous) === JSON.stringify(current) ? previous : current);
    };
    const unsubCustomer = account.customer.subscribe(update);
    const unsubCompany = account.purchasingCompany.subscribe(update);
    update();
    return () => { unsubCustomer(); unsubCompany(); };
  }, []);
  return buyer;
}

function BuyerReorder() {
  const buyer = useBuyer();
  if (!buyer) return <s-page heading="Buy again">
    <s-banner tone="info">Sign in and select a company location to see order history.</s-banner>
  </s-page>;
  return <LocationReorder key={JSON.stringify(buyer)} buyer={buyer} />;
}

/** @param {{buyer: {customerId: string, companyId: string, locationId: string}}} props */
// eslint-disable-next-line react/prop-types -- Shopify extension props are checked with JSDoc and TypeScript.
function LocationReorder({ buyer }) {
  const [history, setHistory] = useState(null);
  const [basket, setBasket] = useState([]);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [quickBusy, setQuickBusy] = useState(false);
  const [suggestionBusy, setSuggestionBusy] = useState(false);
  const blocked = busy || quickBusy || suggestionBusy;
  const [error, setError] = useState("");
  const requestRef = useRef(0);
  const cursorHistory = useRef(new Set());

  const loadOrders = useCallback(async (previousHistory = null) => {
    const token = ++requestRef.current;
    setBusy(true);
    setError("");
    if (!previousHistory) {
      setBasket([]);
      setSelected(null);
      setHistory(null);
      cursorHistory.current.clear();
    }
    try {
      const page = await getOrderPage(fetch, buyer, previousHistory?.nextCursor ?? null);
      if (token !== requestRef.current || JSON.stringify(read()) !== JSON.stringify(buyer)) return;
      const previous = previousHistory?.orders ?? [];
      if (page.nextCursor && cursorHistory.current.has(page.nextCursor)) throw new Error("Repeated cursor");
      if (page.orders.some(order => previous.some(item => item.id === order.id))) throw new Error("Repeated order");
      if (page.nextCursor) cursorHistory.current.add(page.nextCursor);
      setHistory({ ...page, orders: [...previous, ...page.orders] });
    } catch {
      if (token !== requestRef.current || JSON.stringify(read()) !== JSON.stringify(buyer)) return;
      setHistory(null);
      setBasket([]);
      setSelected(null);
      setError("Order history is unavailable. Check your company location and try again.");
    } finally {
      if (token === requestRef.current) setBusy(false);
    }
  }, [buyer]);

  const invalidatePending = useCallback(() => { requestRef.current++; }, []);
  useEffect(() => {
    void loadOrders();
    return invalidatePending;
  }, [loadOrders, invalidatePending]);

  async function selectOrder(order) {
    const token = ++requestRef.current;
    setBusy(true);
    setSelected(null);
    setBasket([]);
    setError("");
    try {
      const lines = await getOrderLines(fetch, buyer, order.id);
      const checked = await checkAvailability((query, options) => api.query(query, options), lines);
      if (token !== requestRef.current || JSON.stringify(read()) !== JSON.stringify(buyer)) return;
      setBasket(checked);
      setSelected(order);
    } catch {
      if (token !== requestRef.current || JSON.stringify(read()) !== JSON.stringify(buyer)) return;
      setHistory(null);
      setError("This order is unavailable. Refresh order history to continue.");
    } finally {
      if (token === requestRef.current) setBusy(false);
    }
  }

  function changeQuantity(id, value) {
    const maximum = basket.find(line => line.id === id)?.maxQuantity ?? 2147483647;
    if (!isValidQuantity(value, maximum)) {
      setError("Enter a valid whole quantity.");
      return;
    }
    setBasket(items => setQuantity(items, id, value));
    setError("");
  }

  return <s-page heading="Buy again">
    {error && <s-banner tone="critical">{error}</s-banner>}
    <s-section heading="Order history">
      {history && <s-paragraph>{history.locationName}</s-paragraph>}
      <s-button disabled={blocked} onClick={() => loadOrders()}>Refresh history</s-button>
      {busy && <s-spinner accessibilityLabel="Loading order information" />}
      {history?.orders.length === 0 && <s-paragraph>No orders available for this location.</s-paragraph>}
      <s-stack gap="base">
        {history?.orders.map(order => <s-box key={order.id} border="base" padding="base">
          <s-stack gap="small">
            <s-text>{order.name}</s-text>
            <s-text>{order.processedAt.slice(0, 10)}</s-text>
            <s-button disabled={blocked} onClick={() => selectOrder(order)}>Buy again</s-button>
          </s-stack>
        </s-box>)}
      </s-stack>
      {history?.nextCursor && <s-button disabled={blocked} onClick={() => loadOrders(history)}>Load more orders</s-button>}
    </s-section>
    <QuickOrder buyer={buyer} readBuyer={read} query={(document, options) => api.query(document, options)}
      disabled={busy || suggestionBusy} onBusyChange={setQuickBusy} onAuthorizationLost={() => {
        setHistory(null);
        setBasket([]);
        setSelected(null);
      }} onApply={items => {
        setBasket(items);
        setSelected({ name: "Quick order" });
      }} />
    <SuggestedBasket buyer={buyer} readBuyer={read} query={(document, options) => api.query(document, options)}
      disabled={busy || quickBusy} onBusyChange={setSuggestionBusy} onAuthorizationLost={() => {
        setHistory(null);
        setBasket([]);
        setSelected(null);
      }} onApply={items => {
        setBasket(items);
        setSelected({ name: "Suggested reorder" });
      }} />
    {selected && <s-section heading={`Basket from ${selected.name}`}>
      <s-banner tone="info">Review your quantities. Current company catalog availability, pricing and checkout totals will need confirmation before ordering.</s-banner>
      {basket.length === 0 && <s-paragraph>No items selected.</s-paragraph>}
      <s-stack gap="base">
        {basket.map(line => <s-box key={line.id} padding="base" border="base">
          <s-stack gap="small">
            <s-text>{line.title}</s-text>
            {line.variantTitle && <s-text>{line.variantTitle}</s-text>}
            {line.sku && <s-text>SKU: {line.sku}</s-text>}
            <s-badge tone={line.status === "unavailable" ? "critical" : "neutral"}>{line.reason}</s-badge>
            <s-number-field label="Quantity" min={1} max={line.maxQuantity ?? 2147483647} step={1}
              value={String(line.quantity)} disabled={line.status === "unavailable" || blocked}
              onChange={event => {
                const raw = /** @type {HTMLElementTagNameMap["s-number-field"]} */ (event.currentTarget).value;
                changeQuantity(line.id, raw && Number(raw) > 0 ? Number(raw) : NaN);
              }} />
            <s-button disabled={blocked} onClick={() => changeQuantity(line.id, 0)}>Remove</s-button>
          </s-stack>
        </s-box>)}
      </s-stack>
      <QuotePreview key={JSON.stringify(basket.map(line => [line.id, line.variantId, line.quantity, line.status]))}
        buyer={buyer} basket={basket} readBuyer={read} getToken={() => api.sessionToken.get()} disabled={blocked} />
    </s-section>}
  </s-page>;
}
