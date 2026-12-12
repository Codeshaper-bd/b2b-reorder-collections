import db from "../app/db.server.ts";
import { runSandboxReminders } from "../app/modules/reorder/reminder.server.ts";

const [, , operation, locationId] = process.argv;
try {
  if ((operation !== "enable" && operation !== "disable" && operation !== "tick") || !locationId) {
    throw new Error("usage");
  }
  console.log(await runSandboxReminders(db, locationId, operation));
} catch {
  console.error("Sandbox reminder failed. Check development configuration, migration, operation and location.");
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
