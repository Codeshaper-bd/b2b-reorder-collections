import type { Prisma, PrismaClient } from "@prisma/client";

// A failed Admin API request alone is not proof of uninstall. The probe must
// use the exact captured credential and must never silently refresh it.
export type InstallationObservation =
  | { kind: "active"; shopifyShopId: string; installationId: string }
  | { kind: "unauthorized" }
  | { kind: "indeterminate" };

export async function reconcileCredential(
  db: PrismaClient,
  shop: string,
  probe: (accessToken: string) => Promise<InstallationObservation>,
  now = new Date(),
  fence?: (tx: Prisma.TransactionClient) => Promise<boolean>,
  complete?: (tx: Prisma.TransactionClient, outcome: string) => Promise<void>,
) {
  const tenant = await db.shop.findUnique({ where: { domain: shop } });
  const finishEarly = (outcome: string) => db.$transaction(async tx => {
    if (fence && !(await fence(tx))) return "lease-lost";
    await complete?.(tx, outcome);
    return outcome;
  });
  if (!tenant?.shopifyShopId || !tenant.installationId) return finishEarly("unbound");
  const credential = await db.session.findUnique({where:{id:"offline_"+shop}});
  if (!credential || credential.shop !== shop || credential.isOnline) return finishEarly("no-credential");
  const result = await probe(credential.accessToken);
  return db.$transaction(async tx => {
  if (fence && !(await fence(tx))) return "lease-lost";
  const apply = async () => {
  if (result.kind === "active") {
    if (result.shopifyShopId !== tenant.shopifyShopId) return "identity-conflict";
    // Never overwrite a concurrent generation change using an older observation.
    const changed = await tx.shop.updateMany({where:{id:tenant.id,shopifyShopId:tenant.shopifyShopId,installationId:tenant.installationId},data:{installationId:result.installationId}});
    return changed.count ? "active" : "changed";
  }
  // Unauthorized may mean expiry, not uninstall. Only an already expired,
  // non-renewable credential can be discarded by this conservative path.
  if (result.kind !== "unauthorized" || !credential.expires ||
      credential.expires > now || !credential.refreshTokenExpires ||
      credential.refreshTokenExpires > now) return "deferred";
  const removed = await tx.session.deleteMany({where:{
    id:credential.id,shop,isOnline:false,updatedAt:credential.updatedAt,
    accessToken:credential.accessToken,refreshToken:credential.refreshToken,
    expires:credential.expires,refreshTokenExpires:credential.refreshTokenExpires,
  }});
  return removed.count ? "expired-credential-removed" : "changed";
  };
  const outcome = await apply();
  await complete?.(tx, outcome);
  return outcome;
  });
}
