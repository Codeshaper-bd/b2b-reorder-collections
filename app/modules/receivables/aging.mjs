const dayMs = 86400000;
export const MAX_ORDERS = 500;
export const MAX_SCHEDULES = 50;
export const buckets = ["current", "days1to30", "days31to60", "days61to90", "days91plus", "unallocated"];

export function moneyUnits(value) {
  if (typeof value !== "string" || !/^\d{1,16}(?:\.\d{1,4})?$/.test(value)) throw new Error("invalid-money");
  const [whole, decimal = ""] = value.split(".");
  return BigInt(whole) * 10000n + BigInt(decimal.padEnd(4,"0"));
}

function format(units) {
  return `${units / 10000n}.${String(units % 10000n).padStart(4,"0")}`;
}

function bucket(dueAt, asOf) {
  if (!(dueAt instanceof Date) || !Number.isFinite(dueAt.getTime())) return "unallocated";
  const days = Math.floor(asOf / dayMs) - Math.floor(dueAt.getTime() / dayMs);
  if (days <= 0) return "current";
  if (days <= 30) return "days1to30";
  if (days <= 60) return "days31to60";
  return days <= 90 ? "days61to90" : "days91plus";
}

function allocate(order, outstanding, asOf) {
  const schedules = order.schedules;
  if (!schedules.length || schedules.length > MAX_SCHEDULES) return null;
  const entries = [];
  for (const schedule of schedules) {
    const time = schedule.verifiedAt?.getTime();
    if (!Number.isFinite(time) || time > asOf || asOf - time > dayMs ||
        schedule.currency !== order.currency || schedule.balanceDue == null) return null;
    const balance = moneyUnits(schedule.balanceDue.toString());
    if (schedule.completedAt && balance !== 0n) return null;
    entries.push([bucket(schedule.dueAt,asOf),balance]);
  }
  return entries.reduce((sum,[,balance])=>sum+balance,0n) === outstanding ? entries : null;
}

export function summarizeReceivables(orders, asOf) {
  if (orders.length > MAX_ORDERS) return {status:"order-limit", currencies:[], rows:[]};
  const currencies = new Map();
  const rows = [];
  for (const order of orders) {
    const outstanding = moneyUnits(order.outstanding.toString());
    if (!outstanding) continue;
    if (!/^[A-Z]{3}$/.test(order.currency)) throw new Error("invalid-currency");
    const totals = currencies.get(order.currency) ?? Object.fromEntries(buckets.map(key=>[key,0n]));
    const allocation = allocate(order,outstanding,asOf.getTime());
    for (const [key,balance] of allocation ?? [["unallocated",outstanding]]) totals[key] += balance;
    currencies.set(order.currency,totals);
    rows.push({id:order.id,name:order.name,currency:order.currency,outstanding:format(outstanding),
      status:allocation ? allocation.some(([key,balance])=>key==="unallocated" && balance>0n) ? "Missing due date" : "Reconciled" : "Unallocated"});
  }
  return {status:"ready",rows,currencies:[...currencies].sort(([a],[b])=>a.localeCompare(b)).map(([currency,totals])=>({
    currency,total:format(Object.values(totals).reduce((sum,value)=>sum+value,0n)),
    amounts:Object.fromEntries(buckets.map(key=>[key,format(totals[key])])),
  }))};
}
