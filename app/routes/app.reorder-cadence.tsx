import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { isRouteErrorResponse, useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticateTenantContext } from "../modules/tenant/auth.server";
import { AdminPage, AdminSection } from "../components/native-admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const context = await authenticateTenantContext(request);
  const locationId = new URL(request.url).searchParams.get("location") ?? "";
  const report = await context.repository.locationCadence(locationId, context.scope, new Date());
  if (!report) throw new Response("Location not found", { status: 404 });
  return { report };
};

const unavailable: Record<string, string> = {
  "coverage-unverified": "A verified completed order scan and current order access are required. An incomplete scan or pending installation reconciliation can also block this report.",
  "coverage-stale": "The most recent completed scan is older than seven days. Refresh order history.",
  "coverage-mismatch": "Stored order counts no longer match the completed scan. Refresh order history.",
  "no-history": "No observed orders are available in the verified history window.",
  "history-limit": "This location exceeds the 1,000-order analysis limit. No partial-history estimate is shown.",
};
const statuses: Record<string, string> = {
  "insufficient-history": "At least five distinct purchase days are required to estimate a next reorder day.",
  "irregular-history": "Purchase intervals or historical prediction errors are too variable to estimate a next day.",
  "cadence-stale": "The last observed purchase is more than three median intervals ago. A new estimate would be unreliable.",
  "overdue": "The estimated reorder day has passed. Check whether the buyer needs to reorder.",
  "due": "The estimated reorder day is today.",
  "upcoming": "The estimated reorder day is upcoming.",
};

const day = (value: string) => value.slice(0, 10);

export default function ReorderCadence() {
  const { report } = useLoaderData<typeof loader>();
  const { location, coverage, cadence } = report;
  return <AdminPage heading="Reorder cadence">
    <AdminSection heading={location.name}>
      <s-paragraph>{location.company.name}</s-paragraph>
      {!coverage || !cadence ? <s-banner tone="info">{unavailable[report.status] ?? "Cadence is currently unavailable."}</s-banner> :
        <s-stack gap="base">
          <s-paragraph>Observed history: {day(coverage.start)} to {day(coverage.end)} (UTC). Last completed scan: {day(coverage.scannedAt)}.</s-paragraph>
          <s-paragraph>{coverage.access === "standard" ? "Standard order access limits analysis to the last 60 days." : "Extended order access was verified."}</s-paragraph>
          <s-grid gridTemplateColumns="repeat(auto-fit, minmax(140px, 1fr))" gap="base">
            {[
              ["Paid purchase days", cadence.purchaseDays],
              ["Positive paid orders", cadence.paidOrderCount],
              ["Median interval (days)", cadence.medianIntervalDays ?? "Unavailable"],
              ["Confidence", cadence.confidence],
            ].map(([label, value]) => <s-box key={label} border="base" borderRadius="base" padding="base">
              <s-stack gap="small"><s-text color="subdued">{label}</s-text><s-heading>{value}</s-heading></s-stack>
            </s-box>)}
          </s-grid>
          <s-paragraph>{statuses[cadence.status]}</s-paragraph>
          {cadence.estimatedNextDay && <s-box border="base" borderRadius="base" padding="base">
            <s-stack gap="small">
              <s-text color="subdued">Estimated next reorder day (UTC)</s-text>
              <s-heading>{cadence.estimatedNextDay}</s-heading>
              <s-paragraph>{cadence.daysUntilEstimate === 0 ? "Today" : cadence.daysUntilEstimate < 0 ?
                `${Math.abs(cadence.daysUntilEstimate)} days past estimate` : `${cadence.daysUntilEstimate} days until estimate`}</s-paragraph>
            </s-stack>
          </s-box>}
          <s-paragraph>Last observed purchase day: {cadence.lastPurchaseDay ?? "Unavailable"}.</s-paragraph>
        </s-stack>}
    </AdminSection>
    {cadence && <AdminSection heading="Historical backtest">
      <s-paragraph>Each historical estimate uses only the preceding observed purchase days.</s-paragraph>
      <s-paragraph>Backtest samples: {cadence.backtest.samples}.</s-paragraph>
      <s-paragraph>Median absolute error: {cadence.backtest.medianAbsoluteErrorDays ?? "Unavailable"} {cadence.backtest.medianAbsoluteErrorDays !== null && "days"}.</s-paragraph>
      <s-paragraph>Maximum absolute error: {cadence.backtest.maxAbsoluteErrorDays ?? "Unavailable"} {cadence.backtest.maxAbsoluteErrorDays !== null && "days"}.</s-paragraph>
      <s-paragraph>Median interval deviation: {cadence.medianAbsoluteDeviationDays ?? "Unavailable"} {cadence.medianAbsoluteDeviationDays !== null && "days"}.</s-paragraph>
    </AdminSection>}
    <AdminSection heading="How to interpret the estimate">
      <s-paragraph>Positive paid B2B orders on the same UTC day count as one purchase day. Confidence is a heuristic based on observed history length, interval variation and walk-forward errors. Estimates are descriptive planning signals.</s-paragraph>
      <s-paragraph>Order snapshots lack cancellation and fulfillment details. The report uses observed paid-order history and does not establish actual delivery or replenishment demand.</s-paragraph>
      <s-link href={`/app/accounts?company=${encodeURIComponent(location.company.id)}`}>Back to company account</s-link>
    </AdminSection>
  </AdminPage>;
}

export function ErrorBoundary() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && [400, 404].includes(error.status)) {
    return <AdminPage heading="Reorder cadence unavailable">
      <AdminSection heading="Location unavailable"><s-paragraph>Choose a location from the company directory.</s-paragraph>
        <s-link href="/app/companies">Back to company directory</s-link>
      </AdminSection>
    </AdminPage>;
  }
  return boundary.error(error);
}

export const headers: HeadersFunction = args => boundary.headers(args);
