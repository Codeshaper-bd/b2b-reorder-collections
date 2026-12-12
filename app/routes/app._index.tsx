import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { authenticateTenant } from "../modules/tenant/auth.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AdminPage, AdminSection, PendingData } from "../components/native-admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const repository = await authenticateTenant(request);
  const [coverage, overview] = await Promise.all([
    repository.orderHistoryCoverage(), repository.workspaceOverview(),
  ]);
  return { coverage, overview };
};

export default function Index() {
  const { coverage, overview } = useLoaderData<typeof loader>();
  return (
    <AdminPage heading="B2B Reorder & Collections">
      <AdminSection heading="Workspace overview">
        <s-paragraph>Stored workspace records. Counts reflect imported data and can change as synchronization progresses.</s-paragraph>
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(140px, 1fr))" gap="base">
          {[
            ["Companies", overview.companies], ["Locations", overview.locations],
            ["Products", overview.products], ["Active variants", overview.variants],
            ["Orders", overview.orders], ["Line items", overview.lineItems],
          ].map(([label, count]) => (
            <s-box key={label} border="base" borderRadius="base" padding="base">
              <s-stack gap="small"><s-text color="subdued">{label}</s-text><s-heading>{count}</s-heading></s-stack>
            </s-box>
          ))}
        </s-grid>
      </AdminSection>
      <AdminSection heading="Data synchronization">
        {coverage?.orderHistoryAccess ? (
          <s-stack gap="base">
            <s-paragraph>Last completed order scan: {new Date(coverage.updatedAt).toISOString().slice(0, 10)} (UTC).</s-paragraph>
            <s-paragraph>{coverage.orderHistoryAccess === "standard"
              ? "Shopify grants access to the most recent 60 days of orders by default."
              : "Extended order history access was verified during this scan."}</s-paragraph>
            <s-paragraph>Imported B2B orders in this scan: {coverage.orderHistoryCount}.</s-paragraph>
            {coverage.orderHistoryOldestAt && coverage.orderHistoryNewestAt &&
              <s-paragraph>Observed order dates: {new Date(coverage.orderHistoryOldestAt).toISOString().slice(0, 10)} to {new Date(coverage.orderHistoryNewestAt).toISOString().slice(0, 10)} (UTC).</s-paragraph>}
            <s-paragraph>Observed dates describe imported records. Older history or orders outside granted access may be unavailable.</s-paragraph>
          </s-stack>
        ) : <PendingData>Order history coverage has not been verified. Shopify limits order access to the most recent 60 days by default.</PendingData>}
        <s-stack direction="inline" gap="base">
          <s-link href="/app/orders">View orders</s-link>
          <s-link href="/app/order-sync">Order sync activity</s-link>
        </s-stack>
      </AdminSection>
      <AdminSection heading="Product catalog">
        <s-paragraph>View products stored in your workspace. Catalog synchronization is not yet active.</s-paragraph>
        <s-link href="/app/products">View products</s-link>
      </AdminSection>
      <AdminSection heading="B2B companies">
        <s-paragraph>View company and location records stored in your workspace.</s-paragraph>
        <s-link href="/app/companies">View companies and locations</s-link>
      </AdminSection>
      <AdminSection heading="Reorder opportunities">
        <s-paragraph>Open a company account and select a location to view its observed purchase cadence and confidence.</s-paragraph>
        <s-link href="/app/companies">View company directory</s-link>
      </AdminSection>
      <AdminSection heading="Outstanding invoices">
        <PendingData>
          Invoice information will be available after payment schedule synchronization. Outstanding balances have not been calculated.
        </PendingData>
      </AdminSection>
    </AdminPage>
  );
}

export const headers: HeadersFunction = (args) => boundary.headers(args);
