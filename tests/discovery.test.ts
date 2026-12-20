import { describe, it, expect, afterAll } from "vitest";
import { fixture } from "./helpers";
describe("permission-free room discovery", () => {
  const f = fixture();
  afterAll(() => f.db.$disconnect());
  it("requires room membership and filters blocked or hidden users", async () => {
    const a = f.client();
    const b = f.client();
    const c = f.client();
    const ua = await a.register();
    const ub = await b.register();
    await c.register();
    const created = await a.send("/discovery/rooms", {});
    expect(created.status).toBe(201);
    expect(created.body.users).toEqual([]);
    const room = created.body.room;
    expect((await c.get(`/discovery/rooms/${room.id}`)).status).toBe(404);
    const joined = await b.send("/discovery/rooms", { code: room.code });
    expect(joined.body.users.map((u: any) => u.id)).toEqual([ua.id]);
    expect(JSON.stringify(joined.body)).not.toMatch(
      /email|latitude|longitude|distance/,
    );
    const stored = await f.db.discoveryRoom.findUniqueOrThrow({
      where: { id: room.id },
    });
    expect(stored.codeHash).not.toContain(room.code.replaceAll("-", ""));
    await a.send("/blocks", { userId: ub.id });
    expect((await b.get(`/discovery/rooms/${room.id}`)).body.users).toEqual([]);
    await a.send("/settings", { privacy: { discoverable: false } }, "patch");
    expect((await a.get(`/discovery/rooms/${room.id}`)).status).toBe(404);
    await f.db.discoveryRoom.update({
      where: { id: room.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await c.send("/discovery/rooms", { code: room.code })).status).toBe(
      404,
    );
  });
});
