/** @jsxImportSource preact */
import { useEffect, useRef, useState, useCallback } from "preact/hooks";
import { verifyLocation } from "./buyer-reorder.mjs";
import { MAX_ROWS, MAX_QUANTITY, parseCsv, readCsvFile, reviewQuickOrder } from "./quick-order.mjs";

const initialRow = { row: 1, sku: "", quantity: "1" };

/**
 * @param {{buyer: {customerId: string, companyId: string, locationId: string},
 * readBuyer: () => object|null, query: (document: string, options: object) => Promise<any>,
 * onApply: (basket: any[]) => void, onBusyChange: (busy: boolean) => void, onAuthorizationLost: () => void, disabled: boolean}} props
 */
// eslint-disable-next-line react/prop-types -- Extension props are checked with JSDoc/TypeScript.
export function QuickOrder({ buyer, readBuyer, query, onApply, onBusyChange, onAuthorizationLost, disabled }) {
  const [manual, setManual] = useState([initialRow]);
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const tokenRef = useRef(0);
  const invalidate = useCallback(() => { tokenRef.current++; }, []);
  useEffect(() => invalidate, [invalidate]);
  const locked = disabled || busy;

  function resetReview() {
    invalidate();
    setResult(null);
    setError("");
  }

  function changeRow(rowIndex, key, value) {
    if (locked) return;
    resetReview();
    setManual(rows => rows.map((row, index) => index === rowIndex ? { ...row, [key]: value } : row));
  }

  function isCurrent(token) {
    return token === tokenRef.current && JSON.stringify(readBuyer()) === JSON.stringify(buyer);
  }

  async function perform(action) {
    const token = ++tokenRef.current;
    setBusy(true);
    onBusyChange(true);
    setError("");
    let authorizationFailed = false;
    const authorize = async () => {
      try { await verifyLocation(fetch, buyer); }
      catch {
        authorizationFailed = true;
        throw new Error("Company location authorization unavailable.");
      }
    };
    try {
      await authorize();
      if (!isCurrent(token)) return;
      const value = await action();
      await authorize();
      if (!isCurrent(token)) return;
      return value;
    } catch (failure) {
      if (isCurrent(token)) {
        if (authorizationFailed) onAuthorizationLost();
        setResult(null);
        setError(failure instanceof Error ? failure.message : "Quick order unavailable.");
      }
    } finally {
      if (token === tokenRef.current) {
        setBusy(false);
        onBusyChange(false);
      }
    }
  }

  async function review(source) {
    if (locked) return;
    resetReview();
    const value = await perform(async () => reviewQuickOrder(query, await source()));
    if (value && JSON.stringify(readBuyer()) === JSON.stringify(buyer)) setResult(value);
  }

  async function apply() {
    if (locked || !result?.basket.length) return;
    const reviewed = result;
    const value = await perform(async () => reviewed.basket);
    if (!value || JSON.stringify(readBuyer()) !== JSON.stringify(buyer)) return;
    onApply(value);
    setResult(null);
  }

  return <s-section heading="Quick order">
    <s-stack gap="base">
      {error && <s-banner tone="critical">{error}</s-banner>}
      <s-paragraph>Enter SKUs and quantities or import a CSV with columns sku and quantity.</s-paragraph>
      {manual.map((row, index) => <s-box key={row.row} border="base" padding="base">
        <s-stack gap="small">
          <s-text-field label={`SKU, row ${index + 1}`} value={row.sku} disabled={locked}
            onInput={event => changeRow(index, "sku", /** @type {HTMLElementTagNameMap["s-text-field"]} */ (event.currentTarget).value)} />
          <s-number-field label={`Quantity, row ${index + 1}`} min={1} max={MAX_QUANTITY} step={1}
            value={row.quantity} disabled={locked}
            onInput={event => changeRow(index, "quantity", /** @type {HTMLElementTagNameMap["s-number-field"]} */ (event.currentTarget).value)} />
          {manual.length > 1 && <s-button disabled={locked} onClick={() => {
            resetReview();
            setManual(rows => rows.filter((_, i) => i !== index).map((item, i) => ({ ...item, row: i + 1 })));
          }}>Remove row</s-button>}
        </s-stack>
      </s-box>)}
      <s-stack direction="inline" gap="base">
        <s-button disabled={locked || manual.length >= MAX_ROWS} onClick={() => {
          resetReview();
          setManual(rows => [...rows, { ...initialRow, row: rows.length + 1 }]);
        }}>Add row</s-button>
        <s-button disabled={locked} onClick={() => review(() => manual)}>Review SKUs</s-button>
      </s-stack>
      <s-divider />
      <s-text>CSV import (64 KB, 100 data rows maximum)</s-text>
      <s-drop-zone label="Choose CSV file" accept=".csv,text/csv" disabled={locked}
        onDropRejected={() => { if (!locked) { resetReview(); setError("Select one CSV file up to 64 KB."); } }}
        onChange={event => {
          const target = /** @type {HTMLElement & {files?: FileList}} */ (event.currentTarget);
          const files = target.files ? Array.from(target.files) : null;
          void review(() => readCsvFile(files));
        }} />
      <s-text-area label="Or paste CSV contents" value={csv} disabled={locked}
        onInput={event => {
          if (locked) return;
          resetReview();
          setCsv(/** @type {HTMLElementTagNameMap["s-text-area"]} */ (event.currentTarget).value);
        }} />
      <s-button disabled={locked || !csv.trim()} onClick={() => review(() => parseCsv(csv))}>Review pasted CSV</s-button>
      {busy && <s-spinner accessibilityLabel="Validating quick order" />}
      {result && <s-stack gap="base">
        <s-heading>Review rows</s-heading>
        {result.rows.map(row => <s-box key={row.row} padding="base" border="base">
          <s-stack gap="small">
            <s-text>Row {row.row}{!row.error && `: ${row.sku} × ${row.quantity}`}</s-text>
            <s-badge tone={row.error ? "critical" : "neutral"}>{row.error || row.note}</s-badge>
          </s-stack>
        </s-box>)}
        <s-paragraph>{result.basket.length} unique SKU(s) ready for the review basket. Company catalog availability and prices need confirmation.</s-paragraph>
        <s-button disabled={locked || result.basket.length === 0} onClick={apply}>Replace basket with valid rows</s-button>
      </s-stack>}
    </s-stack>
  </s-section>;
}
