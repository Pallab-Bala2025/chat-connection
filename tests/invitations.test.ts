import { describe, it, expect, afterAll } from "vitest";
import { fixture } from "./helpers";
describe("atomic invitations", () => {
  const f = fixture();
  afterAll(() => f.db.$disconnect());
  it("sends and accepts a single conversation; sender cannot accept", async () => {
    const a = f.client();
    const b = f.client();
    await a.register();
    const ub = await b.register();
    const sent = await a.send("/invitations", { recipientId: ub.id });
    expect(sent.status).toBe(201);
    expect(
      (await a.send(`/invitations/${sent.body.invitation.id}/accept`, {}))
        .status,
    ).toBe(404);
    const accepted = await b.send(
      `/invitations/${sent.body.invitation.id}/accept`,
      {},
    );
    expect(accepted.status).toBe(200);
    expect(
      await f.db.conversationMember.count({
        where: { conversationId: accepted.body.conversation.id },
      }),
    ).toBe(2);
    expect((await a.send("/invitations", { recipientId: ub.id })).status).toBe(
      409,
    );
  });
  it("serializes simultaneous recipient acceptance and rejection", async () => {
    const a = f.client(),
      b = f.client();
    const ua = await a.register(),
      ub = await b.register();
    const sent = await a.send("/invitations", { recipientId: ub.id });
    const id = sent.body.invitation.id;
    const results = await Promise.all([
      b.send(`/invitations/${id}/accept`, {}),
      b.send(`/invitations/${id}/reject`, {}),
    ]);
    expect(
      results.filter((r) => r.status >= 200 && r.status < 300),
    ).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(1);
    const invitation = await f.db.invitation.findUniqueOrThrow({
      where: { id },
    });
    const conversations = await f.db.conversation.count({
      where: { pairKey: invitation.pairKey },
    });
    const blocks = await f.db.block.count({
      where: { blockerId: ub.id, blockedId: ua.id },
    });
    expect({ conversations, blocks }).toEqual(
      invitation.state === "ACCEPTED"
        ? { conversations: 1, blocks: 0 }
        : { conversations: 0, blocks: 1 },
    );
  });
  it("rejects duplicates and concurrent opposite-direction invitations", async () => {
    const a = f.client();
    const b = f.client();
    const ua = await a.register();
    const ub = await b.register();
    const result = await Promise.all([
      a.send("/invitations", { recipientId: ub.id }),
      b.send("/invitations", { recipientId: ua.id }),
    ]);
    expect(result.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(
      await f.db.invitation.count({
        where: { senderId: { in: [ua.id, ub.id] }, state: "PENDING" },
      }),
    ).toBe(1);
    expect((await a.send("/invitations", { recipientId: ua.id })).status).toBe(
      400,
    );
  });
});
