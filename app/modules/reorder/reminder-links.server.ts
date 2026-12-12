import { createHmac, timingSafeEqual } from "node:crypto";

type Purpose = "review" | "opt-out";
const tokenPattern = /^([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.(review|opt-out)\.(\d{10,13})\.([A-Za-z0-9_-]{43})$/;
const ttl = 7 * 24 * 60 * 60;

function signature(secret: string, body: string) {
  return createHmac("sha256", secret).update(`b2b-reminder:v1:${body}`).digest();
}

export function reminderToken(secret: string, id: string, purpose: Purpose, now: Date) {
  const body = `${id}.${purpose}.${Math.floor(now.getTime() / 1000) + ttl}`;
  const token = `${body}.${signature(secret, body).toString("base64url")}`;
  if (secret.length < 32 || !tokenPattern.test(token)) throw new Error("invalid-reminder-link");
  return token;
}

export function verifyReminderToken(secret: string, token: string, purpose: Purpose, now: Date) {
  const match = tokenPattern.exec(token);
  if (secret.length < 32 || !match || match[2] !== purpose) return null;
  const expires = Number(match[3]), seconds = Math.floor(now.getTime() / 1000);
  if (!Number.isFinite(seconds) || expires <= seconds || expires > seconds + ttl) return null;
  const expected = signature(secret, token.slice(0, token.lastIndexOf(".")));
  const actual = Buffer.from(match[4], "base64url");
  if (actual.length !== expected.length || actual.toString("base64url") !== match[4] ||
      !timingSafeEqual(actual, expected)) return null;
  return match[1];
}

export function sandboxConfig(env: NodeJS.ProcessEnv) {
  if (env.NODE_ENV !== "development" || env.CODESPACES !== "true" || env.B2B_REMINDER_SANDBOX !== "1" ||
      env.DATABASE_URL !== "postgresql://b2b_dev:local_dev_only@postgres:5432/b2b_dev" ||
      !env.B2B_REMINDER_SECRET || env.B2B_REMINDER_SECRET.length < 32) return null;
  try {
    const url = new URL(env.SHOPIFY_APP_URL ?? "");
    if (url.protocol !== "https:" || url.username || url.password ||
        url.pathname !== "/" || url.search || url.hash) return null;
    return { origin: url.origin, secret: env.B2B_REMINDER_SECRET };
  } catch { return null; }
}
