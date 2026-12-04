import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { recordUninstall } from "../modules/tenant/uninstall-inbox.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const body = request.clone();
  const { shop, topic } = await authenticate.webhook(request);
  await recordUninstall(db, shop, topic, await body.text());
  return new Response();
};
