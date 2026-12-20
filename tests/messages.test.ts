import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { fixture } from "./helpers";
import { createIdentity, b64, encryptMessage } from "../packages/crypto/src";
import { cleanup } from "../apps/server/src/security";
describe("ciphertext relay authorization", () => {
  const f = fixture();
  afterAll(() => f.db.$disconnect());
  it("stores ciphertext only, handles retries, enforces blocks and rejects outsiders", async () => {
    const a = f.client();
    const b = f.client();
    const outsider = f.client();
    const ua = await a.register();
    const ub = await b.register();
    await outsider.register();
    const ia = await createIdentity(ua.id);
    const ib = await createIdentity(ub.id);
    const ka = (await a.send("/keys", { publicKey: b64(ia.publicKey) })).body
      .key;
    const kb = (await b.send("/keys", { publicKey: b64(ib.publicKey) })).body
      .key;
    expect(
      (
        await a.send("/keys", {
          publicKey: b64(ia.publicKey),
          privateKey: b64(ia.privateKey),
        })
      ).status,
    ).toBe(400);
    const inv = (await a.send("/invitations", { recipientId: ub.id })).body
      .invitation.id;
    const cid = (await b.send(`/invitations/${inv}/accept`, {})).body
      .conversation.id;
    const e = encryptMessage(
      ia,
      b64(ib.publicKey),
      {
        v: 1,
        id: randomUUID(),
        conversationId: cid,
        senderId: ua.id,
        recipientId: ub.id,
        senderKeyId: ka.id,
        recipientKeyId: kb.id,
      },
      "SENSITIVE_CONTENT_123",
    );
    expect((await a.send(`/conversations/${cid}/messages`, e)).status).toBe(
      201,
    );
    expect((await a.send(`/conversations/${cid}/messages`, e)).status).toBe(
      201,
    );
    expect(
      await f.db.encryptedMessage.count({ where: { conversationId: cid } }),
    ).toBe(1);
    const stored = JSON.stringify(
      await f.db.encryptedMessage.findUnique({ where: { id: e.id } }),
    );
    expect(stored).not.toContain("SENSITIVE_CONTENT_123");
    expect(stored).not.toContain(b64(ia.privateKey));
    expect((await outsider.get(`/conversations/${cid}/messages`)).status).toBe(
      404,
    );
    expect(
      (await outsider.send(`/conversations/${cid}/messages`, e)).status,
    ).toBe(403);
    expect(
      (
        await a.send(`/conversations/${cid}/messages`, {
          ...e,
          id: randomUUID(),
        })
      ).status,
    ).toBe(409);
    await b.send(`/conversations/${cid}/receipts`, {
      messageId: e.id,
      read: true,
    });
    expect(
      (
        await f.db.messageReceipt.findFirstOrThrow({
          where: { messageId: e.id },
        })
      ).readAt,
    ).toBeNull();
    const notifications = JSON.stringify((await b.get("/notifications")).body);
    expect(notifications).not.toContain("SENSITIVE_CONTENT_123");
    await b.send("/blocks", { userId: ua.id });
    expect((await a.send(`/conversations/${cid}/messages`, e)).status).toBe(
      403,
    );
    expect((await a.get(`/conversations/${cid}/messages`)).status).toBe(403);
    await f.db.encryptedMessage.update({
      where: { id: e.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await cleanup(f.db);
    expect(
      await f.db.encryptedMessage.findUnique({ where: { id: e.id } }),
    ).toBeNull();
    expect(
      await f.db.messageReceipt.count({ where: { messageId: e.id } }),
    ).toBe(0);
  });
  it("requires explicit authenticated identity replacement", async () => {
    const a = f.client();
    const ua = await a.register();
    const first = await createIdentity(ua.id);
    const second = await createIdentity(ua.id);
    await a.send("/keys", { publicKey: b64(first.publicKey) });
    expect(
      (await a.send("/keys", { publicKey: b64(second.publicKey) })).status,
    ).toBe(409);
    expect(
      (
        await a.send("/keys", {
          publicKey: b64(second.publicKey),
          replace: true,
          password: ua.password,
        })
      ).status,
    ).toBe(200);
    expect(
      await f.db.publicKey.count({ where: { userId: ua.id, revokedAt: null } }),
    ).toBe(1);
  });
});
