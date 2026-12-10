import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigation, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticateTenantContext } from "../modules/tenant/auth.server";
import { devImportStatus, runDevDirectoryImport } from "../modules/sync/dev-product-import.server";
import { AdminPage, AdminSection } from "../components/native-admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const context = await authenticateTenantContext(request);
  const query = new URL(request.url).searchParams;
  const raw = query.get("page") ?? "1";
  const view = query.get("view") ?? "companies";
  if (!/^[1-9]\d{0,3}$/.test(raw) || (view !== "companies" && view !== "locations"))
    throw new Response("Invalid directory query", { status: 400 });
  const page = Number(raw);
  return { page, view, ...await context.repository.listCompanyDirectory(page, view), devImport: await devImportStatus(context, view) };
};

export const action = ({ request }: ActionFunctionArgs) => {
  const view = new URL(request.url).searchParams.get("view");
  if (view !== "companies" && view !== "locations") throw new Response("Invalid directory view", { status: 400 });
  return runDevDirectoryImport(request, view);
};

function DirectoryImport({
  view, status, pageCount,
}: { view: "companies" | "locations"; status: string; pageCount: number }) {
  const importer = useFetcher<typeof action>();
  const pending = importer.state !== "idle";
  const finished = ["completed", "blocked", "exhausted", "cancelled"].includes(status);

  return (
    <AdminSection heading={view === "locations" ? "Development location import" : "Development company import"}>
      <s-paragraph>Status: {status}. Pages committed: {pageCount}.</s-paragraph>
      <s-button variant="primary" loading={pending || undefined} disabled={pending || finished || undefined}
        onClick={() => importer.submit({ intent: "import-directory-page" }, {
          action: `/app/companies?view=${view}`, method: "post",
        })}>
        {status === "not-started" ? `Import ${view}` : status === "completed" ? "Import complete" : "Import next page"}
      </s-button>
      {importer.data && <s-paragraph>Last request: {importer.data.outcome}.</s-paragraph>}
      <s-paragraph>One page per click. Imports store company and location IDs and names.</s-paragraph>
    </AdminSection>
  );
}

export default function Companies() {
  const { rows, page, view, hasPreviousPage, hasNextPage, limitReached, devImport } = useLoaderData<typeof loader>();
  const [params, setParams] = useSearchParams();
  const navigation = useNavigation();
  const locations = view === "locations";
  function goTo(next: number, nextView = view) {
    const query = new URLSearchParams(params);
    query.set("page", String(next));
    query.set("view", nextView);
    setParams(query);
  }
  return (
    <AdminPage heading="B2B companies">
      <AdminSection heading="Company directory">
        <s-paragraph>Stored company and location snapshots.</s-paragraph>
        <s-stack direction="inline" gap="base">
          <s-button variant={!locations ? "primary" : "secondary"} onClick={() => goTo(1, "companies")}>Companies</s-button>
          <s-button variant={locations ? "primary" : "secondary"} onClick={() => goTo(1, "locations")}>Locations</s-button>
        </s-stack>
        {rows.length > 0 ? (
          <s-table paginate hasPreviousPage={hasPreviousPage} hasNextPage={hasNextPage}
            loading={navigation.state !== "idle" || undefined}
            onPreviousPage={() => { if (hasPreviousPage) goTo(page - 1); }}
            onNextPage={() => { if (hasNextPage) goTo(page + 1); }}>
            <s-table-header-row>
              <s-table-header listSlot="primary">{locations ? "Location" : "Company"}</s-table-header>
              {locations && <s-table-header>Parent company</s-table-header>}
              <s-table-header>Shopify ID</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {rows.map(row => (
                <s-table-row key={row.id}>
                  <s-table-cell>{locations ? row.name : <s-link href={`/app/accounts?company=${encodeURIComponent(row.id)}`}>{row.name}</s-link>}</s-table-cell>
                  {locations && <s-table-cell>{row.companyName}</s-table-cell>}
                  <s-table-cell>{row.id}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <s-stack gap="base">
            <s-heading>{page === 1 ? (locations ? "No locations stored yet" : "No companies stored yet") : "No records on this page"}</s-heading>
            <s-paragraph>{page === 1 ? "Records will appear after synchronization is available and completed." : "Return to an earlier page."}</s-paragraph>
            {hasPreviousPage && <s-button onClick={() => goTo(page - 1)}>Previous page</s-button>}
          </s-stack>
        )}
        {limitReached && <s-paragraph>Preview limit reached.</s-paragraph>}
      </AdminSection>
      {devImport && <DirectoryImport key={view} view={locations ? "locations" : "companies"} {...devImport} />}
      <AdminSection heading="Workspace"><s-link href="/app">Back to overview</s-link></AdminSection>
    </AdminPage>
  );
}

export const headers: HeadersFunction = (args) => boundary.headers(args);
