import { inject } from "vitest";
import request from "supertest";
import { randomUUID, randomBytes } from "node:crypto";
import { createDb } from "../apps/server/src/db";
import { createApp } from "../apps/server/src/app";
import { readConfig } from "../apps/server/src/config";
export function fixture() {
  const db = createDb(
    inject("databaseUrl"),
    process.env.TEST_DATABASE_URL ? 10 : 1,
  );
  const config = readConfig({
    NODE_ENV: "test",
    APP_ORIGIN: "http://localhost:5173",
    DATABASE_URL: inject("databaseUrl"),
    AUTH_SECRET: randomBytes(32).toString("hex"),
  });
  const server = createApp(db, config);
  const client = () => {
    const agent = request.agent(server.app);
    let csrf = "";
    let cookies = "";
    return {
      agent,
      async init() {
        csrf = (await agent.get("/api/auth/csrf")).body.csrf;
      },
      async send(
        path: string,
        body?: unknown,
        method: "post" | "delete" | "patch" = "post",
      ) {
        const result = await agent[method](`/api${path}`)
          .set("Origin", config.APP_ORIGIN)
          .set("X-CSRF-Token", csrf)
          .send(body as any);
        if (result.body.csrf) csrf = result.body.csrf;
        if (result.headers["set-cookie"])
          cookies = (result.headers["set-cookie"] as unknown as string[])
            .map((s) => s.split(";")[0])
            .join("; ");
        return result;
      },
      get: (path: string) => agent.get(`/api${path}`),
      get csrf() {
        return csrf;
      },
      get cookies() {
        return cookies;
      },
      async register() {
        await this.init();
        const username = `u_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
        const password = "A long test passphrase!";
        const response = await this.send("/auth/register", {
          username,
          password,
        });
        if (response.status !== 201)
          throw new Error(JSON.stringify(response.body));
        const signed = await this.send("/auth/login", { username, password });
        if (signed.status !== 200) throw new Error(JSON.stringify(signed.body));
        return { ...signed.body.user, password };
      },
    };
  };
  return { ...server, db, config, client };
}
