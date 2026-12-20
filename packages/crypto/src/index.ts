import sodium from "libsodium-wrappers-sumo";
import { z } from "zod";
import {
  envelopeSchema,
  messageContentSchema,
  type Envelope,
  type Context,
} from "../../contracts/src/messages";

export type Identity = {
  userId: string;
  publicKey: Uint8Array;
  privateKey: Uint8Array;
  storageKey: Uint8Array;
};
export const ready = () => sodium.ready;
const lockedIdentities = new WeakSet<Identity>();
function requireUnlocked(identity: Identity) {
  if (lockedIdentities.has(identity)) throw new Error("Vault is locked");
}
export const b64 = (value: Uint8Array) =>
  sodium.to_base64(value, sodium.base64_variants.ORIGINAL);
export function unb64(value: string, length?: number) {
  const bytes = sodium.from_base64(value, sodium.base64_variants.ORIGINAL);
  if (length !== undefined && bytes.length !== length)
    throw new Error("Invalid key or nonce length");
  if (b64(bytes) !== value) throw new Error("Non-canonical encoding");
  return bytes;
}
export async function createIdentity(userId: string): Promise<Identity> {
  await ready();
  z.uuid().parse(userId);
  const pair = sodium.crypto_box_keypair();
  return {
    userId,
    publicKey: pair.publicKey,
    privateKey: pair.privateKey,
    storageKey: sodium.randombytes_buf(32),
  };
}
export function destroyIdentity(identity: Identity) {
  lockedIdentities.add(identity);
  sodium.memzero(identity.privateKey);
  sodium.memzero(identity.storageKey);
}
const wrappedSchema = z
  .object({
    v: z.literal(1),
    salt: z.string(),
    nonce: z.string(),
    ciphertext: z.string(),
  })
  .strict();
export type WrappedVault = z.infer<typeof wrappedSchema>;
export async function wrapVault(
  identity: Identity,
  passphrase: string,
): Promise<WrappedVault> {
  await ready();
  requireUnlocked(identity);
  if (passphrase.length < 16 || passphrase.length > 256)
    throw new Error("Use a separate vault passphrase of 16–256 characters");
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
  const key = sodium.crypto_pwhash(
    32,
    passphrase,
    salt,
    3,
    64 * 1024 * 1024,
    sodium.crypto_pwhash_ALG_ARGON2ID13,
  );
  const nonce = sodium.randombytes_buf(
    sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES,
  );
  const content = sodium.from_string(
    JSON.stringify({
      userId: identity.userId,
      publicKey: b64(identity.publicKey),
      privateKey: b64(identity.privateKey),
      storageKey: b64(identity.storageKey),
    }),
  );
  try {
    return {
      v: 1,
      salt: b64(salt),
      nonce: b64(nonce),
      ciphertext: b64(
        sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
          content,
          `haven:vault:v1:${identity.userId}`,
          null,
          nonce,
          key,
        ),
      ),
    };
  } finally {
    sodium.memzero(key);
    sodium.memzero(content);
  }
}
export async function unwrapVault(
  userId: string,
  passphrase: string,
  input: WrappedVault,
): Promise<Identity> {
  await ready();
  const vault = wrappedSchema.parse(input);
  const key = sodium.crypto_pwhash(
    32,
    passphrase,
    unb64(vault.salt, 16),
    3,
    64 * 1024 * 1024,
    sodium.crypto_pwhash_ALG_ARGON2ID13,
  );
  let plaintext: Uint8Array | undefined;
  try {
    plaintext = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      unb64(vault.ciphertext),
      `haven:vault:v1:${userId}`,
      unb64(vault.nonce, 24),
      key,
    );
    const v = z
      .object({
        userId: z.literal(userId),
        publicKey: z.string(),
        privateKey: z.string(),
        storageKey: z.string(),
      })
      .strict()
      .parse(JSON.parse(sodium.to_string(plaintext)));
    const result = {
      userId,
      publicKey: unb64(v.publicKey, 32),
      privateKey: unb64(v.privateKey, 32),
      storageKey: unb64(v.storageKey, 32),
    };
    if (
      !sodium.memcmp(
        sodium.crypto_scalarmult_base(result.privateKey),
        result.publicKey,
      )
    )
      throw new Error("Invalid identity");
    return result;
  } catch {
    throw new Error("Unable to unlock. Check your vault passphrase.");
  } finally {
    sodium.memzero(key);
    if (plaintext) sodium.memzero(plaintext);
  }
}
export function fingerprint(userId: string, publicKey: string) {
  unb64(publicKey, 32);
  return sodium
    .to_hex(
      sodium.crypto_generichash(
        32,
        JSON.stringify(["haven-identity-v1", userId, publicKey]),
        null,
      ),
    )
    .toUpperCase()
    .match(/.{1,8}/g)!
    .join(" ");
}
export function safetyNumber(
  own: { id: string; publicKey: string },
  peer: { id: string; publicKey: string },
) {
  const participants = [own, peer].sort((a, b) => a.id.localeCompare(b.id));
  participants.forEach((p) => unb64(p.publicKey, 32));
  return sodium
    .to_hex(
      sodium.crypto_generichash(
        32,
        JSON.stringify([
          "haven-pair-v1",
          ...participants.map((p) => [p.id, p.publicKey]),
        ]),
        null,
      ),
    )
    .toUpperCase()
    .match(/.{1,8}/g)!
    .join(" ");
}
export function encryptMessage(
  identity: Identity,
  peerPublicKey: string,
  context: Context,
  text: string,
): Envelope {
  requireUnlocked(identity);
  if (context.senderId !== identity.userId)
    throw new Error("Sender identity mismatch");
  const content = messageContentSchema.parse({
    ...context,
    text,
    sentAt: new Date().toISOString(),
  });
  const nonce = sodium.randombytes_buf(sodium.crypto_box_NONCEBYTES);
  const bytes = sodium.from_string(JSON.stringify(content));
  try {
    return envelopeSchema.parse({
      ...context,
      nonce: b64(nonce),
      ciphertext: b64(
        sodium.crypto_box_easy(
          bytes,
          nonce,
          unb64(peerPublicKey, 32),
          identity.privateKey,
        ),
      ),
    });
  } finally {
    sodium.memzero(bytes);
  }
}
export function decryptMessage(
  identity: Identity,
  peerPublicKey: string,
  input: Envelope,
) {
  requireUnlocked(identity);
  const envelope = envelopeSchema.parse(input);
  if (
    envelope.senderId !== identity.userId &&
    envelope.recipientId !== identity.userId
  )
    throw new Error("Message is not addressed to this identity");
  const bytes = sodium.crypto_box_open_easy(
    unb64(envelope.ciphertext),
    unb64(envelope.nonce, 24),
    unb64(peerPublicKey, 32),
    identity.privateKey,
  );
  try {
    const content = messageContentSchema.parse(
      JSON.parse(sodium.to_string(bytes)),
    );
    for (const field of [
      "v",
      "id",
      "conversationId",
      "senderId",
      "recipientId",
      "senderKeyId",
      "recipientKeyId",
    ] as const) {
      if (content[field] !== envelope[field])
        throw new Error("Authenticated message context mismatch");
    }
    return content;
  } finally {
    sodium.memzero(bytes);
  }
}
export function sealLocal(identity: Identity, context: string, value: unknown) {
  requireUnlocked(identity);
  const nonce = sodium.randombytes_buf(24);
  const bytes = sodium.from_string(JSON.stringify(value));
  try {
    return {
      nonce: b64(nonce),
      ciphertext: b64(
        sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
          bytes,
          `haven:local:v1:${identity.userId}:${context}`,
          null,
          nonce,
          identity.storageKey,
        ),
      ),
    };
  } finally {
    sodium.memzero(bytes);
  }
}
export function openLocal(
  identity: Identity,
  context: string,
  sealed: { nonce: string; ciphertext: string },
): unknown {
  requireUnlocked(identity);
  const bytes = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
    null,
    unb64(sealed.ciphertext),
    `haven:local:v1:${identity.userId}:${context}`,
    unb64(sealed.nonce, 24),
    identity.storageKey,
  );
  try {
    return JSON.parse(sodium.to_string(bytes));
  } finally {
    sodium.memzero(bytes);
  }
}
