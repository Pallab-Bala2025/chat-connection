import { describe, it, expect, afterAll } from "vitest";
import { fixture } from "./helpers";
describe("permanent rejection blocks", () => {
  const f = fixture();
  afterAll(() => f.db.$disconnect());
  it("persists across login, denies direct requests and allows a fresh invitation only after recipient unblock", async () => {
    const a = f.client();
    const b = f.client();
    const ua = await a.register();
    const ub = await b.register();
    const id = (await a.send("/invitations", { recipientId: ub.id })).body
      .invitation.id;
    expect((await b.send(`/invitations/${id}/reject`, {})).status).toBe(204);
    expect((await a.send("/invitations", { recipientId: ub.id })).status).toBe(
      403,
    );
    const newSession = f.client();
    await newSession.init();
    await newSession.send("/auth/login", {
      username: ua.username,
      password: ua.password,
    });
    expect(
      (await newSession.send("/invitations", { recipientId: ub.id })).status,
    ).toBe(403);
    await a.send(`/blocks/${ub.id}`, undefined, "delete");
    expect((await a.send("/invitations", { recipientId: ub.id })).status).toBe(
      403,
    );
    expect((await b.send(`/invitations/${id}/accept`, {})).status).toBe(409);
    await b.send(`/blocks/${ua.id}`, undefined, "delete");
    expect(
      (await f.db.invitation.findUniqueOrThrow({ where: { id } })).state,
    ).toBe("UNBLOCKED");
    const again = await a.send("/invitations", { recipientId: ub.id });
    expect(again.status).toBe(201);
    expect(again.body.invitation.id).not.toBe(id);
  });
  it("unblocking cannot remove a reciprocal block", async () => {
    const a = f.client();
    const b = f.client();
    const ua = await a.register();
    const ub = await b.register();
    await a.send("/blocks", { userId: ub.id });
    await b.send("/blocks", { userId: ua.id });
    await b.send(`/blocks/${ua.id}`, undefined, "delete");
    expect((await b.send("/invitations", { recipientId: ua.id })).status).toBe(
      403,
    );
    expect((await b.get("/blocks")).body.blocks).toHaveLength(0);
    expect((await a.get("/blocks")).body.blocks).toHaveLength(1);
  });
});
