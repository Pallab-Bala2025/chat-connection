import "fake-indexeddb/auto";
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import {
  createIdentity,
  b64,
  encryptMessage,
  decryptMessage,
  wrapVault,
} from "../packages/crypto/src";
import { localStore } from "../packages/crypto/src/storage";
import { openDB } from "idb";
describe("encrypted IndexedDB history", () => {
  it("survives reopening, prevents replays and preserves local deletion", async () => {
    const a = await createIdentity(randomUUID());
    const b = await createIdentity(randomUUID());
    const cid = randomUUID();
    const e = encryptMessage(
      a,
      b64(b.publicKey),
      {
        v: 1,
        id: randomUUID(),
        conversationId: cid,
        senderId: a.userId,
        recipientId: b.userId,
        senderKeyId: randomUUID(),
        recipientKeyId: randomUUID(),
      },
      "LOCAL_ONLY_SECRET",
    );
    const content = decryptMessage(a, b64(b.publicKey), e);
    let store = localStore(a.userId);
    await store.saveVault(
      await wrapVault(a, "A separate local vault passphrase"),
    );
    expect(await store.saveMessage(a, e, content, "sent")).toBe(true);
    expect(await store.saveMessage(a, e, content, "sent")).toBe(false);
    await store.close();
    store = localStore(a.userId);
    expect((await store.history(a, cid))[0].content.text).toBe(
      "LOCAL_ONLY_SECRET",
    );
    const rawDb = await openDB(`haven-v1:${a.userId}`, 1);
    expect(JSON.stringify(await rawDb.getAll("messages"))).not.toContain(
      "LOCAL_ONLY_SECRET",
    );
    expect(JSON.stringify(await rawDb.getAll("vault"))).not.toContain(
      b64(a.privateKey),
    );
    rawDb.close();
    await store.removeMessage(e.id);
    expect(await store.saveMessage(a, e, content, "sent")).toBe(false);
    expect(await store.history(a, cid)).toHaveLength(0);
    await store.clearConversation(cid);
    await store.hideConversation(cid);
    expect(await store.isHidden(cid)).toBe(true);
    await store.restoreConversationList();
    expect(await store.isHidden(cid)).toBe(false);
    expect(await store.saveMessage(a, e, content, "sent")).toBe(false);
    await store.eraseDeviceData();
    expect(await store.getVault()).toBeUndefined();
    await store.close();
  });
});
