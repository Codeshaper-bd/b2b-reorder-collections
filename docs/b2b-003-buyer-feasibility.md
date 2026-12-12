# B2B-003 buyer account and pricing feasibility

Issue #48. Candidate spike only. The buyer feature requires B2B-015 and B2B-003 before B2B-016 is released.

## API design verified against Shopify documentation

- Pin Customer Account API and the extension to 2026-10. The full page target is `customer-account.page.render`; the merchant adds it through the checkout and accounts editor.
- Use the extension's automatically authenticated Customer Account API fetch for buyer identity and history. Retrieve the signed-in customer's company contacts and their currently authorized locations before querying location orders. A personal order or mismatched company/location never qualifies.
- Shopify's November 17, 2026 security update limits company location membership to the buyer's current roles. Continue filtering by the exact authorized location and respect the API's order-level permissions. A former employee must not see a previous company's history.
- For server-side pricing later, authenticate the extension session token with Shopify's SDK, verify buyer identity, shop and current location membership independently of submitted IDs. Use Admin contextual pricing with the verified location and variant. Treat its response as a price preview, not proof of availability, quantity rules or checkout totals.
- `draftOrderCalculate` requires `write_draft_orders`; the currently verified app scopes are read-only. Draft calculation tests require an approved scope change. Never override catalog prices with historical line values or create draft orders during this spike.

## Executable spike

`scripts/buyer-account-probe.mjs` provides a bounded synthetic-fixture buyer history probe and a read-only contextual price comparator. It rejects missing identity, unauthorized locations, partial or truncated responses, duplicate orders, cross-location records and price/currency mismatches. The probes output counts or match flags only. They are deliberately not production routes or extension entry points.

Run `node --test tests/buyer-account-probe.test.mjs` to verify the synthetic responses. The 50-row probe limit is intentionally fail-closed; the production extension needs cursor pagination and navigation states.

## Observed dev-store catalog fixture (2026-12-10)

Shopify Admin displayed an active Demo Wholesale Catalog assigned to one synthetic company location, USD currency and a 20% decrease. The Minimal Snowboard base price was USD 885.95 and the catalog displayed USD 708.76, which equals the 20% adjustment. This provides an independent expected price for the contextual API test. The Codespace was still starting, so the API response and buyer session are unverified.

## Dev-store acceptance still required

1. Install and place a preview-only full-page customer account extension after human review of protected data and required scopes.
2. Sign in as two synthetic buyers assigned to different locations. Run the buyer probe within the extension runtime. Compare authorized order counts with known fixture orders. Test an unauthorized and removed location, an empty location and a signed-out account.
3. Configure a known variant with different catalog prices in two synthetic locations. Run the read-only price comparator using the official authenticated Admin GraphQL adapter, comparing amounts and currencies with the configured catalog prices. Confirm unavailable variants and quantity rules separately.
4. With separately approved draft-order scope, compare a calculation-only result with the catalog and payment/tax context. Do not create, send or complete orders.
5. Record only counts, match flags, errors by category and review evidence. No customer IDs, contact fields or tokens in logs.

Blockers: no customer-account extension placement or buyer session has yet been verified; the Admin catalog fixture is verified but no live contextual API price comparison or draft calculation has been performed. Existing dev-store Admin read evidence does not prove buyer permissions. No new scopes, protected-data approval or app deployment is part of this PR.

## Shopify references

- https://shopify.dev/docs/api/customer-account-ui-extensions/latest/targets/full-page
- https://shopify.dev/docs/api/customer-account-ui-extensions/latest
- https://shopify.dev/changelog/posts/updated-b2b-location-access-in-the-customer-account-api
- https://shopify.dev/docs/api/customer/latest/objects/companycontact
- https://shopify.dev/docs/api/customer/latest/objects/companylocation
- https://shopify.dev/docs/api/customer/latest/objects/purchasingcompany
- https://shopify.dev/docs/api/admin-graphql/latest/input-objects/contextualpricingcontext
- https://shopify.dev/docs/api/admin-graphql/latest/mutations/draftordercalculate
