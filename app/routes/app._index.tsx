import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { authenticateTenant } from "../modules/tenant/auth.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AdminPage, AdminSection, PendingData } from "../components/native-admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticateTenant(request);
  return null;
};

export default function Index() {
  return (
    <AdminPage heading="B2B Reorder & Collections">
      <AdminSection heading="Workspace overview">
        <s-paragraph>Your merchant workspace is connected.</s-paragraph>
      </AdminSection>
      <AdminSection heading="Data synchronization">
        <PendingData>
          Synchronization is not yet configured. Order history and payment schedule data are not available in this workspace yet.
        </PendingData>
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
        <PendingData>
          Reorder opportunities will be available after order history synchronization.
        </PendingData>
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
