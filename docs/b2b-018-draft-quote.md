# B2B-018 development draft calculation

Refs #54. Stacked on #53. The buyer basket now includes a pricing preview candidate backed by a dedicated Shopify-calculation endpoint. This is a calculation-only development candidate. The endpoint cannot create a draft, order, invoice, payment or checkout; the only Admin mutation in the service is `draftOrderCalculate`.

## Authorization and validation

- `POST /api/buyer/quote` authenticates with the official Customer Account SDK. The SDK verifies signature and expiry; the route also verifies the exact app audience (the SDK's public extension implementation disables that check), canonical Shopify destination, and signed customer GID. It never uses a caller-supplied customer ID or shop.
- Only the dedicated Codespaces development store and Compose DB qualify, and only with explicit `B2B_DEV_DRAFT_QUOTE=1`. The offline session and live installation must match the existing tenant and current granted scopes. Pending uninstall reconciliation blocks the request. Installation and membership are rechecked before the response.
- The bounded JSON request accepts only company ID, location ID, and variant/quantity pairs. Duplicate variants aggregate, and each combined quantity is capped at 100,000. Client-supplied prices, discounts, customer IDs and shipping/payment overrides are rejected.
- Resolve the signed customer's current contact and current location assignment from Shopify. Require one active company location catalog with an explicit publication. Verify variant publication, active product, saleability, quantity rules and contextual price. Gift cards, bundles, required selling plans, volume pricing, ambiguous catalogs and deposits require additional validation and are blocked in this candidate.
- Calculate using Shopify's purchasing company/contact/location and variant quantities. The resulting purchasing entity, currency, line identities/quantities and original presentment prices must match current contextual pricing. Errors, warnings, partial responses, changed membership and changed terms fail closed.
- Preview shows Shopify money as decimal strings, plus configured checkout-to-draft and payment terms. Those are location configuration, not proof of actual checkout or persisted draft payment terms. The estimate is invalidated on basket change. No historical prices are copied.

## Live activation and verification

The trusted endpoint URL in the extension is intentionally unset; no network capability or scope has been requested or activated. After human review, configure the specific approved HTTPS development backend URL in source and approve extension network access. Do not use merchant-editable endpoint settings. Verify the protected data request and actual granted `read_companies`, `read_customers`, `read_products`, `read_payment_terms`, and `write_draft_orders` scopes. Additional publication access may be needed if Shopify rejects the catalog query.

Use only synthetic buyers and the existing dev store catalog. Verify company membership and publication, the known contextual catalog price (e.g. USD 708.76 for the observed wholesale fixture), quantity increments, configured terms, and rejection of a foreign/revoked location. Compare calculated shipping/tax against the Shopify checkout preview. Volume price breaks, multi-catalog/market precedence, deposit rules and final checkout/draft creation remain unverified. A live synthetic draft/order test requires explicit human review of the ordering flow and the owner's authorization; never perform an actual purchase or send an invoice as part of this candidate.

B2B-003, B2B-015, B2B-016 and B2B-017 remain prerequisite review/verification gates. No scope changes, production configuration, migration, or deployment.

## Official API references

- https://shopify.dev/docs/api/shopify-app-react-router/v0/authenticate/public/customer-account
- https://shopify.dev/docs/api/customer-account-ui-extensions/latest/target-apis/platform-apis/session-token-api
- https://shopify.dev/docs/api/admin-graphql/latest/mutations/draftordercalculate
- https://shopify.dev/docs/api/admin-graphql/latest/objects/CompanyLocationCatalog
- https://shopify.dev/docs/api/admin-graphql/latest/objects/ProductVariantContextualPricing
- https://shopify.dev/docs/api/admin-graphql/latest/objects/BuyerExperienceConfiguration
