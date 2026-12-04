# Browser-only B2B development

This branch is stacked on the verified B2B-007 PR #19 head. No production deployment, scheduler, or Shopify configuration change occurs during container creation.

## Create the environment

1. Confirm organization Codespaces access and billing owner/budget. Choose the 2-core machine if available. Stop the codespace when not in use; delete it when test evidence is saved and disposable data is no longer needed.
2. Open the repository branch b2b/B2B-007-codespaces. Code > Codespaces > Create codespace on this branch. Use the browser editor.
3. Inspect the creation log. The devcontainer runs Node 22 and PostgreSQL 16 in separate services on a private Compose network. No database port is published. The checked-in database password is only for this disposable synthetic database. Never attach a production database.
4. Verify in the terminal: node -v; npm -v; shopify version; npm run typecheck; npm test; npm run build. Do not print .env or access tokens.
5. If Shopify CLI needs install scripts for its tunnel or platform binaries, review the exact package/script first. The bootstrap intentionally uses --ignore-scripts. Do not globally approve arbitrary scripts.

## Link the existing development app (manual checkpoint)

Run shopify app config link interactively. Choose the existing B2B Reorder & Collections app in the correct organization, not a new app. Confirm the existing app identity in the dashboard before proceeding. Review the generated configuration locally; do not commit secrets, .env files or tunnel-specific settings.

The linked app configuration must be reviewed for dev-only URL updates, six existing read scopes, and the uninstall/scopes webhook subscriptions. Do not run app deploy or release. Ensure the required web process configuration exists before starting dev. Do not change shared app settings until the owner approves the exact configuration.

Use shopify app dev --help to inspect the available flags. After review, select only codeshaper-b2b-dev.myshopify.com for the development preview. Use the Shopify CLI HTTPS tunnel rather than exposing the database or GraphiQL port. Stop if the CLI asks to deploy or modify an unintended app/store. Tunnel URLs are temporary.

Follow docs/b2b-007-dev-store-test.md for authentication, refresh, uninstall/reinstall and replay evidence. Stop the preview and codespace after testing. Do not use production merchant records or credentials.

## Status

The configuration is prepared for review, not yet boot-tested in an actual Codespace. Organization eligibility, billing and Shopify browser login require account-owner action. A successful bootstrap does not prove real Shopify authentication.
