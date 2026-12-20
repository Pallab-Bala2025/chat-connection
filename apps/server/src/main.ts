import "dotenv/config";
import { readConfig } from "./config";
import { createDb } from "./db";
import { createApp } from "./app";
import { cleanup } from "./security";

const config = readConfig(process.env);
const db = createDb(config.DATABASE_URL, config.DB_POOL_SIZE);
await db.$connect();
const { http, realtime } = createApp(db, config);
let cleaning = false;
async function maintain() {
  if (cleaning) return;
  cleaning = true;
  try {
    await cleanup(db);
  } catch {
    console.error('{"event":"retention_retry"}');
  } finally {
    cleaning = false;
  }
}
void maintain();
const maintenance = setInterval(() => void maintain(), 60_000);
const events = setInterval(() => {
  void realtime.flush().catch(() => console.error('{"event":"outbox_retry"}'));
}, 500);
http.listen(
  config.PORT,
  config.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1",
  () => console.info(`Haven API listening on port ${config.PORT}`),
);
async function shutdown() {
  clearInterval(events);
  clearInterval(maintenance);
  realtime.io.close();
  http.close();
  await db.$disconnect();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
