# Browser-only B2B development

This branch is stacked on the verified B2B-007 PR #19 head. No production deployment, scheduler, or Shopify configuration change occurs during container creation.

## Create the environment

1. Confirm organization Codespaces access and billing owner/budget. Choose the 2-core machine if available. Stop the codespace when not in use; delete it when test evidence is saved and disposable data is no longer needed.
2. Open the repository branch b2b/B2B-007-codespaces. Code > Codespaces > Create codespace on this branch. Use the browser editor.
3. Inspect the creation log. The devcontainer runs Node 22 and PostgreSQL 16 in separate services on a private Compose network. No database port is published. The checked-in database password is only for this disposable synthetic database. Never attach a production database.
4. Verify in the terminal: node -v; npm -v; shopify version; npm run typecheck; NODE_OPTIONS=--experimental-strip-types npm test; npm run build. Do not print .env or access tokens.
5. If Shopify CLI needs install scripts for its tunnel or platform binaries, review the exact package/script first. The bootstrap intentionally uses --ignore-scripts. Do not globally approve arbitrary scripts.

## Link the existing development app (manual checkpoint)

Run shopify app config link interactively. Choose the existing B2B Reorder & Collections app in the correct organization, not a new app. Confirm the existing app identity in the dashboard before proceeding. Review the generated configuration locally; do not commit secrets, .env files or tunnel-specific settings.

The linked app configuration must be reviewed for dev-only URL updates, six existing read scopes, and the uninstall/scopes webhook subscriptions. Do not run app deploy or release. Ensure the required web process configuration exists before starting dev. Do not change shared app settings until the owner approves the exact configuration.

Use shopify app dev --help to inspect the available flags. After review, select only codeshaper-b2b-dev.myshopify.com for the development preview. In Codespaces CLI 5.2.1 selected the forwarded HTTPS proxy URL automatically. Expose only the active Shopify proxy port (4040 in the observed run) using Ports > Port Visibility > Public. Keep GraphiQL, React Router internal port and PostgreSQL private or unforwarded. Verify the current CLI app_home URL and port rather than assuming the same port every run. Stop if the CLI asks to deploy or modify an unintended app/store. Tunnel URLs are temporary.

Follow docs/b2b-007-dev-store-test.md for authentication, refresh, uninstall/reinstall and replay evidence. Stop the preview and codespace after testing. Do not use production merchant records or credentials.

## Status

Owner-observed development session, 2026-12-04: Node 22.16.0, npm 10.9.2, CLI 5.2.1, private PostgreSQL with all six migrations applied. Initial npm test failed because Node 22.16 requires explicit type stripping; NODE_OPTIONS=--experimental-strip-types npm test passed 7/7; typecheck and build succeeded. Existing app linking and embedded dashboard succeeded. Redacted database evidence: one workspace, one offline session with refresh token, bound Shopify Shop and AppInstallation IDs, zero uninstall events. Actual renewal and uninstall/reinstall remain unverified.

## Restart and cost controls

- Stop the CLI with Ctrl+C, then stop the Codespace from github.com/codespaces when idle. Retain the disposable database until lifecycle evidence is complete.
- On resume, start shopify app dev --store codeshaper-b2b-dev.myshopify.com. Inspect app_home and Ports; public visibility may reset to private. Restore only the app proxy to Public during testing. The observed restart produced a GitHub iframe refusal until port 4040 was made public again; the embedded dashboard then loaded.
- The GraphiQL root at port 3457 returned 404; it is not the app URL. Never share the GraphiQL access key, token, .env or full session records.
- Owner screenshots showed $0 personal and organization budgets with usage blocked for paid Codespaces/Actions; exact remaining free quota was not established. Do not increase budgets or add paid services. Stop if quota is exhausted.
- Access expiry observed 2026-12-04T11:53:38.021Z; refresh expiry 2027-03-04T10:53:38.021Z. Reopening before expiry retained the existing session. After natural expiry, compare redacted expiry metadata and verify the actual renewal mechanism; timestamps alone do not prove refresh-token exchange.
- No real uninstall, reinstall, production release or scheduler activation has been verified.
