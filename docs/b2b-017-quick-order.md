# B2B-017 quick order and CSV candidate

Refs #52. Stacked on B2B-016 / PR #51. Adds manual SKU/quantity rows, CSV selection and pasted CSV contents, row validation results, and explicit replacement of the existing editable review basket with valid resolved candidates. Reuses current buyer membership verification before and after lookup and before basket application. Account/location changes drop the quick-order state. No upload to a third party, persistent file storage, pricing or order submission.

## Validation

- CSV input is limited to 64 KiB of UTF-8 and 100 data records. Requires the header `sku,quantity`; handles BOM, CRLF, quoted fields and escaped quotes. Malformed quoting blocks the entire import, while invalid column counts and invalid cell values are reported by physical row number.
- SKU matches are exact and case-sensitive after surrounding spaces are removed. Maximum 128 characters. Formula prefixes, control characters and invisible directional formatting are rejected. Quantity is a whole decimal integer between 1 and 100,000, including the combined quantity of repeated SKUs and later basket edits.
- Repeated valid input SKU rows combine only after exact unique variant resolution. Multiple variants with the same SKU are ambiguous even if one is unavailable. Missing, blocked, and ambiguous variants do not enter the basket.
- Storefront API does not document a SKU filter on products. The candidate performs a bounded, complete visible-catalog scan with nested variant pagination. Maximum 100 requests, 500 products, 10,000 variants. Partial responses, repeated cursors, duplicate identifiers or exceeded limits produce lookup errors without partial matches. These bounds deliberately limit large-catalog use until the authorized location-specific backend is available.
- Public storefront visibility/availability cannot establish B2B company catalog eligibility, pricing or quantity rules. Resolved variants stay marked unverified. Gift cards, component bundles and required selling-plan items are blocked.

## Release verification

The Shopify 2026-10 drop zone type documents selection events but does not expose a typed file-list property. The candidate reads standard File objects only if provided by the runtime; otherwise it offers the CSV paste path. Confirm actual file-byte access in the Shopify buyer extension preview. File-byte handling is tested with synthetic File objects and no network upload.

Live buyer location authorization, large-catalog lookup and exact company catalog eligibility remain open. B2B-003, B2B-015, B2B-016 and their human reviews precede activation. No new scopes, dependencies or app configuration changes.

Official references:
- https://shopify.dev/docs/api/storefront/latest/queries/products
- https://shopify.dev/docs/api/storefront/latest/objects/ProductVariant
- https://shopify.dev/docs/api/customer-account-ui-extensions/latest/web-components/forms/drop-zone
