export const DAY_MS = 86_400_000;
export const MIN_PURCHASE_DAYS = 5;
export const MAX_LOCATION_ORDERS = 1000;
export const MAX_SCAN_AGE_DAYS = 7;

function utcDay(date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) throw new Error("Invalid order date");
  return Math.floor(date.getTime() / DAY_MS);
}

const isoDay = day => new Date(day * DAY_MS).toISOString().slice(0, 10);

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function intervals(days) {
  return days.slice(1).map((day, index) => day - days[index]);
}

// Expanding-window one-step backtest. For target i, only days strictly
// before that target contribute to its prediction.
function backtest(days) {
  const errors = [];
  for (let i = 3; i < days.length; i++) {
    const estimate = Math.round(median(intervals(days.slice(0, i))));
    errors.push(Math.abs(days[i] - days[i - 1] - estimate));
  }
  return {
    samples: errors.length,
    medianAbsoluteErrorDays: median(errors),
    maxAbsoluteErrorDays: errors.length ? Math.max(...errors) : null,
  };
}

export function cadenceFromPaidOrders(orderedAt, asOf, access) {
  if (!Array.isArray(orderedAt) || orderedAt.length > MAX_LOCATION_ORDERS ||
      !["standard", "extended"].includes(access)) throw new Error("Invalid cadence input");
  const today = utcDay(asOf);
  const days = [...new Set(orderedAt.map(utcDay))].sort((a, b) => a - b);
  if (days.some(day => day > today)) throw new Error("Future order date");
  const gaps = intervals(days);
  const medianIntervalDays = median(gaps);
  const dispersion = median(gaps.map(gap => Math.abs(gap - medianIntervalDays)));
  const evidence = {
    paidOrderCount: orderedAt.length,
    purchaseDays: days.length,
    intervalCount: gaps.length,
    firstPurchaseDay: days.length ? isoDay(days[0]) : null,
    lastPurchaseDay: days.length ? isoDay(days.at(-1)) : null,
    medianIntervalDays,
    medianAbsoluteDeviationDays: dispersion,
    backtest: backtest(days),
  };
  const suppressed = (status, confidence) => ({ ...evidence, status, confidence, estimatedNextDay: null, daysUntilEstimate: null });
  if (days.length < MIN_PURCHASE_DAYS) return suppressed("insufficient-history", "insufficient");
  const { medianAbsoluteErrorDays, maxAbsoluteErrorDays } = evidence.backtest;
  const moderate = dispersion <= medianIntervalDays * 0.5 &&
    medianAbsoluteErrorDays <= medianIntervalDays * 0.5 && maxAbsoluteErrorDays <= medianIntervalDays;
  if (!moderate) return suppressed("irregular-history", "low");
  if (today - days.at(-1) > 3 * medianIntervalDays) return suppressed("cadence-stale", "low");
  const high = access === "extended" && days.length >= 8 &&
    dispersion <= medianIntervalDays * 0.25 &&
    medianAbsoluteErrorDays <= medianIntervalDays * 0.25 && maxAbsoluteErrorDays <= medianIntervalDays * 0.5;
  const next = days.at(-1) + Math.round(medianIntervalDays);
  return { ...evidence, status: next < today ? "overdue" : next === today ? "due" : "upcoming",
    confidence: high ? "high" : "moderate", estimatedNextDay: isoDay(next), daysUntilEstimate: next - today };
}

// Coverage must refer to the latest run, not an older successful scan while
// a new scan is incomplete. Date boundaries refer to observed imported rows.
export function cadenceCoverage(run, scope, asOf) {
  const today = asOf.getTime();
  const scopes = typeof scope === "string" ? scope.split(",").map(item => item.trim()) : [];
  if (!run || run.status !== "completed" || run.checkpoint?.completed !== true ||
      !scopes.includes("read_orders") || !["standard", "extended"].includes(run.orderHistoryAccess) ||
      (run.orderHistoryAccess === "extended" && !scopes.includes("read_all_orders"))) {
    return { status: "coverage-unverified" };
  }
  const end = run.updatedAt instanceof Date ? run.updatedAt.getTime() : NaN;
  if (!Number.isFinite(today) || !Number.isFinite(end) || end > today || today - end > MAX_SCAN_AGE_DAYS * DAY_MS) {
    return { status: "coverage-stale" };
  }
  const count = run.orderHistoryCount;
  if (!Number.isSafeInteger(count) || count < 0) return { status: "coverage-unverified" };
  if (!count) return run.orderHistoryOldestAt === null && run.orderHistoryNewestAt === null
    ? { status: "no-history" } : { status: "coverage-unverified" };
  const oldest = run.orderHistoryOldestAt instanceof Date ? run.orderHistoryOldestAt.getTime() : NaN;
  const newest = run.orderHistoryNewestAt instanceof Date ? run.orderHistoryNewestAt.getTime() : NaN;
  if (!Number.isFinite(oldest) || !Number.isFinite(newest) || oldest > newest || newest > end) {
    return { status: "coverage-unverified" };
  }
  const start = run.orderHistoryAccess === "standard" ? Math.max(oldest, today - 60 * DAY_MS) : oldest;
  if (start > newest) return { status: "no-history" };
  return { status: "ready", access: run.orderHistoryAccess, count, oldest: new Date(oldest), newest: new Date(newest),
    start: new Date(start), scannedAt: new Date(end) };
}
