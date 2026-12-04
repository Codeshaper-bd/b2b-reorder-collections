# B2B-005 scaffold execution contract

Blocked on B2B-001 and B2B-002. Preparation only; do not enable DevOS, deploy, release or install a new app.

1. Use official Shopify React Router TypeScript template through Shopify CLI. Generate in a separate temporary directory, record upstream revision and dependency versions, then integrate into repository root without replacing AGENTS.md, CLAUDE.md, devos or workflows. Do not create duplicate dashboard app.
2. Link existing B2B Reorder & Collections app using shopify app config link or supported app init existing-app option; owner authenticates locally. Keep secrets in local ignored environment or secret manager. Never provide Shopify secrets to Claude or untrusted CI.
3. Configure embedded managed installation, API 2026-10 where supported by pinned library, six verified read scopes: read_companies,read_customers,read_orders,read_products,read_draft_orders,read_payment_terms. No extra scope or writes.
4. Retain official session/auth implementation, ensure expiring offline token support; no custom token bypass. PostgreSQL/Prisma conversion and tenant data model follow B2B-006/007. No production SQLite.
5. Replace demo mutation UI with read-only placeholder dashboard. No sample product creation or real email.
6. Include lockfile, env example with placeholder values, secret ignores, documented local run, lint/typecheck/test/build scripts, synthetic tests. Run npm ci --ignore-scripts and required checks in secret-free CI. Verify no credentials tracked and no workflow weakening.
7. Owner runs shopify app dev against existing development store only, validates embedded login and read-only page; no app deploy or release.
8. Draft PR; independent collaborator reviews exact SHA and CI before owner manual merge.

References: https://shopify.dev/docs/apps/build/scaffold-app ; https://shopify.dev/docs/api/shopify-cli/app/app-init ; https://shopify.dev/docs/apps/build/cli-for-apps/manage-app-config-files ; https://shopify.dev/docs/apps/build/authentication-authorization/cli-app-authentication
