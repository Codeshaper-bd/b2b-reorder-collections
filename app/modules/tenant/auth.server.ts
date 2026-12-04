import { authenticate } from "../../shopify.server";
import db from "../../db.server";
import { scopedRepository } from "./repository.server";

export async function authenticateTenant(request: Request) {
  const { session } = await authenticate.admin(request);
  return scopedRepository(db, session.shop);
}
