import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { recordPrivacyEvent } from "../modules/tenant/privacy-inbox.server";
import { privacyWebhookAction } from "../modules/tenant/privacy-webhook.server";

const receive = privacyWebhookAction(authenticate.webhook,
  (topic, shop, payload) => recordPrivacyEvent(db, topic, shop, payload));

export const action = ({ request }: ActionFunctionArgs) => receive(request);
