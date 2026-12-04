# B2B-008 review-only acceptance fixtures

Issue #21; Notion task B2B-008. Dependency closure is pending; this file is non-executable test specification, not a worker or migration. Owner confirmed independent review of PR #19; B2B-006 formal closure and B2B-007 remaining evidence must still be reconciled.

## Fixture A: interrupted page

Use two synthetic shops A and B with identical product IDs. For A, page one contains P1/P2 and cursor c1; page two contains P2/P3 and terminal pageInfo. B has its own P1. Inject transaction failure after A's first upserts before checkpoint write. Expect zero A rows and original cursor. Retry: expect two A rows and c1. Simulate crash after commit; next claim must request c1. Final state: three A rows, one B row, no duplicate P2, terminal checkpoint. No real Shopify access.

## Fixture B: duplicate enqueue and fencing

Two simultaneous enqueue attempts for identical tenant, installation, resource and idempotency key must return the same run. Same key with changed normalized payload is rejected. Two claims for different runs in A must yield at most one active lease; B can progress independently. Advance database time beyond lease expiration, claim replacement, then attempt old worker page commit and release. Expect both rejected, replacement lease unchanged. Change installation during fetch and reject stale commit.

## Fixture C: rate limits and failure

Use synthetic responses: HTTP 429 with Retry-After 15 seconds, HTTP 200 with THROTTLED GraphQL error, HTTP 503, partial data with errors, malformed/repeated cursor, missing cost metadata, HTTP 403. Verify no checkpoint advancement on failures; due time persisted, retry bounded, no early claim, no blind credential deletion. Permanent permission error requires review. Verify log output contains safe codes only.

## Acceptance boundary

These fixtures must become executable PostgreSQL tests after dependency closure. They do not claim transaction, concurrency or Shopify API behavior has been verified. No changes to runtime, workflow, dependencies or database. Existing sync design branch d2ce770 remains the design reference.
