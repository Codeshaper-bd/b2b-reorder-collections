# B2B-020 suggested SKU basket

Refs #58. Stacked on the buyer quote candidate #55; B2B-019 cadence is an additional release prerequisite. The quantity estimator applies the same five-distinct-purchase-day evidence threshold to the buyer-visible Shopify history. Unlike the Admin cadence report, this view does not estimate a next purchase date or infer demand from shop-wide stored records.

## Evidence and selection

- Use the signed-in Customer Account buyer and purchasing location. Recheck current membership before and after generating/applying suggestions, and validate purchasing company/location on every order and line query. Only positive-total, paid, uncancelled orders from the last 60 days are included; changed purchase eligibility during line retrieval fails closed.
- Read the complete buyer-visible location order connection within 100 orders, 250 Customer Account requests, 2,500 lines and 100 suggested items. Repeated cursor or incomplete response blocks the result. These limits prevent a partial history from appearing authoritative, and large locations may need a server-side solution.
- Require five distinct UTC purchase days. For each exact historical Shopify variant ID, sum quantities within each purchase day and take the rounded median of the days on which that variant appeared. Include recurring variants purchased on at least two days; do not treat absent days as consumption. Example: quantities 2, 4, 6, 8, 10 yield 6. Quantity and combined same-day limits are 100,000.
- Keep deleted/no-ID or manual historical lines as flagged rows. Never match variants by SKU, title or similar product. Changed historical SKU/title/options require manual selection. Current storefront reads use exact variant IDs and flag missing items, unavailable/out-of-stock indicators (including products allowed for backorder), changed SKU/title, gift cards, required selling plans and bundles. Current exact location stock quantity and location catalog eligibility are unverified.
- Show purchase-day counts and last observed purchase. Explicit application replaces the review basket, preserving the variant IDs and flags. Unavailable rows remain removable and cannot be quoted; quantities of eligible candidates are editable. Recheck current storefront indicators before application. The existing quote service is the later authority for current company catalog rule and price validation.

## Verification and release limits

All automated evidence is synthetic. Live Shopify buyer placement, protected-data/scopes, and exact company catalog stock/checkout validation remain pending. No new scopes, dependencies or production changes. B2B-019 and B2B-018 must be reviewed/verified before enabling the complete flow.

Official references:
- https://shopify.dev/docs/api/customer/latest/objects/Order
- https://shopify.dev/docs/api/storefront/latest/objects/ProductVariant
