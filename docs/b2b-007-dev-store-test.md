# Development-store lifecycle verification

Use only the dedicated synthetic development store. Do not deploy or run a live worker. Link the local Shopify CLI to the existing development app, configure a disposable PostgreSQL database, migrate and start the local dev tunnel. Verify the shop and app identity before installing. Never print access or refresh tokens.

1. Open embedded app and verify workspace identity, offline session and tenant-scoped reads.
2. Exercise the official expiring offline token renewal with an expired access token and still-valid refresh token; verify replacement without exposing secrets.
3. Uninstall the dev app; confirm authenticated webhook reaches durable inbox and no unsigned metadata triggers credential deletion.
4. Invoke one reconciliation step manually in the disposable environment; verify deferred processing when the token is renewable or API result uncertain.
5. Reinstall and verify current installation identity and new credentials. Replay the old signed delivery in the controlled test environment and verify new credentials survive.
6. Record redacted evidence, CI commit, actual outcomes and independent review. Do not enable scheduler or production deployment.

These steps are instructions, not executed evidence. App linking and test configuration must be reviewed before running.
