import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { recordPrivacyEvent } from "../modules/tenant/privacy-inbox.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { topic, shop, payload } = await authenticate.webhook(request);
  await recordPrivacyEvent(db, topic, shop, payload);
  return new Response(null, { status: 200 });
};
