import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigation, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticateTenantContext } from "../modules/tenant/auth.server";
import { devImportStatus, runDevProductImport } from "../modules/sync/dev-product-import.server";
import { AdminPage, AdminSection } from "../components/native-admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const context = await authenticateTenantContext(request);
  const raw = new URL(request.url).searchParams.get("page") ?? "1";
  if (!/^[1-9]\d{0,3}$/.test(raw)) throw new Response("Invalid page", { status: 400 });
  const page = Number(raw);
  return { page, ...await context.repository.listProductsPage(page), devImport:await devImportStatus(context) };
};

export const action = ({request}: ActionFunctionArgs) => runDevProductImport(request);

export default function Products() {
  const { products, page, hasPreviousPage, hasNextPage, limitReached, devImport } = useLoaderData<typeof loader>();
  const [params, setParams] = useSearchParams();
  const navigation = useNavigation();
  const importer = useFetcher<typeof action>();
  const importPending = importer.state !== "idle";
  const importFinished = devImport != null &&
    ["completed", "blocked", "exhausted", "cancelled"].includes(devImport.status);
  function goTo(next: number) {
    const query = new URLSearchParams(params);
    query.set("page", String(next));
    setParams(query);
  }

  return (
    <AdminPage heading="Product catalog">
      {devImport && <AdminSection heading="Development product import">
        <s-paragraph>Manual development-store import. Only product IDs and titles are written to the workspace. No Shopify changes.</s-paragraph>
        <s-paragraph>Status: {devImport.status}. Pages committed: {devImport.pageCount}.</s-paragraph>
        {/* React 18 emits false custom-element props as attributes. Omit them when idle. */}
        <s-button variant="primary" loading={importPending || undefined}
          disabled={importPending || importFinished || undefined}
          onClick={() => importer.submit({intent:"import-product-page"},{method:"post"})}>
          {devImport.status === "not-started" ? "Import products" : "Import next page"}
        </s-button>
        {importer.data && <s-paragraph>Last request: {importer.data.outcome}.</s-paragraph>}
        <s-paragraph>One page per click. A retry may require waiting for the API throttle. This first import cannot be restarted after completion.</s-paragraph>
      </AdminSection>}
      <AdminSection heading="Catalog snapshot">
        <s-paragraph>Products stored in this workspace. This is not a live Shopify catalog. SKU and inventory synchronization are not yet available.</s-paragraph>
        {products.length > 0 ? (
          <s-table paginate hasPreviousPage={hasPreviousPage} hasNextPage={hasNextPage}
            loading={navigation.state !== "idle"}
            onPreviousPage={() => { if (hasPreviousPage) goTo(page - 1); }}
            onNextPage={() => { if (hasNextPage) goTo(page + 1); }}>
            <s-table-header-row>
              <s-table-header listSlot="primary">Product</s-table-header>
              <s-table-header>Shopify product ID</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {products.map(product => (
                <s-table-row key={product.id}>
                  <s-table-cell>{product.title}</s-table-cell>
                  <s-table-cell>{product.id}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <s-stack gap="base">
            <s-heading>{page === 1 ? "No products stored yet" : "No products on this page"}</s-heading>
            <s-paragraph>{page === 1 ? "Products will appear here after catalog synchronization is available and completed." : "Return to an earlier page to view available products."}</s-paragraph>
            {hasPreviousPage && <s-button onClick={() => goTo(page - 1)}>Previous page</s-button>}
          </s-stack>
        )}
        {limitReached && <s-paragraph>Preview limit reached. Full catalog browsing requires a later iteration.</s-paragraph>}
      </AdminSection>
      <AdminSection heading="Workspace">
        <s-stack gap="base">
          <s-link href="/app/variants">View stored variants and SKUs</s-link>
          <s-link href="/app">Back to overview</s-link>
        </s-stack>
      </AdminSection>
    </AdminPage>
  );
}

export const headers: HeadersFunction = (args) => boundary.headers(args);
