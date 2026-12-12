# B2B-016 buyer reorder candidate

Refs #50. Full-page Customer Account UI extension pinned to API version 2026-10. It uses Shopify's authenticated account customer and active purchasing company/location signals, then independently verifies that identity and the selected location membership using the automatically authenticated Customer Account API. It respects Shopify's order authorization, rejects personal and foreign company/location records, and rechecks membership on each request. A buyer/location change resets history and the basket.

The page displays paginated orders in the active company location. Buy again retrieves all line pages for the selected order, with repeated cursor and duplicate identity protection. The editable in-memory basket supports whole-number quantity changes and removal. Missing variant, gift card, grouped/customized item, zero quantity and publicly unavailable variants are clearly flagged; their quantities cannot be edited, but buyers can remove them. Other variants remain unverified for the company catalog; public Storefront API availability is advisory. No historical price is shown as a current price and the extension contains no checkout mutation, stored draft or submission action.

## Verification

- `npm ci --ignore-scripts`
- `npm test`
- `npm run typecheck`
- `npm run lint`
- `npm run build`
- `npm run typecheck --workspace buyer-reorder` (also included in the root typecheck)
- Use the installed esbuild binary with JSX automatic runtime and JSX import source preact to bundle the candidate module for a local syntax/import smoke test.

## Release gates

B2B-003 and B2B-015 remain pending. Human review is required for protected customer data, dependencies and authorization. Customer Account scopes `customer_read_customers` or `customer_read_companies` (company data) and `customer_read_orders` (order lines), as required by the actual store/API, must be verified. The extension declares Storefront `api_access`, with no external network capability. No app configuration or scope change has been applied to a linked store.

After review, generate the extension UID with the official Shopify CLI in the development environment, verify extension placement in the checkout and accounts editor, and sign in as synthetic buyers. Check authorized/foreign/revoked locations, active company changes, pagination, removed variants, storefront visibility, and quantity edits. Confirm location-specific catalog availability and draft pricing before enabling order submission in a later task. The generated UID and preview must be reviewed before release.

Official references:
- https://shopify.dev/docs/apps/build/customer-accounts/full-page-extensions
- https://shopify.dev/docs/api/customer-account-ui-extensions/latest/target-apis/account-apis/authenticated-account-api
- https://shopify.dev/docs/api/customer-account-ui-extensions/latest
- https://shopify.dev/changelog/posts/updated-b2b-location-access-in-the-customer-account-api
