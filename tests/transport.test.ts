import { afterAll, describe, expect, it } from "vitest";
import { fixture } from "./helpers";
import { authorizeSignal } from "../apps/server/src/transport";
import { createIdentity, b64 } from "../packages/crypto/src";
describe("peer signalling authorization", () => {
  const f = fixture();
  afterAll(() => f.db.$disconnect());
  it("requires both opt-ins, accepted membership, active identities and no block", async () => {
    const a = f.client(),
      b = f.client(),
      outsider = f.client();
    const ua = await a.register(),
      ub = await b.register(),
      uc = await outsider.register();
    const ka = (
      await a.send("/keys", {
        publicKey: b64((await createIdentity(ua.id)).publicKey),
      })
    ).body.key;
    const kb = (
      await b.send("/keys", {
        publicKey: b64((await createIdentity(ub.id)).publicKey),
      })
    ).body.key;
    const inv = (await a.send("/invitations", { recipientId: ub.id })).body
      .invitation;
    const c = (await b.send(`/invitations/${inv.id}/accept`, {})).body
      .conversation;
    const signal = {
      conversationId: c.id,
      senderKeyId: ka.id,
      recipientKeyId: kb.id,
      description: { type: "offer" as const, sdp: "test signalling data" },
    };
    await expect(
      f.db.$transaction((tx) => authorizeSignal(tx, signal, ua.id)),
    ).rejects.toThrow("enable");
    await a.send("/settings", { privacy: { directConnection: true } }, "patch");
    await b.send("/settings", { privacy: { directConnection: true } }, "patch");
    expect(
      await f.db.$transaction((tx) => authorizeSignal(tx, signal, ua.id)),
    ).toBe(ub.id);
    await expect(
      f.db.$transaction((tx) => authorizeSignal(tx, signal, uc.id)),
    ).rejects.toThrow("unavailable");
    await b.send("/blocks", { userId: ua.id });
    await expect(
      f.db.$transaction((tx) => authorizeSignal(tx, signal, ua.id)),
    ).rejects.toThrow("unavailable");
  });
});
