import { moneyUnits } from "./aging.mjs";

const dayMs = 86_400_000;
const templates = {
  beforeDue: "Payment is due soon",
  due: "Payment is due today",
  overdue: "Payment is overdue",
};

export function reminderDisputeState(order, installationId) {
  if (!installationId || order.reminderDisputeInstallationId !== installationId) return "unreviewed";
  if (order.reminderDisputeHeld === true) return "held";
  return order.reminderDisputeHeld === false ? "cleared" : "unreviewed";
}

export function previewPaymentReminders(order, schedules, asOf, disputeCleared) {
  if (disputeCleared !== true) return { status: "dispute-hold", drafts: [] };
  const outstanding = moneyUnits(order.outstanding.toString());
  if (outstanding === 0n) return { status: "settled", drafts: [] };

  let total = 0n;
  const drafts = [];
  const today = Math.floor(asOf.getTime() / dayMs);
  if (!Number.isFinite(today) || !schedules.length) return { status: "unverified", drafts: [] };

  for (const schedule of schedules) {
    const balance = moneyUnits(schedule.balanceDue);
    if (schedule.currency !== order.currency || (schedule.completedAt && balance > 0n)) {
      return { status: "unverified", drafts: [] };
    }
    total += balance;
    if (balance === 0n) continue;
    const due = schedule.dueAt?.getTime();
    if (!Number.isFinite(due)) return { status: "unverified", drafts: [] };
    const daysUntilDue = Math.floor(due / dayMs) - today;
    if (daysUntilDue > 7) continue;
    const phase = daysUntilDue < 0 ? "overdue" : daysUntilDue === 0 ? "due" : "beforeDue";
    drafts.push({
      id: schedule.id,
      phase,
      subject: templates[phase],
      body: `An installment of ${order.currency} ${schedule.balanceDue} has a due date of ${schedule.dueAt.toISOString().slice(0, 10)} UTC.`,
    });
  }

  return total === outstanding ? { status: "ready", drafts } : { status: "unverified", drafts: [] };
}
