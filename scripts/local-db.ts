import { startDatabase } from "./database";
import { access, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
const db = await startDatabase();
try {
  await access(".env");
} catch {
  await writeFile(
    ".env",
    `NODE_ENV=development\nPORT=3001\nAPP_ORIGIN=http://localhost:5173\nDATABASE_URL=${db.url}\nAUTH_SECRET=${randomBytes(32).toString("hex")}\nMAIL_MODE=development\nTRUST_PROXY=0\n`,
    { mode: 0o600 },
  );
}
console.info(
  "Local PostgreSQL ready on 127.0.0.1:55432. Local configuration is in the ignored .env file.",
);
const keepAlive = setInterval(() => {}, 60_000);
async function stop() {
  clearInterval(keepAlive);
  await db.stop();
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
