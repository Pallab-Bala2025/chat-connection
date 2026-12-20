import { afterAll, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import request from "supertest";
import { fixture } from "./helpers";
import { accountAttempt, cleanup } from "../apps/server/src/security";
import { createApp } from "../apps/server/src/app";
import { readConfig } from "../apps/server/src/config";

describe("deployment and privacy safeguards", () => {
  const f = fixture();
  afterAll(() => f.db.$disconnect());
  it("persists account limits without storing account identifiers", async () => {
    const identifier = `limit-${crypto.randomUUID()}@example.com`;
    const outcomes = await Promise.all(
      Array.from({ length: 7 }, () =>
        accountAttempt(f.db, f.config, "test", identifier, 5),
      ),
    );
    expect(outcomes.filter(Boolean)).toHaveLength(5);
    const rows = await f.db.authThrottle.findMany();
    expect(JSON.stringify(rows)).not.toContain(identifier);
    expect(rows.every((row) => /^[a-f0-9]{64}$/.test(row.key))).toBe(true);
  });
  it("sets secure production cookies, restrictive headers and no development mailbox", async () => {
    const config = readConfig({
      NODE_ENV: "production",
      APP_ORIGIN: "https://haven.example.org",
      DATABASE_URL: f.config.DATABASE_URL,
      AUTH_SECRET: f.config.AUTH_SECRET,
    });
    const server = createApp(f.db, config);
    const response = await request(server.app).get("/api/auth/csrf");
    expect(response.status).toBe(200);
    const cookie = String(response.headers["set-cookie"]);
    expect(cookie).toContain("__Host-haven_csrf=");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(response.headers["content-security-policy"]).toContain(
      "frame-ancestors 'none'",
    );
    expect(response.headers["content-security-policy"]).not.toContain(
      "'unsafe-inline'",
    );
    expect(response.headers["permissions-policy"]).toContain(
      "camera=(), microphone=(), geolocation=()",
    );
    expect(response.headers["cache-control"]).toBe("no-store");
    expect((await request(server.app).get("/api/dev/mailbox")).status).toBe(
      404,
    );
    expect(
      (await request(server.app).get("/api/auth/mail-status")).status,
    ).toBe(404);
    server.realtime.io.close();
  });
  it("requires reauthentication for account deletion, removes conversations and revokes sessions", async () => {
    const a = f.client(),
      b = f.client();
    const ua = await a.register(),
      ub = await b.register();
    const invite = await a.send("/invitations", { recipientId: ub.id });
    const accepted = await b.send(
      `/invitations/${invite.body.invitation.id}/accept`,
      {},
    );
    expect(accepted.status).toBe(200);
    expect(
      (
        await a.send(
          "/auth/account",
          { username: ua.username, password: "wrong" },
          "delete",
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await a.send(
          "/auth/account",
          { username: ua.username, password: ua.password },
          "delete",
        )
      ).status,
    ).toBe(204);
    expect((await a.get("/auth/me")).status).toBe(401);
    expect(await f.db.user.findUnique({ where: { id: ua.id } })).toBeNull();
    expect((await b.get("/conversations")).body.conversations).toEqual([]);
  });
  it("purges expired metadata while leaving permanent blocks intact", async () => {
    const a = f.client(),
      b = f.client();
    const ua = await a.register(),
      ub = await b.register();
    await a.send("/blocks", { userId: ub.id });
    const old = new Date(Date.now() - 31 * 86400_000);
    const n = await f.db.notification.create({
      data: { userId: ua.id, type: "MESSAGE", createdAt: old },
    });
    const room = await f.db.discoveryRoom.create({
      data: { ownerId: ua.id, codeHash: crypto.randomUUID(), expiresAt: old },
    });
    await cleanup(f.db);
    expect(
      await f.db.notification.findUnique({ where: { id: n.id } }),
    ).toBeNull();
    expect(
      await f.db.discoveryRoom.findUnique({ where: { id: room.id } }),
    ).toBeNull();
    expect(
      await f.db.block.count({ where: { blockerId: ua.id, blockedId: ub.id } }),
    ).toBe(1);
  });
  it("has no prohibited browser APIs, uploads or third-party scripts in application source", () => {
    function source(path: string): string {
      return readdirSync(path, { withFileTypes: true })
        .map((entry) =>
          entry.isDirectory()
            ? source(join(path, entry.name))
            : /\.(tsx?|html)$/.test(entry.name)
              ? readFileSync(join(path, entry.name), "utf8")
              : "",
        )
        .join("\n");
    }
    const code = source("apps/web");
    expect(code).not.toMatch(
      /getUserMedia|getDisplayMedia|enumerateDevices|navigator\.(geolocation|clipboard|contacts|bluetooth)|show(OpenFile|SaveFile|Directory)Picker|type=["']file["']|<script[^>]*src=["']https?:/,
    );
  });
});
