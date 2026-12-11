import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { isRouteErrorResponse, useLoaderData, useNavigation, useRouteError, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticateTenant } from "../modules/tenant/auth.server";
import { AdminPage, AdminSection } from "../components/native-admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const repo = await authenticateTenant(request);
  const query = new URL(request.url).searchParams;
  const raw = query.get("page") ?? "1";
  if (!/^[1-9]\d{0,3}$/.test(raw)) throw new Response("Invalid page", { status: 400 });
  const page = Number(raw);
  const account = await repo.companyAccount(query.get("company") ?? "", page);
  if (!account) throw new Response("Company not found", { status: 404 });
  return { account, page };
};

export default function Account() {
  const { account, page } = useLoaderData<typeof loader>();
  const [params, setParams] = useSearchParams();
  const navigation = useNavigation();
  function goTo(next: number) {
    const query = new URLSearchParams(params);
    query.set("page", String(next));
    setParams(query);
  }
  return (
    <AdminPage heading={account.company.name}>
      <AdminSection heading="Locations">
        {account.locations.length ? (
          <s-table>
            <s-table-header-row><s-table-header listSlot="primary">Location</s-table-header><s-table-header>Shopify ID</s-table-header><s-table-header>Reorder cadence</s-table-header></s-table-header-row>
            <s-table-body>{account.locations.map(location => <s-table-row key={location.id}>
              <s-table-cell>{location.name}</s-table-cell><s-table-cell>{location.id}</s-table-cell>
              <s-table-cell><s-link href={`/app/reorder-cadence?location=${encodeURIComponent(location.id)}`}>View cadence</s-link></s-table-cell>
            </s-table-row>)}</s-table-body>
          </s-table>
        ) : <s-paragraph>No locations on this page.</s-paragraph>}
      </AdminSection>
      <AdminSection heading="Orders">
        {account.orders.length ? (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Order</s-table-header><s-table-header>Date (UTC)</s-table-header>
              <s-table-header>Location</s-table-header><s-table-header>Status</s-table-header>
              <s-table-header>Total</s-table-header><s-table-header>Outstanding</s-table-header>
            </s-table-header-row>
            <s-table-body>{account.orders.map(order => <s-table-row key={order.id}>
              <s-table-cell><s-link href={`/app/orders?order=${encodeURIComponent(order.id)}`}>{order.name}</s-link></s-table-cell><s-table-cell>{new Date(order.orderedAt).toISOString().slice(0, 10)}</s-table-cell>
              <s-table-cell>{order.location.name}</s-table-cell><s-table-cell>{order.financialStatus}</s-table-cell>
              <s-table-cell>{order.currency} {order.total}</s-table-cell><s-table-cell>{order.currency} {order.outstanding}</s-table-cell>
            </s-table-row>)}</s-table-body>
          </s-table>
        ) : <s-paragraph>No stored orders on this page.</s-paragraph>}
        <s-stack direction="inline" gap="base">
          <s-button disabled={!account.hasPreviousPage || navigation.state !== "idle" || undefined} onClick={() => goTo(page - 1)}>Previous page</s-button>
          <s-button disabled={!account.hasNextPage || navigation.state !== "idle" || undefined} onClick={() => goTo(page + 1)}>Next page</s-button>
        </s-stack>
        {account.limitReached && <s-paragraph>Preview limit reached.</s-paragraph>}
      </AdminSection>
      <AdminSection heading="Contact information"><s-paragraph>Contact records are unavailable in this workspace.</s-paragraph></AdminSection>
      <AdminSection heading="Workspace"><s-link href="/app/companies">Back to company directory</s-link></AdminSection>
    </AdminPage>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && [400, 404].includes(error.status)) {
    return <AdminPage heading="Company account unavailable">
      <AdminSection heading={error.status === 404 ? "Record not found" : "Invalid request"}>
        <s-paragraph>Check the selected record or page and try again.</s-paragraph>
        <s-link href="/app/companies">Back to company directory</s-link>
      </AdminSection>
    </AdminPage>;
  }
  return boundary.error(error);
}

export const headers: HeadersFunction = (args) => boundary.headers(args);
