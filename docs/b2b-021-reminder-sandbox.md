# B2B-021 sandbox reorder reminders

Refs #60. Stacked on the cadence PR #57. Buyer basket acceptance in #59 remains a release gate.

This is a sandbox-only engine. The database captures an email-shaped message for the reserved recipient reorder@example.invalid. It has no SMTP client, external provider, or deployed scheduler. Sandbox opt-in is explicit, scoped to one synthetic location and installation, and disabled by default.

## Operation

After human migration review, use the existing dedicated Codespaces dev store and Compose database. Supply NODE_ENV=development, B2B_REMINDER_SANDBOX=1, a dedicated random B2B_REMINDER_SECRET of at least 32 characters, and the reviewed HTTPS SHOPIFY_APP_URL as an origin. Keep secret values out of Git and logs.

Use Node 22 with type stripping. Run `node --experimental-strip-types scripts/reorder-reminder-sandbox.ts enable 'gid://shopify/CompanyLocation/123'` for a known synthetic location, then the same command with `tick` to schedule or capture a due message. Run `disable` to cancel pending jobs. A future scheduler can invoke the same service after review. Examine the sandboxMessage in the isolated database. Treat the URLs as bearer links.

The tick uses a current installation, offline order scope, fresh verified cadence, and the latest positive paid order on the reported purchase day. One unique row per location, installation and purchase day makes replays idempotent. Due time is 09:00 UTC on the cadence date. Dates more than one calendar day past the estimate are suppressed. The captured message and terminal state are committed together.

The order publisher cancels pending location reminders in the same transaction for a distinct order at or after the anchor timestamp. Replays of the anchor order and older imports leave it pending. The shop row lock serializes scheduling, capture, opt-out and order publication. An order that has yet to be imported cannot cancel a pending job.

Links are HMAC-signed, expire after seven days, and are scoped to one reminder and action. Review opens a sandbox confirmation page. Opt-out needs an explicit POST, so opening or scanning the link does not change preferences. No customer contact details or order data appear on either page. Live buyer navigation, consent, provider delivery and recurring scheduling require separate review.
