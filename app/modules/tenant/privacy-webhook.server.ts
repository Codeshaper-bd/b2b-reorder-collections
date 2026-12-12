type WebhookAuth = (request: Request) => Promise<{ topic: string; shop: string; payload: unknown }>;
type RecordEvent = (topic: string, shop: string, payload: unknown) => Promise<void>;

export function privacyWebhookAction(authenticate: WebhookAuth, record: RecordEvent) {
  return async (request: Request) => {
    const { topic, shop, payload } = await authenticate(request);
    await record(topic, shop, payload);
    return new Response(null, { status: 200 });
  };
}
