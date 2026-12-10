import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { isRouteErrorResponse, useLoaderData, useNavigation, useRouteError, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticateTenantContext } from "../modules/tenant/auth.server";
import { AdminPage, AdminSection } from "../components/native-admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const context = await authenticateTenantContext(request);
  if (!context.scope.split(",").map(scope => scope.trim()).includes("read_orders"))
    throw new Response("Order access unavailable", { status: 403 });
  const query = new URL(request.url).searchParams;
  const raw = query.get("page") ?? "1";
  if (!/^[1-9]\d{0,3}$/.test(raw)) throw new Response("Invalid page", { status: 400 });
  const page = Number(raw);
  const orderId = query.get("order");
  if (orderId !== null) {
    const detail = await context.repository.orderLinesPage(orderId, page);
    if (!detail) throw new Response("Order not found", { status: 404 });
    return { page, detail, listing: null };
  }
  return { page, detail: null, listing: await context.repository.listOrdersPage(page) };
};

export default function Orders() {
  const { page, detail, listing } = useLoaderData<typeof loader>();
  const [params, setParams] = useSearchParams();
  const busy = useNavigation().state !== "idle";
  const pagination = detail ?? listing!;
  function goTo(next: number) {
    const query = new URLSearchParams(params);
    query.set("page", String(next));
    setParams(query);
  }
  return (
    <AdminPage heading={detail ? detail.order.name : "B2B orders"}>
      <AdminSection heading={detail ? "Historical line items" : "Stored order snapshots"}>
        {detail ? <>
          <s-paragraph>Total: {detail.order.currency} {detail.order.total}. Outstanding: {detail.order.currency} {detail.order.outstanding}.</s-paragraph>
          {detail.rows.length ? <s-table>
            <s-table-header-row><s-table-header listSlot="primary">SKU</s-table-header><s-table-header>Quantity</s-table-header>
              <s-table-header>Unit price</s-table-header><s-table-header>Discounted total</s-table-header></s-table-header-row>
            <s-table-body>{detail.rows.map(line => <s-table-row key={line.id}>
              <s-table-cell>{line.sku ?? "Unavailable"}</s-table-cell><s-table-cell>{line.quantity}</s-table-cell>
              <s-table-cell>{line.originalUnitPrice === null || !line.currency ? "Unavailable" : line.currency + " " + line.originalUnitPrice}</s-table-cell>
              <s-table-cell>{line.discountedTotal === null || !line.currency ? "Unavailable" : line.currency + " " + line.discountedTotal}</s-table-cell>
            </s-table-row>)}</s-table-body>
          </s-table> : <s-paragraph>No line items on this page.</s-paragraph>}
        </> : listing?.rows.length ? <s-table>
          <s-table-header-row><s-table-header listSlot="primary">Order</s-table-header><s-table-header>Date (UTC)</s-table-header>
            <s-table-header>Company</s-table-header><s-table-header>Location</s-table-header><s-table-header>Status</s-table-header>
            <s-table-header>Total</s-table-header><s-table-header>Outstanding</s-table-header></s-table-header-row>
          <s-table-body>{listing.rows.map(order => <s-table-row key={order.id}>
            <s-table-cell><s-link href={`/app/orders?order=${encodeURIComponent(order.id)}`}>{order.name}</s-link></s-table-cell>
            <s-table-cell>{new Date(order.orderedAt).toISOString().slice(0, 10)}</s-table-cell>
            <s-table-cell>{order.location.company.name}</s-table-cell><s-table-cell>{order.location.name}</s-table-cell>
            <s-table-cell>{order.financialStatus}</s-table-cell><s-table-cell>{order.currency} {order.total}</s-table-cell>
            <s-table-cell>{order.currency} {order.outstanding}</s-table-cell>
          </s-table-row>)}</s-table-body>
        </s-table> : <s-paragraph>No stored orders on this page. Import activity may still be pending.</s-paragraph>}
        <s-stack direction="inline" gap="base">
          <s-button disabled={!pagination.hasPreviousPage || busy || undefined} onClick={() => goTo(page - 1)}>Previous page</s-button>
          <s-button disabled={!pagination.hasNextPage || busy || undefined} onClick={() => goTo(page + 1)}>Next page</s-button>
        </s-stack>
        {pagination.limitReached && <s-paragraph>Preview limit reached.</s-paragraph>}
      </AdminSection>
      <AdminSection heading="Workspace">
        <s-stack direction="inline" gap="base">
          {detail && <s-link href="/app/orders">All orders</s-link>}
          <s-link href="/app/order-sync">Sync activity</s-link>
        </s-stack>
      </AdminSection>
    </AdminPage>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && [400, 404].includes(error.status)) {
    return <AdminPage heading="Order unavailable">
      <AdminSection heading={error.status === 404 ? "Record not found" : "Invalid request"}>
        <s-paragraph>Check the selected record or page and try again.</s-paragraph>
        <s-link href="/app/orders">Back to orders</s-link>
      </AdminSection>
    </AdminPage>;
  }
  return boundary.error(error);
}

export const headers: HeadersFunction = (args) => boundary.headers(args);
