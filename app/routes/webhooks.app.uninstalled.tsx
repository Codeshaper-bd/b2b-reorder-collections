import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { uninstallWorkspace } from "../modules/tenant/lifecycle.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop } = await authenticate.webhook(request);
  const timestamp = request.headers.get("X-Shopify-Triggered-At");
  if (!timestamp) throw new Response("Missing webhook timestamp", { status: 400 });
  await uninstallWorkspace(db, shop, new Date(timestamp));
  return new Response();
};
