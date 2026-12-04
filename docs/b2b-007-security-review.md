# B2B-007 human review packet

Validated baseline: PR #16 head 4239ed74bd91987bd5b74c0d862850151565d26b. CI 47307804253 passed 14 policy and 6 app tests. Isolated PostgreSQL run 47307812627 passed 3 integration tests, both migrations, build and production audit (0 findings).

## Release blockers (do not merge or deploy until reviewed)

- Shopify HMAC authenticates the raw body, not the timestamp or routing headers. Do not treat the cutoff as cryptographic replay protection. Bind the signed shop identity to the verified installation; require correct topic and durable event deduplication. The documented uninstall sample has a nullable myshopify_domain, so do not assume it is always present. A stable signed shop ID mapping needs verification.
- updatedAt is the last session write, not the installation generation. A refresh after uninstall or a concurrent reinstall can defeat timestamp-only cleanup. Use authoritative installation state reconciliation and a generation-aware cleanup design before release.
- The migration backfills existing rows with migration time. Fresh migration passed, but upgrade from populated sessions was not tested. Establish safe handling of legacy rows; do not infer install time from backfill.
- Clock skew and timestamp precision: strict future rejection may reject legitimate events; choose and test a bounded tolerance with explicit operational policy. Missing/malformed timestamps currently reject without deletion.
- Token replacement is tested in storage, not actual Shopify refresh exchange. Test real development-store installation, renewal, uninstall, reinstall, and invalid signatures before release.
- Privacy redaction and retention remain separate mandatory release gates. Do not delete business data solely because an uninstall arrives.

## Review evidence and sources

https://github.com/Codeshaper-bd/b2b-reorder-collections/actions/runs/47307804253
https://github.com/Codeshaper-bd/b2b-reorder-collections/actions/runs/47307812627
https://shopify.dev/docs/apps/build/webhooks/verify-deliveries
https://shopify.dev/docs/api/webhooks/latest
https://shopify.dev/docs/apps/build/webhooks

No production credentials, merchant data, deployment or merge. Keep draft pending independent security review. The green tests are not proof of complete webhook security.

## Worker review update

PR #18 baseline 90e0ab6: standard CI 47309694736 passed 14 policy and 7 app tests. Isolated integration 47309728157 passed 6/7, including stale lease credential protection and retry cap. The failed duplicate-delivery assertion reused a simulated clock earlier than the persisted nextAttemptAt. Commit e713e5d corrects the test clock while preserving delivery assertions. Retest required.

Remaining review gates: lease fencing locks the event row during mutation, but worker completion is a separate transaction; a crash after mutation may cause repeat processing. Compare-and-delete makes credential cleanup conservative, not an exactly-once guarantee. The final attempt may expire before recording retry exhaustion; attempts cap prevents further automatic claims, but operational recovery is needed. Application clocks can diverge; database-time lease enforcement should be evaluated. The observed installation ID is not proof of the event's generation. Verify real Shopify installation/renewal/uninstall/reinstall, signed webhook route and populated migrations before release. No scheduler enabled. Keep draft pending independent review and passing integration.

## Atomic recovery review update

PR #19 baseline 50ad4a1: standard CI 47313978944 passed 14 policy and 7 app tests; isolated PostgreSQL run 47313993274 passed 7 integration tests, migrations, lint/typecheck/build and production audit with zero findings. Atomic reconciliation and database clock baseline verified by those tests.

Latest changes require an explicit trusted authorization callback for exhausted recovery, record an audit row atomically with reset, use UTC database clock, and add negative authorization and injected transaction failure tests. These new tests are pending. The callback is an integration boundary, not an implemented operator identity provider or public endpoint. Audit records are not database-enforced immutable, and retention/privacy policy needs review. Synthetic rollback is not a process-kill test. Real Shopify lifecycle and populated migration verification remain release gates. No scheduler enabled.
