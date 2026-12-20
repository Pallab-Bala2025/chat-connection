import { describe, it, expect, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import {
  createIdentity,
  destroyIdentity,
  b64,
  encryptMessage,
  decryptMessage,
  wrapVault,
  unwrapVault,
  fingerprint,
  safetyNumber,
  sealLocal,
  openLocal,
  type Identity,
} from "../packages/crypto/src";
describe("established encryption library integration", () => {
  let a: Identity, b: Identity, outsider: Identity;
  beforeAll(async () => {
    a = await createIdentity(randomUUID());
    b = await createIdentity(randomUUID());
    outsider = await createIdentity(randomUUID());
  });
  const context = () => ({
    v: 1 as const,
    id: randomUUID(),
    conversationId: randomUUID(),
    senderId: a.userId,
    recipientId: b.userId,
    senderKeyId: randomUUID(),
    recipientKeyId: randomUUID(),
  });
  it("decrypts for both participants and rejects another private key", () => {
    const envelope = encryptMessage(
      a,
      b64(b.publicKey),
      context(),
      "A private hello",
    );
    expect(decryptMessage(b, b64(a.publicKey), envelope).text).toBe(
      "A private hello",
    );
    expect(decryptMessage(a, b64(b.publicKey), envelope).text).toBe(
      "A private hello",
    );
    expect(() =>
      decryptMessage(
        { ...outsider, userId: b.userId },
        b64(a.publicKey),
        envelope,
      ),
    ).toThrow();
    expect(JSON.stringify(envelope)).not.toContain("A private hello");
    expect(JSON.stringify(envelope)).not.toContain(b64(a.privateKey));
  });
  it("rejects ciphertext tampering and context substitution", () => {
    const e = encryptMessage(a, b64(b.publicKey), context(), "Do not alter");
    const c = Buffer.from(e.ciphertext, "base64");
    c[0] ^= 1;
    expect(() =>
      decryptMessage(b, b64(a.publicKey), {
        ...e,
        ciphertext: c.toString("base64"),
      }),
    ).toThrow();
    expect(() =>
      decryptMessage(b, b64(a.publicKey), {
        ...e,
        conversationId: randomUUID(),
      }),
    ).toThrow("context");
  });
  it("uses distinct nonces for repeated plaintext", () => {
    const x = encryptMessage(a, b64(b.publicKey), context(), "same");
    const y = encryptMessage(a, b64(b.publicKey), context(), "same");
    expect(x.nonce).not.toBe(y.nonce);
    expect(x.ciphertext).not.toBe(y.ciphertext);
  });
  it("wraps private keys with a separate passphrase and authenticates vault ownership", async () => {
    const phrase = "a separate long vault passphrase";
    const wrapped = await wrapVault(a, phrase);
    expect(JSON.stringify(wrapped)).not.toContain(b64(a.privateKey));
    expect(b64((await unwrapVault(a.userId, phrase, wrapped)).privateKey)).toBe(
      b64(a.privateKey),
    );
    await expect(
      unwrapVault(a.userId, "a different passphrase", wrapped),
    ).rejects.toThrow("unlock");
    await expect(unwrapVault(b.userId, phrase, wrapped)).rejects.toThrow(
      "unlock",
    );
  });
  it("fingerprints detect replacement and paired numbers agree on both ends", () => {
    expect(fingerprint(a.userId, b64(a.publicKey))).not.toBe(
      fingerprint(a.userId, b64(b.publicKey)),
    );
    const x = { id: a.userId, publicKey: b64(a.publicKey) };
    const y = { id: b.userId, publicKey: b64(b.publicKey) };
    expect(safetyNumber(x, y)).toBe(safetyNumber(y, x));
  });
  it("authenticates local storage context", () => {
    const record = sealLocal(a, "message:1", { text: "local secret" });
    expect(JSON.stringify(record)).not.toContain("local secret");
    expect(openLocal(a, "message:1", record)).toEqual({ text: "local secret" });
    expect(() => openLocal(a, "message:2", record)).toThrow();
  });
  it("refuses delayed operations using an identity that has been locked", async () => {
    const locked = await createIdentity(randomUUID());
    const record = sealLocal(locked, "before-lock", { text: "local" });
    destroyIdentity(locked);
    expect(locked.privateKey.every((byte) => byte === 0)).toBe(true);
    expect(locked.storageKey.every((byte) => byte === 0)).toBe(true);
    expect(() => sealLocal(locked, "after-lock", {})).toThrow("locked");
    expect(() => openLocal(locked, "before-lock", record)).toThrow("locked");
    await expect(
      wrapVault(locked, "A separate vault passphrase"),
    ).rejects.toThrow("locked");
  });
});
