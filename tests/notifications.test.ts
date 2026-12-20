import { describe, it, expect, afterAll } from "vitest";
import { fixture } from "./helpers";
describe("durable private notifications", () => {
  const f = fixture();
  afterAll(() => {
    f.realtime.io.close();
    return f.db.$disconnect();
  });
  it("records invitations and acceptance and enforces notification ownership", async () => {
    const a = f.client();
    const b = f.client();
    await a.register();
    const ub = await b.register();
    const id = (await a.send("/invitations", { recipientId: ub.id })).body
      .invitation.id;
    const received = await b.get("/notifications");
    expect(received.body.unread).toBe(1);
    expect(received.body.notifications[0].type).toBe("INVITATION");
    await a.send("/notifications/read", {
      id: received.body.notifications[0].id,
    });
    expect((await b.get("/notifications")).body.unread).toBe(1);
    await b.send("/notifications/read", {});
    expect((await b.get("/notifications")).body.unread).toBe(0);
    await b.send(`/invitations/${id}/accept`, {});
    expect((await a.get("/notifications")).body.notifications[0].type).toBe(
      "ACCEPTED",
    );
  });
  it("respects preferences and hides unblocking by default", async () => {
    const a = f.client();
    const b = f.client();
    const ua = await a.register();
    const ub = await b.register();
    await b.send(
      "/settings",
      { notifications: { invitations: false } },
      "patch",
    );
    const id = (await a.send("/invitations", { recipientId: ub.id })).body
      .invitation.id;
    expect((await b.get("/notifications")).body.unread).toBe(0);
    await b.send(`/invitations/${id}/reject`, {});
    await b.send(`/blocks/${ua.id}`, undefined, "delete");
    expect(
      (await a.get("/notifications")).body.notifications.map(
        (n: any) => n.type,
      ),
    ).toEqual(["DECLINED"]);
    const payloads = await f.db.outboxEvent.findMany();
    expect(JSON.stringify(payloads)).not.toMatch(
      /password|privateKey|ciphertext|plaintext/,
    );
  });
});
