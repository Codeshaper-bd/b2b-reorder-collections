import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticateTenantContext } from "../modules/tenant/auth.server";
import { devImportStatus, runDevOrderImport } from "../modules/sync/dev-product-import.server";
import { AdminPage, AdminSection } from "../components/native-admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const context = await authenticateTenantContext(request);
  return { devImport: await devImportStatus(context, "orders") };
};

export const action = ({ request }: ActionFunctionArgs) => runDevOrderImport(request);

export default function OrderSync() {
  const { devImport } = useLoaderData<typeof loader>();
  const importer = useFetcher<typeof action>();
  const busy = importer.state !== "idle";
  const finished = devImport && ["completed", "blocked", "exhausted", "cancelled"].includes(devImport.status);
  return (
    <AdminPage heading="Order sync activity">
      <AdminSection heading="Development order import">
        {devImport ? (
          <s-stack gap="base">
            <s-paragraph>Status: {devImport.status}. Pages committed: {devImport.pageCount}.</s-paragraph>
            <s-button variant="primary" loading={busy || undefined} disabled={busy || !!finished || undefined}
              onClick={() => importer.submit({ intent: "import-order-page" }, { method: "post" })}>
              {devImport.status === "not-started" ? "Import orders" : finished ? "Import finished" : "Import next page"}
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
