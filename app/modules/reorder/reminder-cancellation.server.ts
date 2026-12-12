import type { Prisma } from "@prisma/client";

export async function cancelSupersededReminders(tx: Prisma.TransactionClient, shopId: string, locationId: string, orderId: string, orderedAt: Date) {
  await tx.reorderReminder.updateMany({
    where: {shopId, locationId, state: "pending", anchorOrderId: {not: orderId}, anchorOrderedAt: {lte: orderedAt}},
    data: {state: "cancelled"},
  });
}
