# Privacy lifecycle development candidate

The authenticated POST route acknowledges requests only after storing minimal identifiers. No customer contacts or raw webhook bodies are retained. Shopify's official webhook authentication rejects invalid HMAC signatures.

The linked Shopify app configuration is environment-owned. Before release, add the following subscription to its existing webhook section, then review and deploy through the approved Shopify app release process:

```toml
[[webhooks.subscriptions]]
compliance_topics = ["customers/data_request", "customers/redact", "shop/redact"]
uri = "/webhooks/privacy"
```

The processor is server-side only. Bind the authorization callback to an authenticated operator with the exact shop, topic and installation generation. Review retention exceptions before approving erasure. Customer requests use the supplied order IDs; the app does not store a customer-contact directory. Customer erasure clears staged order data and fences pending work; digests prevent redacted order snapshots from being restored. Shop erasure requires a matching generation and no retained session credentials. Deferred cases need operator reconciliation, especially a delayed request after reinstall.

For data requests, prepare the matching stored snapshots, deliver them to the verified store owner over the approved secure channel, then confirm delivery. Do not return data in the webhook response. No delivery or destructive production processor is enabled by this candidate. Before production release, configure the operator execution boundary, delivery channel, retention review, and monitored pending request processing.

Official reference: https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance
