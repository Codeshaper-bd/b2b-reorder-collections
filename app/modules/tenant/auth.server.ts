import { authenticate } from "../../shopify.server";
import db from "../../db.server";
import { scopedRepository } from "./repository.server";
import { provisionWorkspace } from "./lifecycle.server";

export async function authenticateTenant(request: Request) {
  const { session } = await authenticate.admin(request);
  await provisionWorkspace(db, session.shop);
  return scopedRepository(db, session.shop);
}
