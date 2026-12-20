import { createHmac } from "node:crypto";
import type { DB } from "./db";
import type { Config } from "./config";

// Database-backed account limits survive restarts and apply across source IPs.
// HMAC avoids storing account identifiers in throttle records, including unknown accounts.
export async function accountAttempt(
  db: DB,
  config: Config,
  category: string,
  identifier: string,
  limit: number,
) {
  const key = createHmac("sha256", config.AUTH_SECRET)
    .update(`${category}:${identifier}`)
    .digest("hex");
  const rows = await db.$queryRaw<{ attempts: number }[]>`
    INSERT INTO auth_throttles (key, attempts, "resetsAt") VALUES (${key}, 1, NOW() + INTERVAL '15 minutes')
    ON CONFLICT (key) DO UPDATE SET
      attempts = CASE WHEN auth_throttles."resetsAt" <= NOW() THEN 1 ELSE LEAST(auth_throttles.attempts + 1, ${limit + 1}) END,
      "resetsAt" = CASE WHEN auth_throttles."resetsAt" <= NOW() THEN NOW() + INTERVAL '15 minutes' ELSE auth_throttles."resetsAt" END
    RETURNING attempts`;
  return rows[0].attempts <= limit;
}

export function audit(
  event:
    "signed_in" | "password_reset" | "sessions_revoked" | "account_deleted",
  userId: string,
) {
  console.info(JSON.stringify({ event, userId, at: new Date().toISOString() }));
}

export async function cleanup(db: DB, now = new Date()) {
  await db.$transaction([
    db.encryptedMessage.deleteMany({ where: { expiresAt: { lte: now } } }),
    db.notification.deleteMany({
      where: { createdAt: { lt: new Date(+now - 30 * 86400_000) } },
    }),
    db.authToken.deleteMany({ where: { expiresAt: { lte: now } } }),
    db.userSession.deleteMany({ where: { expiresAt: { lte: now } } }),
    db.discoveryRoom.deleteMany({ where: { expiresAt: { lte: now } } }),
    db.roomMember.deleteMany({ where: { expiresAt: { lte: now } } }),
    db.authThrottle.deleteMany({ where: { resetsAt: { lte: now } } }),
  ]);
}
