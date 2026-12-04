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
  return { page, ...await repository.listVariantsPage(page) };
};

export default function Variants() {
  const { variants, page, hasPreviousPage, hasNextPage, limitReached } = useLoaderData<typeof loader>();
  const [params, setParams] = useSearchParams();
  const navigation = useNavigation();
  function goTo(next: number) {
    const query = new URLSearchParams(params);
    query.set("page", String(next));
    setParams(query);
  }

  return (
    <AdminPage heading="Product variants">
      <AdminSection heading="Variant snapshot">
        <s-paragraph>Stored variant and SKU snapshots. This is not a live Shopify catalog or a statement of inventory availability.</s-paragraph>
        {variants.length > 0 ? (
          <s-table paginate hasPreviousPage={hasPreviousPage} hasNextPage={hasNextPage}
            loading={navigation.state !== "idle"}
            onPreviousPage={() => { if (hasPreviousPage) goTo(page - 1); }}
            onNextPage={() => { if (hasNextPage) goTo(page + 1); }}>
            <s-table-header-row>
              <s-table-header listSlot="primary">Product</s-table-header>
              <s-table-header>SKU</s-table-header>
              <s-table-header>Shopify variant ID</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {variants.map(variant => (
                <s-table-row key={variant.id}>
                  <s-table-cell>{variant.product.title}</s-table-cell>
                  <s-table-cell>{variant.sku === null || variant.sku === "" ? "Not assigned" : variant.sku}</s-table-cell>
                  <s-table-cell>{variant.id}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <s-stack gap="base">
            <s-heading>{page === 1 ? "No variants stored yet" : "No variants on this page"}</s-heading>
            <s-paragraph>{page === 1 ? "Variants will appear here after variant synchronization is available and completed." : "Return to an earlier page to view stored variants."}</s-paragraph>
            {hasPreviousPage && <s-button onClick={() => goTo(page - 1)}>Previous page</s-button>}
          </s-stack>
        )}
        {limitReached && <s-paragraph>Preview limit reached. Full catalog browsing requires a later iteration.</s-paragraph>}
      </AdminSection>
      <AdminSection heading="Workspace">
        <s-link href="/app/products">Back to product catalog</s-link>
      </AdminSection>
    </AdminPage>
  );
}

export const headers: HeadersFunction = (args) => boundary.headers(args);
