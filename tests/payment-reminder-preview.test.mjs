import assert from "node:assert/strict";
import test from "node:test";
import { previewPaymentReminders, reminderDisputeState } from "../app/modules/receivables/reminder-preview.mjs";

const asOf = new Date("2026-12-12T23:55:00Z");
const order = { outstanding: "15", currency: "USD" };
const schedule = (id, date, balanceDue = "5") => ({
  id, dueAt: date && new Date(date), balanceDue, currency: "USD", completedAt: null,
});

test("renders before-due, due-today and overdue previews by UTC calendar date", () => {
  const result = previewPaymentReminders(order, [
    schedule("a", "2026-12-19"), schedule("b", "2026-12-12"), schedule("c", "2026-12-11"),
  ], asOf, true);
  assert.equal(result.status, "ready");
  assert.deepEqual(result.drafts.map(draft => draft.phase), ["beforeDue", "due", "overdue"]);
  assert.match(result.drafts[0].body, /USD 5/);
});

test("holds disputes and stops settlement including previously eligible schedules", () => {
  const overdue = [schedule("a", "2026-12-11", "15")];
  assert.deepEqual(previewPaymentReminders(order, overdue, asOf, false), { status: "dispute-hold", drafts: [] });
  assert.deepEqual(previewPaymentReminders({ ...order, outstanding: "0.00" }, overdue, asOf, true), { status: "settled", drafts: [] });
});

test("ignores paid and far-future installments, and fails closed on missing or mismatched balances", () => {
  const dates = [schedule("paid", "2026-12-01", "0"), schedule("future", "2026-12-20", "15")];
  assert.deepEqual(previewPaymentReminders(order, dates, asOf, true), { status: "ready", drafts: [] });
  for (const rows of [
    [schedule("missing", null, "15")],
    [schedule("mismatch", "2026-12-11", "10")],
    [{ ...schedule("currency", "2026-12-11", "15"), currency: "CAD" }],
    [{ ...schedule("complete", "2026-12-11", "15"), completedAt: asOf }],
  ]) assert.deepEqual(previewPaymentReminders(order, rows, asOf, true), { status: "unverified", drafts: [] });
});

test("dispute state stays on hold until explicitly cleared in the current installation", () => {
  const held = { reminderDisputeInstallationId: "install-a", reminderDisputeHeld: true };
  const cleared = { ...held, reminderDisputeHeld: false };
  assert.equal(reminderDisputeState({}, "install-a"), "unreviewed");
  assert.equal(reminderDisputeState(held, "install-a"), "held");
  assert.equal(reminderDisputeState(cleared, "install-a"), "cleared");
  assert.equal(reminderDisputeState(cleared, "install-b"), "unreviewed");
});
