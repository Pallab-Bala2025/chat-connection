import { Router } from "express";
import { z } from "zod";
import type { DB } from "./db";
import { actor } from "./auth";
import { refresh } from "./events";
import { insist } from "./errors";
export const preferencesSchema = z
  .object({
    invitations: z.boolean(),
    messages: z.boolean(),
    browser: z.boolean(),
    sound: z.boolean(),
    notifyUnblock: z.boolean(),
  })
  .partial()
  .strict();
export const privacySchema = z
  .object({
    discoverable: z.boolean(),
    presence: z.boolean(),
    readReceipts: z.boolean(),
    directConnection: z.boolean(),
  })
  .partial()
  .strict();
export function notificationRouter(db: DB) {
  const router = Router();
  router.get("/", async (req, res) => {
    const userId = actor(req).userId;
    const cursor = z.uuid().optional().parse(req.query.cursor);
    if (cursor)
      insist(
        await db.notification.findFirst({ where: { id: cursor, userId } }),
        404,
        "Notification not found",
      );
    const notifications = await db.notification.findMany({
      where: { userId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    res.json({
      notifications,
      unread: await db.notification.count({ where: { userId, readAt: null } }),
      nextCursor: notifications.length === 50 ? notifications.at(-1)!.id : null,
    });
  });
  router.post("/read", async (req, res) => {
    const { id } = z
      .object({ id: z.uuid().optional() })
      .strict()
      .parse(req.body);
    await db.notification.updateMany({
      where: { userId: actor(req).userId, ...(id ? { id } : {}), readAt: null },
      data: { readAt: new Date() },
    });
    res.sendStatus(204);
  });
  return router;
}
export function settingsRouter(
  db: DB,
  changed: (userId: string) => Promise<void>,
) {
  const router = Router();
  router.get("/", async (req, res) => {
    const userId = actor(req).userId;
    const [notifications, privacy] = await Promise.all([
      db.notificationPreference.upsert({
        where: { userId },
        create: { userId },
        update: {},
      }),
      db.privacySetting.upsert({
        where: { userId },
        create: { userId },
        update: {},
      }),
    ]);
    res.json({ notifications, privacy });
  });
  router.patch("/", async (req, res) => {
    const { notifications, privacy } = z
      .object({
        notifications: preferencesSchema.optional(),
        privacy: privacySchema.optional(),
      })
      .strict()
      .parse(req.body);
    const userId = actor(req).userId;
    await db.$transaction(async (tx) => {
      if (notifications)
        await tx.notificationPreference.upsert({
          where: { userId },
          create: { userId, ...notifications },
          update: notifications,
        });
      if (privacy) {
        await tx.privacySetting.upsert({
          where: { userId },
          create: { userId, ...privacy },
          update: privacy,
        });
        if (privacy.discoverable === false)
          await tx.roomMember.deleteMany({ where: { userId } });
        if (privacy.directConnection !== undefined) {
          const members = await tx.conversationMember.findMany({
            where: { conversation: { members: { some: { userId } } } },
          });
          for (const member of members)
            await tx.outboxEvent.create({
              data: {
                userId: member.userId,
                event: "transport",
                payload: { conversationId: member.conversationId },
              },
            });
        }
      }
      await refresh(tx, userId, "settings");
    });
    await changed(userId);
    res.sendStatus(204);
  });
  return router;
}
