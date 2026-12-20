import { Router } from "express";
import { z } from "zod";
import type { DB } from "./db";
import { actor, publicUser } from "./auth";
import { insist } from "./errors";
import { conversationAccess } from "./pairs";
import { notify, refresh } from "./events";
import { envelopeSchema } from "../../../packages/contracts/src/messages";
import type { Config } from "./config";
import { transportAccess, iceServers } from "./transport";
export function conversationRouter(
  db: DB,
  online: (id: string) => boolean,
  config: Config,
) {
  const router = Router();
  router.get("/", async (req, res) => {
    const userId = actor(req).userId;
    const list = await db.conversation.findMany({
      where: { members: { some: { userId } } },
      include: {
        members: {
          include: {
            user: {
              select: {
                ...publicUser,
                privacy: { select: { presence: true } },
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    const blocked = await db.block.findMany({
      where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
    });
    res.json({
      conversations: list.map((c) => {
        const other = c.members.find((m) => m.userId !== userId)!.user;
        const unavailable = blocked.some(
          (b) => b.blockerId === other.id || b.blockedId === other.id,
        );
        return {
          id: c.id,
          createdAt: c.createdAt,
          peer: {
            id: other.id,
            username: other.username,
            displayName: other.displayName,
          },
          unavailable,
          online: !unavailable && !!other.privacy?.presence && online(other.id),
        };
      }),
    });
  });
  router.get("/:id/messages", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const cursor = z.uuid().optional().parse(req.query.cursor);
    const result = await db.$transaction(async (tx) => {
      const { peerId } = await conversationAccess(tx, id, actor(req).userId);
      if (cursor)
        insist(
          await tx.encryptedMessage.findFirst({
            where: { id: cursor, conversationId: id },
          }),
          400,
          "Invalid history cursor",
        );
      const messages = await tx.encryptedMessage.findMany({
        where: { conversationId: id, expiresAt: { gt: new Date() } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 50,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        include: {
          receipts: {
            select: { userId: true, deliveredAt: true, readAt: true },
          },
        },
      });
      return {
        messages: messages.map((m) => ({
          ...m,
          v: 1,
          recipientId:
            m.senderId === actor(req).userId ? peerId : actor(req).userId,
        })),
        nextCursor: messages.length === 50 ? messages.at(-1)!.id : null,
      };
    });
    res.json(result);
  });
  router.get("/:id/transport", async (req, res) => {
    const userId = actor(req).userId;
    const access = await db.$transaction((tx) =>
      transportAccess(tx, z.uuid().parse(req.params.id), userId),
    );
    res.json({
      enabled: access.enabled,
      iceServers: access.enabled ? iceServers(config, userId) : [],
    });
  });
  router.get("/:id/messages/:messageId", async (req, res) => {
    const conversationId = z.uuid().parse(req.params.id);
    const messageId = z.uuid().parse(req.params.messageId);
    const userId = actor(req).userId;
    const message = await db.$transaction(async (tx) => {
      const { peerId } = await conversationAccess(tx, conversationId, userId);
      const m = await tx.encryptedMessage.findFirst({
        where: { id: messageId, conversationId, expiresAt: { gt: new Date() } },
      });
      insist(m, 404, "Message unavailable");
      return {
        ...m,
        v: 1,
        recipientId: m.senderId === userId ? peerId : userId,
      };
    });
    res.json({ message });
  });
  router.post("/:id/messages", async (req, res) => {
    const input = envelopeSchema.parse(req.body);
    const userId = actor(req).userId;
    insist(
      input.senderId === userId && input.conversationId === req.params.id,
      403,
      "Message context mismatch",
    );
    const message = await db.$transaction(async (tx) => {
      const { peerId } = await conversationAccess(
        tx,
        input.conversationId,
        userId,
      );
      insist(input.recipientId === peerId, 403, "Recipient mismatch");
      // Lock both identity rows against concurrent identity replacement.
      await tx.$queryRaw`SELECT id FROM users WHERE id IN (${userId}::uuid, ${peerId}::uuid) ORDER BY id FOR SHARE`;
      const keys = await tx.publicKey.findMany({
        where: {
          id: { in: [input.senderKeyId, input.recipientKeyId] },
          revokedAt: null,
        },
      });
      insist(
        keys.some((k) => k.id === input.senderKeyId && k.userId === userId) &&
          keys.some(
            (k) => k.id === input.recipientKeyId && k.userId === peerId,
          ),
        409,
        "Identity changed. Verify the conversation again.",
      );
      const existing = await tx.encryptedMessage.findUnique({
        where: { id: input.id },
      });
      if (existing) {
        insist(
          existing.senderId === userId &&
            existing.conversationId === input.conversationId &&
            existing.senderKeyId === input.senderKeyId &&
            existing.recipientKeyId === input.recipientKeyId &&
            existing.nonce === input.nonce &&
            existing.ciphertext === input.ciphertext,
          409,
          "Message identifier already used",
        );
        return existing;
      }
      const result = await tx.encryptedMessage.create({
        data: {
          id: input.id,
          conversationId: input.conversationId,
          senderId: userId,
          senderKeyId: input.senderKeyId,
          recipientKeyId: input.recipientKeyId,
          nonce: input.nonce,
          ciphertext: input.ciphertext,
          expiresAt: new Date(Date.now() + 30 * 24 * 3600_000),
        },
      });
      await notify(tx, peerId, "MESSAGE", result.conversationId);
      await refresh(tx, userId, "messages");
      return result;
    });
    res.status(201).json({ id: message.id, createdAt: message.createdAt });
  });
  router.post("/:id/receipts", async (req, res) => {
    const conversationId = z.uuid().parse(req.params.id);
    const userId = actor(req).userId;
    const { messageId, read } = z
      .object({ messageId: z.uuid(), read: z.boolean().default(false) })
      .strict()
      .parse(req.body);
    await db.$transaction(async (tx) => {
      const { peerId } = await conversationAccess(tx, conversationId, userId);
      insist(
        await tx.encryptedMessage.findFirst({
          where: { id: messageId, conversationId, senderId: peerId },
        }),
        404,
        "Message unavailable",
      );
      const readAllowed =
        read &&
        !!(await tx.privacySetting.findUnique({ where: { userId } }))
          ?.readReceipts;
      const readAt = readAllowed ? new Date() : undefined;
      await tx.messageReceipt.upsert({
        where: { messageId_userId: { messageId, userId } },
        create: { messageId, userId, readAt },
        update: readAt ? { readAt } : {},
      });
      await refresh(tx, peerId, "messages");
    });
    res.sendStatus(204);
  });
  return router;
}
