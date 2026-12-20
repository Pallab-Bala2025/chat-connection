import "dotenv/config";
import { startDatabase } from "./database";
import { createApp } from "../apps/server/src/app";
import { createDb } from "../apps/server/src/db";
import { readConfig } from "../apps/server/src/config";
import { createServer } from "vite";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { readFile, writeFile, mkdir } from "node:fs/promises";

const testing = process.argv.includes("--browser-test");
const port = testing ? 3002 : 3001;
const webPort = testing ? 5174 : 5173;
const database = await startDatabase(testing);
await mkdir(".local", { recursive: true });
let authSecret: string;
try {
  authSecret = await readFile(".local/auth-secret", "utf8");
} catch {
  authSecret = randomBytes(32).toString("hex");
  await writeFile(".local/auth-secret", authSecret, { mode: 0o600 });
}
const config = readConfig({
  NODE_ENV: testing ? "test" : "development",
  PORT: String(port),
  APP_ORIGIN: `http://127.0.0.1:${webPort}`,
  DATABASE_URL: database.url,
  AUTH_SECRET: authSecret,
  DB_POOL_SIZE:
    process.env.HAVEN_NATIVE_PG === "1" ||
    (testing && process.env.TEST_DATABASE_URL)
      ? "10"
      : "1",
});
const db = createDb(database.url, config.DB_POOL_SIZE);
const { http, realtime } = createApp(db, config);
await new Promise<void>((r) => http.listen(port, "127.0.0.1", r));
const vite = await createServer({
  configFile: resolve("apps/web/vite.config.ts"),
  server: {
    host: "127.0.0.1",
    port: webPort,
    strictPort: true,
    proxy: {
      "/api": `http://127.0.0.1:${port}`,
      "/socket.io": { target: `http://127.0.0.1:${port}`, ws: true },
    },
  },
});
await vite.listen();
const timer = setInterval(() => {
  void realtime.flush().catch(() => {});
}, 300);
console.info(`Haven local development: http://127.0.0.1:${webPort}`);
console.info("Sign in with your username and password. Email is not required.");
async function stop() {
  clearInterval(timer);
  await vite.close();
  await new Promise<void>((r) => realtime.io.close(() => r()));
  await db.$disconnect();
  await database.stop();
  process.exit(0);
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
