import { Router } from "express";
import { z } from "zod";
import type { DB } from "./db";
import { actor, publicUser } from "./auth";
import { insist } from "./errors";
import { lockPair, pairKey, assertUnblocked } from "./pairs";
import { addBlock } from "./blocks";
import { notify, refresh } from "./events";
export function invitationRouter(db: DB) {
  const router = Router();
  router.get("/", async (req, res) => {
    const userId = actor(req).userId;
    res.json({
      invitations: await db.invitation.findMany({
        where: { OR: [{ senderId: userId }, { recipientId: userId }] },
        orderBy: { createdAt: "desc" },
        take: 100,
        include: {
          sender: { select: publicUser },
          recipient: { select: publicUser },
        },
      }),
    });
  });
  router.post("/", async (req, res) => {
    const userId = actor(req).userId;
    const { recipientId } = z
      .object({ recipientId: z.uuid() })
      .strict()
      .parse(req.body);
    insist(userId !== recipientId, 400, "Choose another person");
    const invitation = await db.$transaction(async (tx) => {
      await lockPair(tx, userId, recipientId);
      insist(
        (await tx.user.count({
          where: {
            id: { in: [userId, recipientId] },
          },
        })) === 2,
        404,
        "This connection is unavailable",
      );
      await assertUnblocked(tx, userId, recipientId);
      const pair = pairKey(userId, recipientId);
      insist(
        !(await tx.invitation.findFirst({
          where: { pairKey: pair, state: "PENDING" },
        })),
        409,
        "An invitation is already pending",
      );
      insist(
        !(await tx.conversation.findUnique({ where: { pairKey: pair } })),
        409,
        "A conversation already exists",
      );
      const result = await tx.invitation.create({
        data: { senderId: userId, recipientId, pairKey: pair },
      });
      await notify(tx, recipientId, "INVITATION", result.id);
      await refresh(tx, userId);
      return result;
    });
    res.status(201).json({ invitation });
  });
  router.post("/:id/accept", async (req, res) => {
    const userId = actor(req).userId;
    const id = z.uuid().parse(req.params.id);
    const result = await db.$transaction(async (tx) => {
      let invitation = await tx.invitation.findUnique({ where: { id } });
      insist(
        invitation && invitation.recipientId === userId,
        404,
        "Invitation unavailable",
      );
      await lockPair(tx, invitation.senderId, userId);
      invitation = await tx.invitation.findUnique({ where: { id } });
      insist(
        invitation?.state === "PENDING",
        409,
        "Invitation is no longer pending",
      );
      await assertUnblocked(tx, invitation.senderId, userId);
      await tx.invitation.update({
        where: { id },
        data: { state: "ACCEPTED" },
      });
      const result = await tx.conversation.create({
        data: {
          pairKey: invitation.pairKey,
          members: { create: [{ userId }, { userId: invitation.senderId }] },
        },
      });
      await notify(tx, invitation.senderId, "ACCEPTED", result.id);
      await refresh(tx, userId);
      return result;
    });
    res.json({ conversation: result });
  });
  router.post("/:id/reject", async (req, res) => {
    const userId = actor(req).userId;
    const id = z.uuid().parse(req.params.id);
    await db.$transaction(async (tx) => {
      const initial = await tx.invitation.findUnique({ where: { id } });
      insist(
        initial && initial.recipientId === userId,
        404,
        "Invitation unavailable",
      );
      await lockPair(tx, userId, initial.senderId);
      const invitation = await tx.invitation.findUnique({ where: { id } });
      insist(
        invitation?.state === "PENDING",
        409,
        "Invitation is no longer pending",
      );
      await addBlock(tx, userId, initial.senderId);
      await notify(tx, initial.senderId, "DECLINED", id);
    });
    res.sendStatus(204);
  });
  return router;
}
