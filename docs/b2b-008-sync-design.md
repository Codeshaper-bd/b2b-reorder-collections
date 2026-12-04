# B2B-008: Worker and sync primitives design

Status: proposal only, not implementation or approval. Depends on B2B-007 Done and explicit approval. Notion task: https://app.notion.com/p/42c88fbfa5d581fc9f43eb9ffb0998f1 ; issue #21. Architecture and PRD are the source of truth. Base: reviewed automated baseline PR #19 da7ee6e, not merged at preparation. No runtime services or migrations added.

## Acceptance and scope

The task requires a queue, checkpoints, throttling, retry, and per-shop concurrency. Acceptance: interrupted sync resumes; duplicate jobs do not duplicate rows. Prove generic primitives with synthetic fixtures first. Actual resource adapters and initial data import are later work, not included in this task unless explicitly approved. Reuse the existing official offline-session auth and tenant composite keys. Shopify remains authoritative. No merchant writes, email, collection hold, new scopes or paid infrastructure.

## Proposed architecture

A PostgreSQL-backed queue fits the existing Prisma database and zero-additional-cost constraint. Redis/BullMQ remains an optional later transport, not required initially. Database is the durable source of truth; no automatic scheduler during development. One bounded worker step can be invoked manually against synthetic fixtures; future runtime scheduling requires a separate approval.

Verified tenant and installation -> enqueue -> durable job claim + per-shop lease -> read-only Shopify page fetch -> validate/normalize -> fenced transaction (upserts + checkpoint + progress) -> next page or completion. Network calls outside transactions, no token in queue payload. Use official session storage and supported offline refresh path, not client credentials grant. Resolve exact tenant on worker invocation, recheck installation identity before writes. Never accept caller-provided arbitrary GraphQL, database filters or merchant ID as authorization.

## Proposed schema (not executable)

| Entity | Fields and constraints |
| --- | --- |
| SyncRun | shopId, id, resource, installationId, idempotencyKey, status, attempts, nextAttemptAt, createdAt, updatedAt, completedAt, safeErrorCode, pageCount, rowCount, leaseEpoch; primary key (shopId,id), unique (shopId,installationId,resource,idempotencyKey), FK Shop, queue index (status,nextAttemptAt), shop/status index |
| SyncCheckpoint | shopId, runId, streamKey, queryVersion, cursor nullable, watermark nullable, snapshotUpperBound nullable, completed, updatedAt; primary key (shopId,runId,streamKey), composite FK to SyncRun; bounded cursor size, no secrets or raw customer payload |
| SyncShopLease | shopId primary key FK Shop, ownerRunId nullable, leaseToken nullable, epoch bigint monotonically incremented, leaseUntil nullable; composite FK (shopId,ownerRunId) to SyncRun where applicable; do not reset epoch on release |
| SyncThrottle | shopId, API version, nextEligibleAt, lastObservedAt, availableCost, restoreRate, maximumAvailable; shop-scoped conservative rate estimate; no access token |
| Existing merchant rows | Keep composite (shopId,id) identity; upsert by Shopify GID, not SKU; decimal/currency and UTC preserved. No destructive cleanup inferred from an incomplete page. |

Draft state values: queued, running, retry_wait, completed, exhausted, cancelled. Never silently reset exhausted attempts. Add checks/constraints and populated migration test before implementation review. Checkpoint cursors are opaque and query-specific, not durable cross-query watermarks. Initial fixed snapshot range and stable ordering must be verified for each API resource; overlapping incremental scans and idempotent upserts handle updates, not claims of exact snapshot consistency. Cursor invalidation triggers bounded restart from verified safe watermark, never arbitrary advancement.

## Queue and atomicity

1. Canonical job key includes authenticated tenant, installation identity, resource, normalized request window and query version; same logical request reuses existing run even when delivery repeats. New intentional sync needs a distinct approved run key. Reject incompatible payload for an existing key.
2. Claim using database UTC time and row lock / SKIP LOCKED in a short transaction. Acquire shop lease in consistent lock order. Increment persistent epoch; do not run more than one sync per shop. Different shops may proceed independently. Initial lease duration and page timeout proposed below.
3. Capture immutable run/lease context. Fetch one bounded page outside transaction. Validate GraphQL errors, tenant parent/child relationships and pageInfo. Do not advance checkpoint on partial/error response.
4. In a transaction lock shop lease and run; verify epoch/token, unexpired lease, matching installation and expected checkpoint. Upsert parents before children with composite tenant keys; checkpoint and progress update in same transaction. If lease lost, roll back all writes. Completion and lease release atomic. Process crash before commit replays same page; after commit resumes next cursor. Stale workers cannot commit after re-claim.
5. On retry, retain committed checkpoint, release lease with ownership check and persist due time. Only a trusted operator may recover exhausted jobs with audit. Uninstall or identity change must prevent new jobs and stale writes; authoritative installation generation guarantee remains a B2B-007 release gate. Do not treat an unsigned webhook timestamp as proof.

## Proposed throttling/retries

Use Shopify GraphQL extensions.cost/throttleStatus when present; requested/actual cost and restoreRate are observations, not guaranteed capacity. Persist nextEligibleAt and recheck before fetch. Honor Retry-After when valid; handle THROTTLED GraphQL errors even on HTTP 200. If metadata absent, apply conservative bounded delay. No tight polling, sleep inside DB transaction or uncontrolled parallel requests. Rate limits vary by shop and API, so no hard-coded platform quota.

Provisional configurable defaults requiring approval: page size 25 where schema supports it, 10s request timeout, 60s lease, one page per worker step, max 5 attempts per failed page, exponential backoff 2s base capped at 5min plus jitter; larger Retry-After honored within safe scheduling bounds or escalated. Successful page resets per-page retry count; track total run duration/pages and cap work to prevent endless runs. Permanent permission/schema errors block for review; transient network/5xx/throttling retry; auth errors require supported renewal/re-auth or pause, no blind credential deletion. No raw API errors containing PII in logs.

## Resource adapter preparation (later tasks)

- Companies then locations: parent/child GID mapping, minimal fields only; contact data and permissions require protected-data review.
- Products then variants: duplicate SKU is permitted, identity remains variant GID. Do not infer catalog-specific price or availability from generic product data.
- Orders then items: only verified B2B location orders, preserve historical variant reference, parent before item, respect permitted history; read_all_orders not approved.
- Payment schedules: parent order required, preserve decimal amount/currency, due/completed timestamps; overdue derived from incomplete schedule and due date. Do not infer full outstanding from status alone.
- Cursor shape, supported filters, scopes and nested pagination for each resource must be verified against API 2026-10 before adapter code. Existing six read scopes and synthetic API run 47295564086 are feasibility evidence, not public approval or exact query contracts.

## Integration acceptance matrix (planned, not run)

| ID | Synthetic scenario | Required assertion |
| --- | --- | --- |
| S01 | Duplicate enqueue (concurrent) | One logical run, stable key, no duplicate rows |
| S02 | Same GIDs in two shops | Independent rows, no cross-tenant writes or reads |
| S03 | Crash before page commit | Data and checkpoint unchanged; resume same page |
| S04 | Crash after page commit before next claim | Resume saved cursor; no duplicate rows |
| S05 | Lease expiry and takeover | Older epoch cannot commit or release replacement lease |
| S06 | Two jobs same shop / two shops | One active lease per shop; independent shops progress |
| S07 | Partial GraphQL response / malformed cursor | No checkpoint advancement; bounded safe retry |
| S08 | HTTP 429, 200 THROTTLED, missing cost | Persist nextEligibleAt; no early claims |
| S09 | Transient failure then recovery | Resume from last committed page; bounded attempts |
| S10 | Permanent auth/scope error / exhaustion | Block or exhausted state; no unlimited retry |
| S11 | Reinstall during network fetch | Old installation cannot commit; no new credentials deleted |
| S12 | Nested pages and duplicate SKU | Parent linkage correct; variant identity distinct |
| S13 | Decimal/currency and UTC boundary | Exact values preserved, no floating point conversion |
| S14 | Upgrade populated synthetic DB | Existing data survives additive migrations and constraints |
| S15 | Untrusted job payload / token redaction | Reject foreign tenant and arbitrary queries; no secrets in logs |
| S16 | Cursor invalidation and repeated cursor | Bounded safe restart or terminal error; no infinite loop |

Testing: deterministic synthetic transport and controlled database time; isolated PostgreSQL 16, no merchant data or secrets; existing lint/typecheck/build and app/policy tests retained. Explicit type stripping on Node 22.16 or supported later Node22. Run actual integration suite only after approval; document exact candidate commit and CI logs.

## Implementation sequence after approval

A. Add additive schema and migration with tenant constraints; fresh and populated tests.
B. Queue/idempotency and lease primitives; concurrency and fencing tests.
C. Transactional page application/checkpoint abstraction; interruption and replay tests.
D. Throttle/retry classification, persisted scheduling, bounded recovery tests.
E. Read-only synthetic adapter contract and review packet. Resource-specific production adapters follow separate approved tasks.

No B2B-008 implementation has been started. No worker scheduled, no Redis, no paid service, no deployment. Independent review and B2B-007 acceptance remain prerequisites.
