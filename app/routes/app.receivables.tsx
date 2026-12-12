import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { AdminPage, AdminSection } from "../components/native-admin";
import { authenticateTenantContext } from "../modules/tenant/auth.server";
import { devScheduleRefreshEnabled, readReceivables, refreshSchedules } from "../modules/receivables/repository.server";

const labels = {
  current:"Current", days1to30:"1 to 30 days",days31to60:"31 to 60 days",
  days61to90:"61 to 90 days",days91plus:"91+ days",unallocated:"Unallocated",
};

export async function loader({request}: LoaderFunctionArgs) {
  const context = await authenticateTenantContext(request);
  const asOf = new Date();
  return {report:await readReceivables(db,{...context.identity,domain:context.domain},asOf),asOf:asOf.toISOString().slice(0,10),
    refreshEnabled:devScheduleRefreshEnabled(process.env,context.domain,context.scope)};
}

export async function action({request}: ActionFunctionArgs) {
  if (request.method!=="POST") throw new Response("Method unavailable",{status:405});
  const context = await authenticateTenantContext(request);
  if (!devScheduleRefreshEnabled(process.env,context.domain,context.scope)) throw new Response("Refresh unavailable",{status:403});
  const form = await request.formData();
  const order = form.get("order");
  if (form.get("intent")!=="refresh-schedules" || typeof order!=="string") throw new Response("Invalid request",{status:400});
  try {
    await refreshSchedules(db,{...context.identity,domain:context.domain},order,(query,options)=>context.admin.graphql(query,options));
    return {ok:true};
  } catch { return {ok:false}; }
}

export default function Receivables() {
  const {report,asOf,refreshEnabled}=useLoaderData<typeof loader>();
  const result=useActionData<typeof action>();
  const navigation=useNavigation();
  return <AdminPage heading="Receivables">
    <AdminSection heading="Outstanding by currency">
      <s-paragraph>As of {asOf} UTC. Aging uses verified schedule balances from the previous 24 hours. Unallocated amounts are included in outstanding totals.</s-paragraph>
      {report.status==="order-limit" ? <s-banner tone="info">More than 500 outstanding orders. Totals are unavailable for this workspace preview.</s-banner> :
        !report.currencies.length ? <s-paragraph>No positive outstanding balances in imported orders.</s-paragraph> :
        report.currencies.map(({currency,total,amounts})=><s-section key={currency} heading={`${currency} ${total} outstanding`}>
          <s-grid gridTemplateColumns="repeat(auto-fit, minmax(130px, 1fr))" gap="base">
            {Object.entries(labels).map(([key,label])=><s-box key={key} border="base" padding="base">
              <s-stack gap="small"><s-text>{label}</s-text><s-heading>{amounts[key]}</s-heading></s-stack>
            </s-box>)}
          </s-grid>
        </s-section>)}
    </AdminSection>
    {report.rows.length>0 && <AdminSection heading="Open orders">
      {result && <s-banner tone={result.ok?"success":"critical"}>{result.ok?"Schedule snapshot refreshed.":"Schedule refresh unavailable. Verify order sync, currency and access scopes."}</s-banner>}
      <s-table><s-table-header-row><s-table-header listSlot="primary">Order</s-table-header><s-table-header>Outstanding</s-table-header><s-table-header>Aging status</s-table-header>{refreshEnabled&&<s-table-header>Dev refresh</s-table-header>}</s-table-header-row>
        <s-table-body>{report.rows.map(row=><s-table-row key={row.id}>
          <s-table-cell><s-link href={`/app/orders?order=${encodeURIComponent(row.id)}`}>{row.name}</s-link></s-table-cell>
          <s-table-cell>{row.currency} {row.outstanding}</s-table-cell><s-table-cell>{row.status}</s-table-cell>
          {refreshEnabled&&<s-table-cell><Form method="post">
            <input type="hidden" name="intent" value="refresh-schedules"/><input type="hidden" name="order" value={row.id}/>
            <s-button type="submit" disabled={navigation.state!=="idle"||undefined}>Refresh schedules</s-button>
          </Form></s-table-cell>}
        </s-table-row>)}</s-table-body>
      </s-table>
    </AdminSection>}
  </AdminPage>;
}
export const headers: HeadersFunction = args=>boundary.headers(args);
