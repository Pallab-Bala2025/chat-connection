import { z } from "zod";
export const envelopeSchema = z
  .object({
    v: z.literal(1),
    id: z.uuid(),
    conversationId: z.uuid(),
    senderId: z.uuid(),
    recipientId: z.uuid(),
    senderKeyId: z.uuid(),
    recipientKeyId: z.uuid(),
    nonce: z.string().regex(/^[A-Za-z0-9+/]{32}$/),
    ciphertext: z
      .string()
      .min(24)
      .max(16000)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .strict();
export type Envelope = z.infer<typeof envelopeSchema>;
export type Context = Omit<Envelope, "nonce" | "ciphertext">;
export const messageContentSchema = z
  .object({
    v: z.literal(1),
    id: z.uuid(),
    conversationId: z.uuid(),
    senderId: z.uuid(),
    recipientId: z.uuid(),
    senderKeyId: z.uuid(),
    recipientKeyId: z.uuid(),
    text: z.string().min(1).max(8000),
    sentAt: z.iso.datetime(),
  })
  .strict();
export type MessageContent = z.infer<typeof messageContentSchema>;
