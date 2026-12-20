import EmbeddedPostgres from "embedded-postgres";
import {
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  access,
  unlink,
  readdir,
} from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
export async function startDatabase(test = false) {
  if (test && process.env.TEST_DATABASE_URL) {
    const url = process.env.TEST_DATABASE_URL;
    if (!new URL(url).pathname.includes("test"))
      throw new Error("TEST_DATABASE_URL must name a dedicated test database");
    await exec(
      process.execPath,
      [resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"],
      { env: { ...process.env, DATABASE_URL: url } },
    );
    return { url, stop: async () => {} };
  }
  if (process.env.HAVEN_NATIVE_PG === "1") return startNativeDatabase(test);
  await mkdir(resolve(".local"), { recursive: true });
  const db = await PGlite.create(test ? undefined : resolve(".local/pglite"));
  await db.exec(
    "CREATE TABLE IF NOT EXISTS haven_local_migrations (name TEXT PRIMARY KEY)",
  );
  for (const name of (await readdir("prisma/migrations")).sort()) {
    if (name.endsWith(".toml")) continue;
    const existing = await db.query(
      "SELECT name FROM haven_local_migrations WHERE name=$1",
      [name],
    );
    if (existing.rows.length) continue;
    const sql = await readFile(
      resolve("prisma/migrations", name, "migration.sql"),
      "utf8",
    );
    await db.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query("INSERT INTO haven_local_migrations (name) VALUES ($1)", [
        name,
      ]);
    });
  }
  const port = test ? 55433 : 55432;
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port });
  await server.start();
  return {
    url: `postgresql://postgres@127.0.0.1:${port}/postgres`,
    stop: async () => {
      await server.stop();
      await db.close();
    },
  };
}

async function startNativeDatabase(test = false) {
  const root = resolve(test ? ".test-db" : ".local");
  await mkdir(root, { recursive: true });
  const directory = test ? await mkdtemp(resolve(root, "run-")) : root;
  const configFile = resolve(directory, "database.json");
  let credentials: { password: string; port: number };
  try {
    credentials = JSON.parse(await readFile(configFile, "utf8"));
  } catch {
    credentials = {
      password: randomBytes(32).toString("hex"),
      port: test ? 55433 : 55432,
    };
    await writeFile(configFile, JSON.stringify(credentials), { mode: 0o600 });
  }
  const databaseDir = resolve(directory, "postgres");
  const pg = new EmbeddedPostgres({
    databaseDir,
    user: "haven",
    password: credentials.password,
    port: credentials.port,
    persistent: true,
    authMethod: "scram-sha-256",
    postgresFlags: ["-h", "127.0.0.1"],
    onLog: () => {},
    onError: () => {},
  });
  let initialized = true;
  try {
    await access(resolve(databaseDir, "PG_VERSION"));
  } catch {
    initialized = false;
  }
  let stop = () => pg.stop();
  if (process.platform === "win32") {
    // pg_ctl uses PostgreSQL's restricted process launcher on Windows.
    // Directly starting postgres under an elevated host token is rejected by PostgreSQL.
    const require = createRequire(
      createRequire(import.meta.url).resolve("embedded-postgres"),
    );
    const binaries = await import(
      pathToFileURL(require.resolve("@embedded-postgres/windows-x64")).href
    );
    const ctl = resolve(dirname(binaries.postgres), "pg_ctl.exe");
    const pwFile = resolve(directory, "init-password");
    if (!initialized) {
      await writeFile(pwFile, credentials.password, { mode: 0o600 });
      try {
        await exec(
          ctl,
          [
            "initdb",
            "-D",
            databaseDir,
            "-o",
            `--auth=scram-sha-256 --username=haven --encoding=UTF8 --locale=C --pwfile="${pwFile}"`,
          ],
          { windowsHide: true },
        );
      } finally {
        await unlink(pwFile);
      }
    }
    await exec(
      ctl,
      [
        "start",
        "-D",
        databaseDir,
        "-l",
        resolve(directory, "postgres.log"),
        "-o",
        `-h 127.0.0.1 -p ${credentials.port}`,
        "-w",
      ],
      { windowsHide: true },
    );
    stop = async () => {
      await exec(ctl, ["stop", "-D", databaseDir, "-m", "fast", "-w"], {
        windowsHide: true,
      });
    };
  } else {
    if (!initialized) await pg.initialise();
    await pg.start();
  }
  const database = test ? "haven_test" : "haven";
  if (!initialized) {
    const client = new Client({
      host: "127.0.0.1",
      port: credentials.port,
      user: "haven",
      password: credentials.password,
      database: "postgres",
    });
    await client.connect();
    try {
      await client.query(`CREATE DATABASE ${database}`);
    } finally {
      await client.end();
    }
  }
  const url = `postgresql://haven:${credentials.password}@127.0.0.1:${credentials.port}/${database}`;
  try {
    await exec(
      process.execPath,
      [resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"],
      { env: { ...process.env, DATABASE_URL: url }, maxBuffer: 2_000_000 },
    );
  } catch (error) {
    await stop();
    throw error;
  }
  return { url, stop };
}
