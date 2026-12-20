import { Router } from "express";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import type { DB } from "./db";
import { actor, hash, publicUser } from "./auth";
import { insist } from "./errors";
import type { Tx } from "./pairs";
async function visibleUsers(tx: Tx, roomId: string, userId: string) {
  const blocks = await tx.block.findMany({
    where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
  });
  const excluded = [
    userId,
    ...blocks.map((b) => (b.blockerId === userId ? b.blockedId : b.blockerId)),
  ];
  const members = await tx.roomMember.findMany({
    where: {
      roomId,
      expiresAt: { gt: new Date() },
      userId: { notIn: excluded },
      user: { privacy: { discoverable: true } },
    },
    select: { user: { select: publicUser } },
    take: 50,
  });
  return members.map((m) => m.user);
}
export function discoveryRouter(db: DB) {
  const router = Router();
  const limiter = rateLimit({
    windowMs: 60_000,
    limit: 15,
    keyGenerator: (req) => actor(req).userId,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many room attempts. Please wait a minute." },
  });
  router.post("/rooms", limiter, async (req, res) => {
    const userId = actor(req).userId;
    const input = z
      .object({
        code: z
          .string()
          .trim()
          .transform((s) => s.replaceAll("-", "").toUpperCase())
          .pipe(z.string().regex(/^[A-F0-9]{12}$/))
          .optional(),
      })
      .strict()
      .parse(req.body);
    const code = input.code ?? randomBytes(6).toString("hex").toUpperCase();
    const result = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id=${userId}::uuid FOR UPDATE`;
      const room = input.code
        ? await tx.discoveryRoom.findFirst({
            where: { codeHash: hash(code), expiresAt: { gt: new Date() } },
          })
        : await tx.discoveryRoom.create({
            data: {
              ownerId: userId,
              codeHash: hash(code),
              expiresAt: new Date(Date.now() + 15 * 60_000),
            },
          });
      insist(room, 404, "Room code is invalid or expired");
      await tx.$queryRaw`SELECT id FROM discovery_rooms WHERE id=${room.id}::uuid FOR UPDATE`;
      insist(
        (await tx.roomMember.count({
          where: {
            roomId: room.id,
            expiresAt: { gt: new Date() },
            userId: { not: userId },
          },
        })) < 50,
        409,
        "This room is full",
      );
      await tx.roomMember.deleteMany({ where: { userId } });
      await tx.roomMember.create({
        data: { userId, roomId: room.id, expiresAt: room.expiresAt },
      });
      await tx.privacySetting.upsert({
        where: { userId },
        create: { userId, discoverable: true },
        update: { discoverable: true },
      });
      return {
        room: {
          id: room.id,
          code: code.match(/.{4}/g)!.join("-"),
          expiresAt: room.expiresAt,
        },
        users: await visibleUsers(tx, room.id, userId),
      };
    });
    res.status(201).json(result);
  });
  router.get("/current", async (req, res) => {
    const userId = actor(req).userId;
    const result = await db.$transaction(async (tx) => {
      const membership = await tx.roomMember.findFirst({
        where: {
          userId,
          expiresAt: { gt: new Date() },
          room: { expiresAt: { gt: new Date() } },
        },
        include: { room: true },
      });
      if (!membership) return { room: null, users: [] };
      return {
        room: { id: membership.room.id, expiresAt: membership.room.expiresAt },
        users: await visibleUsers(tx, membership.roomId, userId),
      };
    });
    res.json(result);
  });
  router.get("/rooms/:id", async (req, res) => {
    const roomId = z.uuid().parse(req.params.id);
    const userId = actor(req).userId;
    const result = await db.$transaction(async (tx) => {
      const membership = await tx.roomMember.findFirst({
        where: {
          roomId,
          userId,
          expiresAt: { gt: new Date() },
          room: { expiresAt: { gt: new Date() } },
        },
        include: { room: true },
      });
      insist(membership, 404, "Room unavailable");
      return {
        room: { id: roomId, expiresAt: membership.room.expiresAt },
        users: await visibleUsers(tx, roomId, userId),
      };
    });
    res.json(result);
  });
  router.delete("/rooms/:id", async (req, res) => {
    await db.roomMember.deleteMany({
      where: {
        roomId: z.uuid().parse(req.params.id),
        userId: actor(req).userId,
      },
    });
    res.sendStatus(204);
  });
  return router;
}
