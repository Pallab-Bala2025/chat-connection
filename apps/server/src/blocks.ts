import { Router } from "express";
import { z } from "zod";
import type { DB } from "./db";
import { actor, publicUser } from "./auth";
import { insist } from "./errors";
import { lockPair, pairKey, type Tx } from "./pairs";
import { refresh, notify } from "./events";
export async function addBlock(tx: Tx, blockerId: string, blockedId: string) {
  insist(blockerId !== blockedId, 400, "Choose another person");
  await lockPair(tx, blockerId, blockedId);
  insist(
    await tx.user.findUnique({
      where: { id: blockedId },
      select: { id: true },
    }),
    404,
    "Account unavailable",
  );
  await tx.block.upsert({
    where: { blockerId_blockedId: { blockerId, blockedId } },
    create: { blockerId, blockedId },
    update: {},
  });
  await tx.invitation.updateMany({
    where: { pairKey: pairKey(blockerId, blockedId), state: "PENDING" },
    data: { state: "REJECTED_BLOCKED" },
  });
  await refresh(tx, blockerId);
  await refresh(tx, blockedId);
}
export function blockRouter(db: DB) {
  const router = Router();
  router.get("/", async (req, res) =>
    res.json({
      blocks: await db.block.findMany({
        where: { blockerId: actor(req).userId },
        include: { blocked: { select: publicUser } },
        orderBy: { createdAt: "desc" },
      }),
    }),
  );
  router.post("/", async (req, res) => {
    const { userId } = z.object({ userId: z.uuid() }).strict().parse(req.body);
    await db.$transaction((tx) => addBlock(tx, actor(req).userId, userId));
    res.sendStatus(204);
  });
  router.delete("/:id", async (req, res) => {
    const userId = actor(req).userId;
    const otherId = z.uuid().parse(req.params.id);
    await db.$transaction(async (tx) => {
      await lockPair(tx, userId, otherId);
      const removed = await tx.block.deleteMany({
        where: { blockerId: userId, blockedId: otherId },
      });
      await tx.invitation.updateMany({
        where: {
          recipientId: userId,
          senderId: otherId,
          state: "REJECTED_BLOCKED",
        },
        data: { state: "UNBLOCKED" },
      });
      await refresh(tx, userId);
      if (
        removed.count &&
        (await tx.notificationPreference.findUnique({ where: { userId } }))
          ?.notifyUnblock
      )
        await notify(tx, otherId, "UNBLOCKED");
    });
    res.sendStatus(204);
  });
  return router;
}
