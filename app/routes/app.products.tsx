import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigation, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticateTenant } from "../modules/tenant/auth.server";
import { AdminPage, AdminSection } from "../components/native-admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const repository = await authenticateTenant(request);
  const raw = new URL(request.url).searchParams.get("page") ?? "1";
  if (!/^[1-9]\d{0,3}$/.test(raw)) throw new Response("Invalid page", { status: 400 });
  const page = Number(raw);
  return { page, ...await repository.listProductsPage(page) };
};

export default function Products() {
  const { products, page, hasPreviousPage, hasNextPage, limitReached } = useLoaderData<typeof loader>();
  const [params, setParams] = useSearchParams();
  const navigation = useNavigation();
  function goTo(next: number) {
    const query = new URLSearchParams(params);
    query.set("page", String(next));
    setParams(query);
  }

  return (
    <AdminPage heading="Product catalog">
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
