import type { Prisma, PrismaClient } from "@prisma/client";
import { cancelSupersededReminders } from "../reorder/reminder-cancellation.server.ts";
import { lockIdentity } from "./persistence.server.ts";

type Money = { amount: string; currencyCode: string };
export type OrderLine = {
  id: string;
  variantId: string | null;
  sku: string | null;
  quantity: number;
  originalUnitPrice: Money;
  discountedTotal: Money;
};
export type OrderSnapshot = {
  id: string;
  companyId: string;
  locationId: string;
  name: string;
  orderedAt: Date;
  financialStatus: string;
  total: Money;
  outstanding: Money;
  lines: OrderLine[];
};

function validMoney(money: Money, currency: string, integerDigits: number, scale: number, signed = false) {
  const pattern = new RegExp(`^${signed ? "-?" : ""}\\d{1,${integerDigits}}(?:\\.\\d{1,${scale}})?$`);
  return money?.currencyCode === currency && typeof money.amount === "string" &&
    pattern.test(money.amount);
}

function validId(value: string, type: string) {
  const prefix = `gid://shopify/${type}/`;
  return typeof value === "string" && value.length <= 128 &&
    value.startsWith(prefix) && /^\d+$/.test(value.slice(prefix.length));
}

function validText(value: string) {
  return typeof value === "string" && value.length <= 1000 && !value.includes("\0");
}

// Publish only a fully assembled order. The worker owns line pagination and checkpointing.
function validateCompleteOrder(snapshot: OrderSnapshot) {
  const { id, companyId, locationId, name, orderedAt, financialStatus, total, outstanding, lines } = snapshot;
  const currency = total?.currencyCode;
  if (!validId(id, "Order") || !validId(companyId, "Company") ||
      !validId(locationId, "CompanyLocation") || !validText(name) || !name ||
      !validText(financialStatus) || !financialStatus || !(orderedAt instanceof Date) ||
      !Number.isFinite(orderedAt.getTime()) || typeof currency !== "string" ||
      !/^[A-Z]{3}$/.test(currency) || !validMoney(total, currency, 16, 4) ||
      !validMoney(outstanding, currency, 16, 4, true) || !Array.isArray(lines)) {
    throw new Error("invalid-order");
  }

  const seen = new Set<string>();
  for (const line of lines) {
    if (!line || !validId(line.id, "LineItem") || seen.has(line.id) ||
        (line.variantId !== null && !validId(line.variantId, "ProductVariant")) ||
        (line.sku !== null && !validText(line.sku)) || !Number.isInteger(line.quantity) ||
        line.quantity < 0 || line.quantity > 2_147_483_647 ||
        !validMoney(line.originalUnitPrice, currency, 18, 12) ||
        !validMoney(line.discountedTotal, currency, 18, 12)) {
      throw new Error("invalid-order-line");
    }
    seen.add(line.id);
  }

  return { currency, seen };
}

export async function writeCompleteOrder(tx: Prisma.TransactionClient, shopId: string, snapshot: OrderSnapshot) {
  const { currency, seen } = validateCompleteOrder(snapshot);
  const { id, companyId, locationId, name, orderedAt, financialStatus, total, outstanding, lines } = snapshot;
  const location = await tx.companyLocation.findUnique({
    where: { shopId_id: { shopId, id: locationId } },
    select: { companyId: true },
  });
  if (location?.companyId !== companyId) return "unresolved";

  const foreignLine = await tx.orderItem.findFirst({
    where: { shopId, id: { in: [...seen] }, orderId: { not: id } },
    select: { id: true },
  });
  if (foreignLine) throw new Error("order-line-owner-mismatch");

  const order = { locationId, name, orderedAt, financialStatus, currency,
    total: total.amount, outstanding: outstanding.amount };
  const previous = await tx.order.findUnique({
    where: { shopId_id: { shopId, id } }, select: { locationId: true, orderedAt: true },
  });
  await tx.order.upsert({
    where: { shopId_id: { shopId, id } },
    create: { shopId, id, ...order },
    update: order,
  });
  for (const line of lines) {
    const values = { variantId: line.variantId, sku: line.sku, quantity: line.quantity, currency,
      originalUnitPrice: line.originalUnitPrice.amount, discountedTotal: line.discountedTotal.amount };
    await tx.orderItem.upsert({
      where: { shopId_id: { shopId, id: line.id } },
      create: { shopId, id: line.id, orderId: id, ...values },
      update: values,
    });
  }
  if (!previous || previous.locationId !== locationId || previous.orderedAt.getTime() !== orderedAt.getTime()) {
    await cancelSupersededReminders(tx, shopId, locationId, id, orderedAt);
  }
  return "persisted";
}

export async function persistCompleteOrder(
  db: PrismaClient,
  identity: { shopId: string; installationId: string },
  snapshot: OrderSnapshot,
) {
  validateCompleteOrder(snapshot);
  return db.$transaction(async tx => {
    await lockIdentity(tx, identity);
    return writeCompleteOrder(tx, identity.shopId, snapshot);
  });
}
