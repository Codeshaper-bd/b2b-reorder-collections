import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticateTenantContext } from "../modules/tenant/auth.server";
import { devImportStatus, runDevOrderImport } from "../modules/sync/dev-product-import.server";
import { AdminPage, AdminSection } from "../components/native-admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const context = await authenticateTenantContext(request);
  const scopes = context.scope.split(",").map(scope => scope.trim());
  return { devImport: await devImportStatus(context, "orders"), activity: await context.repository.syncActivity(),
    hasOrderScope: scopes.includes("read_orders"), hasExtendedScope: scopes.includes("read_all_orders") };
};

export const action = ({ request }: ActionFunctionArgs) => runDevOrderImport(request);

export default function OrderSync() {
  const { devImport, activity, hasOrderScope, hasExtendedScope } = useLoaderData<typeof loader>();
  const importer = useFetcher<typeof action>();
  const busy = importer.state !== "idle";
  const finished = devImport && ["completed", "blocked", "exhausted", "cancelled"].includes(devImport.status);
  return (
    <AdminPage heading="Order sync activity">
      <AdminSection heading="Order access">
        <s-paragraph>Order scope: {hasOrderScope ? "Granted" : "Unavailable"}.</s-paragraph>
        <s-paragraph>Extended history scope: {hasExtendedScope ? "Granted" : "Unavailable"}.</s-paragraph>
        <s-link href="/app/orders">View stored orders</s-link>
      </AdminSection>
      <AdminSection heading="Recent synchronization runs">
        {activity.length ? <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Resource</s-table-header><s-table-header>Status</s-table-header>
            <s-table-header>Pages</s-table-header><s-table-header>Attempts</s-table-header>
            <s-table-header>Last updated (UTC)</s-table-header><s-table-header>Result</s-table-header>
          </s-table-header-row>
          <s-table-body>{activity.map(run => <s-table-row key={run.id}>
            <s-table-cell>{run.resource}</s-table-cell><s-table-cell>{run.status}</s-table-cell>
            <s-table-cell>{run.pageCount}</s-table-cell><s-table-cell>{run.attempts}</s-table-cell>
            <s-table-cell>{new Date(run.updatedAt).toISOString()}</s-table-cell>
            <s-table-cell>{run.safeErrorCode ?? (run.checkpoint?.completed ? "Completed" : "Partial or pending")}</s-table-cell>
          </s-table-row>)}</s-table-body>
        </s-table> : <s-paragraph>No synchronization runs for this installation.</s-paragraph>}
      </AdminSection>
      <AdminSection heading="Development order import">
        {devImport ? (
          <s-stack gap="base">
            <s-paragraph>Status: {devImport.status}. Pages committed: {devImport.pageCount}.</s-paragraph>
            <s-button variant="primary" loading={busy || undefined} disabled={busy || !!finished || undefined}
              onClick={() => importer.submit({ intent: "import-order-page" }, { method: "post" })}>
              {devImport.status === "not-started" ? "Import orders" : finished ? "Import finished" : devImport.status === "retry_wait" ? "Retry when eligible" : "Import next page"}
            </s-button>
            {importer.data && <s-paragraph>Last request: {importer.data.outcome}.</s-paragraph>}
            <s-paragraph>Each request processes one order or line-item page. Completed order snapshots become available after their final line page.</s-paragraph>
          </s-stack>
        ) : <s-paragraph>Manual order import is unavailable in this environment.</s-paragraph>}
      </AdminSection>
      <AdminSection heading="Workspace"><s-link href="/app">Back to overview</s-link></AdminSection>
    </AdminPage>
  );
}

export const headers: HeadersFunction = (args) => boundary.headers(args);
