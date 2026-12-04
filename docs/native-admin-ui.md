# Native Shopify Admin UI contract

Owner requirement: the embedded app should feel like a native Shopify Admin feature, including typography. Issue #22. Preparation only, stacked on Codespaces PR #20; no dependency bypass.

## Audit

The current authenticated dashboard uses s-page, s-section and s-paragraph with no custom dashboard CSS. AppProvider and the Shopify route boundary are already present. Root loads Shopify-hosted Inter v4 stylesheet, not Google Fonts. Preserve official typography behavior rather than forcing a font family. Public landing route still contains scaffold placeholders and custom CSS; address separately when public entry scope is approved. Do not replace auth or route boundaries.

## Implementation standard

Use Polaris App Home iframe web components for content, App Bridge for admin chrome and appropriate navigation, title bar, modal and toast APIs. Prefer Shopify homepage, resource index/detail and settings patterns. Do not mix legacy Polaris React or extension-specific APIs with iframe components.

Typography: use page/section headings, s-heading, s-paragraph and s-text as supported by the installed version. Default sizes, weight, line height and font stack. No Google Fonts, custom typography scale or global root font size changes.

Tokens: use component defaults and documented semantic properties, not hard-coded brand hex values. Use supported spacing keywords (small, base, large and documented variants); use semantic tones only when state warrants it. Do not imitate Shopify's private CSS variables or style component internals. Use default border, radius and elevation. Respect native focus and contrast.

Components: native page and sections, stack/grid for layout, table for resource lists, native filters/forms/buttons, badges for genuine status, banners for consequential notices. Empty data must say synchronization is pending rather than display invented zero metrics. Accessible labels, keyboard focus, clear headings, responsive overflow and loading/error states. No decorative gradients or unrelated icons.

Polaris 2 is documented as stable in current App Home reference, but installed @shopify/polaris-types 1.0.1 and actual CDN runtime are not yet verified against it. No major version change in this preparation. Revisit supported version after checking AppProvider script loading and actual store appearance.

## Foundation

app/components/native-admin.tsx provides minimal presentation-only page/section/pending text wrappers around already used elements. Existing dashboard can consume these after approval. No state, request, navigation or mutation hidden inside the wrappers. Avoid wrapping every Polaris primitive when direct usage is simpler.

## Review checklist

Compare actual embedded page beside native Products/Orders pages in the development store, including narrow viewport and keyboard navigation. Inspect computed font/weight/line height without overriding defaults; check headings, spacing, contrast, zoom, focus, empty/error/loading states. Verify no duplicate title bar, no fake data, no additional network credentials. Run lint/typecheck/tests/build on candidate head; visual QA and acceptance are not yet performed. B2B-007 lifecycle and independent review remain pending; B2B-008 still blocked. No merge/deploy/paid services.

## Official sources

- https://shopify.dev/docs/apps/design
- https://shopify.dev/docs/apps/design/visual-design
- https://shopify.dev/docs/apps/build/app-home
- https://shopify.dev/docs/api/app-home/latest
- https://shopify.dev/docs/api/polaris/using-polaris-web-components
- https://shopify.dev/docs/apps/build/app-home/polaris2
