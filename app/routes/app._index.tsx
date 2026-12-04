import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { authenticateTenant } from "../modules/tenant/auth.server";
import { boundary } from "@shopify/shopify-app-react-router/server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticateTenant(request);
  return null;
};

export default function Index() {
  return (
    <s-page heading="B2B Reorder & Collections">
      <s-section heading="Workspace overview">
        <s-paragraph>Connected merchant workspace. Data synchronization is not yet configured.</s-paragraph>
      </s-section>
      <s-section heading="Reorder opportunities">
        <s-paragraph>Available after order history synchronization.</s-paragraph>
      </s-section>
      <s-section heading="Outstanding invoices">
        <s-paragraph>Available after payment schedule synchronization.</s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (args) => boundary.headers(args);
