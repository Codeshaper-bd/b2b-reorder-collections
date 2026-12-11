/** @jsxImportSource preact */
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { verifyLocation } from "./buyer-reorder.mjs";
import { generateSuggestedBasket, verifySuggestedVariants } from "./suggested-basket.mjs";

/** @param {{buyer: {customerId:string, companyId:string, locationId:string}, readBuyer:()=>object|null,
 * query:(document:string,options:object)=>Promise<any>, onApply:(items:any[])=>void,
 * onBusyChange:(busy:boolean)=>void, onAuthorizationLost:()=>void, disabled:boolean}} props */
// eslint-disable-next-line react/prop-types -- Extension props are checked with JSDoc/TypeScript.
export function SuggestedBasket({buyer,readBuyer,query,onApply,onBusyChange,onAuthorizationLost,disabled}) {
  const [result,setResult]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const tokenRef=useRef(0);
  const invalidate=useCallback(()=>{tokenRef.current++;},[]);
  useEffect(()=>invalidate,[invalidate]);

  async function perform(action) {
    if(disabled||busy)return;
    const token=++tokenRef.current;
    const current=()=>token===tokenRef.current&&JSON.stringify(readBuyer())===JSON.stringify(buyer);
    setBusy(true);
    onBusyChange(true);
    setError("");
    try {
      await verifyLocation(fetch,buyer);
      if(!current())return;
      const value=await action();
      await verifyLocation(fetch,buyer);
      if(current())return value;
    }catch {
      if(current()){
        setResult(null);
        setError("Suggestions unavailable. Check company location and order history.");
        try { await verifyLocation(fetch,buyer); }
        catch { if(current())onAuthorizationLost(); }
      }
    }finally{
      if(token===tokenRef.current){setBusy(false);onBusyChange(false);}
    }
  }
  async function generate(){
    setResult(null);
    const value=await perform(()=>generateSuggestedBasket(fetch,query,buyer));
    if(value)setResult(value);
  }
  async function apply(){
    if(!result?.items.length)return;
    const value=await perform(()=>verifySuggestedVariants(query,result.items));
    if(!value)return;
    if(JSON.stringify(value)!==JSON.stringify(result.items)){
      setResult({...result,items:value});
      setError("Product availability changed. Review the updated suggestions before applying.");
      return;
    }
    onApply(value);
    setResult(null);
  }
  return <s-section heading="Suggested reorder basket">
    <s-stack gap="base">
      <s-paragraph>Review recurring products and typical quantities from paid purchase days in the last 60 days. Exact stock quantities, prices and company catalog eligibility need confirmation.</s-paragraph>
      <s-button disabled={disabled||busy} onClick={generate}>Generate suggestions</s-button>
      {busy&&<s-spinner accessibilityLabel="Analyzing purchase history"/>}
      {error&&<s-banner tone="critical">{error}</s-banner>}
      {result&&<s-stack gap="base">
        <s-paragraph>Observed purchase days: {result.purchaseDays}.</s-paragraph>
        {result.status==="insufficient-history"&&<s-banner tone="info">At least five distinct paid purchase days are required.</s-banner>}
        {result.status==="no-recurring-items"&&<s-paragraph>No recurring products found in this history.</s-paragraph>}
        {result.status==="history-limit"&&<s-banner tone="info">History exceeds the supported analysis limit. No partial suggestions are shown.</s-banner>}
        {result.items.map(item=><s-box key={item.id} border="base" padding="base">
          <s-stack gap="small">
            <s-text>{item.title}{item.variantTitle&&` · ${item.variantTitle}`}</s-text>
            {item.sku&&<s-text>Historical SKU: {item.sku}</s-text>}
            <s-text>Suggested quantity: {item.quantity} · Purchased on {item.purchaseDays} day(s)</s-text>
            <s-text>Last observed purchase: {item.lastPurchaseDay}</s-text>
            <s-badge tone={item.status==="unavailable"?"critical":"neutral"}>{item.reason}</s-badge>
          </s-stack>
        </s-box>)}
        {result.items.length>0&&<s-button disabled={disabled||busy} onClick={apply}>Replace basket with suggestions</s-button>}
      </s-stack>}
    </s-stack>
  </s-section>;
}
