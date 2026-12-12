# B2B-022 Receivables and aging

The embedded admin workspace links to Receivables from its overview. Totals use positive outstanding amounts from imported B2B orders and are grouped by shop-money currency. Aging uses UTC calendar days and unpaid installment balances. Current includes due dates of today and later. A verified installment with no due date goes to Unallocated.

Schedule snapshots belong to the active app installation and expire after 24 hours. Missing balances, mixed currencies, unexpected completed installments, and totals that do not match the imported outstanding balance put the whole order in Unallocated. The view suppresses totals above 500 open orders. Orders with more than 50 schedules remain unallocated. Order access and import coverage determine which orders appear.

For dev-store validation, apply the Prisma migration, sync an eligible order, and set `B2B_DEV_SCHEDULE_REFRESH=1` in the designated Codespaces environment. The action needs the installed `read_orders` and `read_payment_terms` scopes. It reads Shopify and updates only the app's dev database. Use a partially paid B2B order with schedules split across due dates. Compare Shopify's shop-money outstanding and each schedule's remaining balance against the dashboard, then repeat the refresh to confirm totals stay stable. Check a no-terms order lands in Unallocated. Record the comparison as release evidence before enabling production schedule synchronization.

References: [Shopify PaymentSchedule](https://shopify.dev/docs/api/admin-graphql/latest/objects/PaymentSchedule), [Shopify PaymentTerms](https://shopify.dev/docs/api/admin-graphql/latest/objects/PaymentTerms).
