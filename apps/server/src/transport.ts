import { z } from "zod";
import { createHmac } from "node:crypto";
import type { Config } from "./config";
import type { Tx } from "./pairs";
import { conversationAccess } from "./pairs";
import { insist } from "./errors";
export const signalSchema = z
  .object({
    conversationId: z.uuid(),
    senderKeyId: z.uuid(),
    recipientKeyId: z.uuid(),
    description: z
      .object({ type: z.enum(["offer", "answer"]), sdp: z.string().max(16000) })
      .strict()
      .optional(),
    candidate: z
      .object({
        candidate: z.string().max(2048),
        sdpMid: z.string().max(128).nullable().optional(),
        sdpMLineIndex: z.number().int().min(0).max(20).nullable().optional(),
        usernameFragment: z.string().max(256).nullable().optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(
    (x) => Boolean(x.description) !== Boolean(x.candidate),
    "Provide one signal",
  );
export async function transportAccess(
  tx: Tx,
  conversationId: string,
  userId: string,
) {
  const { peerId } = await conversationAccess(tx, conversationId, userId);
  const count = await tx.privacySetting.count({
    where: { userId: { in: [userId, peerId] }, directConnection: true },
  });
  return { peerId, enabled: count === 2 };
}
export async function authorizeSignal(
  tx: Tx,
  input: z.infer<typeof signalSchema>,
  userId: string,
) {
  const { peerId, enabled } = await transportAccess(
    tx,
    input.conversationId,
    userId,
  );
  insist(enabled, 403, "Both participants must enable direct connections");
  const keys = await tx.publicKey.findMany({
    where: {
      id: { in: [input.senderKeyId, input.recipientKeyId] },
      revokedAt: null,
    },
  });
  insist(
    keys.some((k) => k.id === input.senderKeyId && k.userId === userId) &&
      keys.some((k) => k.id === input.recipientKeyId && k.userId === peerId),
    409,
    "Identity changed",
  );
  return peerId;
}
export function iceServers(config: Config, userId: string) {
  if (!config.TURN_URL) return [];
  const username = `${Math.floor(Date.now() / 1000) + 600}:${userId}`;
  return [
    {
      urls: [config.TURN_URL],
      username,
      credential: createHmac("sha1", config.TURN_SECRET)
        .update(username)
        .digest("base64"),
    },
  ];
}
