# Shopify public app release gates (2026-12-04)

Development evidence: run 47295564086 passed GraphQL 2026-10, six read scopes, company/location, products, six B2B orders, payment schedules and draft order read. This proves same-organization dev-store feasibility, not public distribution approval.

## Before production
- Choose public distribution and complete App Store review; do not choose custom distribution as a shortcut.
- Use GraphQL Admin API and official embedded token exchange; expiring offline tokens for background jobs, secure rotation and tenant-scoped session storage. The client-secret credentials grant is for the same-organization test only.
- Request protected customer data before submission, justify each required field, minimize retention, implement access/deletion and mandatory customers/data_request, customers/redact, shop/redact webhooks with HMAC verification. Never claim controls before implementation.
- Request read_all_orders only if older history is required and approval granted. Write scopes, buyer extension capability and hold/checkout rules require separate feasibility checks.
- Implement production HTTPS, iframe protections, secure sessions, tenant isolation, uninstall lifecycle, applicable security checks and privacy policy.
- Use Shopify-approved billing, accurate listing, functioning embedded UI, clear onboarding, test credentials/instructions, support contact. No production deployment or submission before owner acceptance.
- Check latest network access declaration and security requirements before release.
- Confirm supported merchant plans and public B2B eligibility with Shopify; no assumption that dev access guarantees review.

## Official references
- https://shopify.dev/docs/apps/launch/distribution
- https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements
- https://shopify.dev/docs/apps/launch/protected-customer-data
- https://shopify.dev/docs/apps/launch/app-store-review/submit-app-for-review
- https://shopify.dev/docs/apps/build/security/app-store-requirements
- https://shopify.dev/docs/apps/build/authentication-authorization/cli-app-authentication
- https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens
