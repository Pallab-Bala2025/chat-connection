import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { fixture } from "./helpers";
import { readConfig } from "../apps/server/src/config";

describe("username authentication and sessions", () => {
  const f = fixture();
  afterAll(() => f.db.$disconnect());
  it("registers without email, signs in, lists sessions and revokes access", async () => {
    const c = f.client();
    const user = await c.register();
    expect((await c.get("/auth/me")).body.user.id).toBe(user.id);
    const stored = await f.db.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(stored.email).toBeNull();
    expect(stored.verifiedAt).toBeNull();
    expect(stored.displayName).toBe(user.username);
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await f.db.authToken.count({ where: { userId: user.id } })).toBe(0);
    const sessions = await c.get("/auth/sessions");
    expect(sessions.body.sessions).toHaveLength(1);
    expect(JSON.stringify(sessions.body)).not.toMatch(
      /tokenHash|csrfHash|passwordHash/,
    );
    expect(
      (
        await c.send(
          `/auth/sessions/${sessions.body.current}`,
          undefined,
          "delete",
        )
      ).status,
    ).toBe(204);
    expect((await c.get("/auth/me")).status).toBe(401);
  });
  it("normalizes usernames, rejects duplicates, and never replaces an existing password", async () => {
    const c = f.client();
    const user = await c.register();
    expect(
      (
        await c.send("/auth/register", {
          username: user.username.toUpperCase(),
          password: "A different registration password",
        })
      ).status,
    ).toBe(409);
    const other = f.client();
    await other.init();
    expect(
      (
        await other.send("/auth/login", {
          username: "  " + user.username.toUpperCase() + "  ",
          password: user.password,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await other.send("/auth/login", {
          username: user.username,
          password: "A different registration password",
        })
      ).status,
    ).toBe(401);
  });
  it("allows existing accounts with pending email verification to use their original password", async () => {
    const c = f.client();
    const user = await c.register();
    await f.db.user.update({
      where: { id: user.id },
      data: {
        email: user.username + "@example.com",
        verifiedAt: null,
        displayName: "Existing name",
      },
    });
    const other = f.client();
    await other.init();
    const signed = await other.send("/auth/login", {
      username: user.username,
      password: user.password,
    });
    expect(signed.status).toBe(200);
    expect(signed.body.user.displayName).toBe("Existing name");
    expect((await other.get("/auth/me")).status).toBe(200);
  });
  it("rejects bad credentials, foreign origins, missing CSRF and email-only login", async () => {
    const c = f.client();
    const user = await c.register();
    const unknown = await c.send("/auth/login", {
      username: "missing_" + randomUUID().slice(0, 8),
      password: user.password,
    });
    const wrong = await c.send("/auth/login", {
      username: user.username,
      password: "wrong",
    });
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
    expect(
      (
        await c.send("/auth/login", {
          email: user.username + "@example.com",
          password: user.password,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await c.agent
          .post("/api/auth/login")
          .set("Origin", "https://evil.example")
          .set("X-CSRF-Token", c.csrf)
          .send({ username: user.username, password: user.password })
      ).status,
    ).toBe(403);
    expect(
      (
        await c.agent
          .post("/api/auth/login")
          .set("Origin", f.config.APP_ORIGIN)
          .send({ username: user.username, password: user.password })
      ).status,
    ).toBe(403);
  });
  it("shares the login attempt budget across username casing and sessions", async () => {
    const c = f.client();
    const user = await c.register();
    for (let i = 0; i < 9; i++) {
      expect(
        (
          await c.send("/auth/login", {
            username: user.username.toUpperCase(),
            password: "wrong",
          })
        ).status,
      ).toBe(401);
    }
    const other = f.client();
    await other.init();
    expect(
      (
        await other.send("/auth/login", {
          username: user.username,
          password: user.password,
        })
      ).status,
    ).toBe(429);
  });
  it("retires email verification and password reset endpoints", async () => {
    const c = f.client();
    const user = await c.register();
    for (const path of [
      "/auth/verify",
      "/auth/request-verification",
      "/auth/request-link",
      "/auth/reset",
    ]) {
      expect(
        (
          await c.send(path, {
            email: user.username + "@example.com",
            code: "123456",
            token: "a".repeat(64),
            password: "A replacement password",
          })
        ).status,
      ).toBe(404);
    }
    expect((await c.get("/dev/mailbox")).status).toBe(404);
    expect((await c.get("/auth/mail-status")).status).toBe(404);
  });
  it("rejects invalid names, short passwords and extra email fields", async () => {
    const c = f.client();
    await c.init();
    for (const input of [
      { username: "has spaces", password: "A sufficiently long password" },
      { username: "ab", password: "A sufficiently long password" },
      { username: "valid_name", password: "short" },
      {
        username: "valid_name",
        password: "A sufficiently long password",
        email: "person@example.com",
      },
    ])
      expect((await c.send("/auth/register", input)).status).toBe(400);
  });
  it("does not permit revocation of another user session", async () => {
    const a = f.client(),
      b = f.client();
    await a.register();
    await b.register();
    const id = (await b.get("/auth/sessions")).body.current;
    await a.send(`/auth/sessions/${id}`, undefined, "delete");
    expect((await b.get("/auth/me")).status).toBe(200);
  });
  it("requires HTTPS in production but no SMTP credentials", () => {
    const env = {
      NODE_ENV: "production",
      APP_ORIGIN: "https://haven.example.org",
      DATABASE_URL: f.config.DATABASE_URL,
      AUTH_SECRET: f.config.AUTH_SECRET,
    };
    expect(() => readConfig(env)).not.toThrow();
    expect(
      readConfig({
        ...env,
        APP_ORIGIN: "",
        RENDER_EXTERNAL_URL: "https://chat-preview.onrender.com",
      }).APP_ORIGIN,
    ).toBe("https://chat-preview.onrender.com");
    expect(
      readConfig({
        ...env,
        RENDER_EXTERNAL_URL: "https://chat-preview.onrender.com",
      }).APP_ORIGIN,
    ).toBe(env.APP_ORIGIN);
    expect(() =>
      readConfig({
        ...env,
        APP_ORIGIN: "",
        RENDER_EXTERNAL_URL: "http://chat-preview.onrender.com",
      }),
    ).toThrow("HTTPS");
    expect(() =>
      readConfig({ ...env, APP_ORIGIN: "http://haven.example.org" }),
    ).toThrow("HTTPS");
  });
});
