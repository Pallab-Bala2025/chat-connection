import { Router } from "express";
import { z } from "zod";
import argon2 from "argon2";
import type { DB } from "./db";
import { actor } from "./auth";
import { insist } from "./errors";
import { notify, refresh } from "./events";
import { conversationAccess } from "./pairs";
import type { Config } from "./config";
import { accountAttempt } from "./security";
const publicKey = z
  .string()
  .regex(/^[A-Za-z0-9+/]{43}=$/)
  .refine(
    (s) =>
      Buffer.from(s, "base64").length === 32 &&
      Buffer.from(s, "base64").toString("base64") === s,
    "Invalid public key",
  );
export function keyRouter(db: DB, config: Config) {
  const router = Router();
  router.get("/me", async (req, res) =>
    res.json({
      key: await db.publicKey.findFirst({
        where: { userId: actor(req).userId, revokedAt: null },
      }),
    }),
  );
  router.get("/conversation/:id", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const userId = actor(req).userId;
    const keys = await db.$transaction(async (tx) => {
      const { peerId } = await conversationAccess(tx, id, userId);
      return tx.publicKey.findMany({
        where: { userId: { in: [userId, peerId] }, revokedAt: null },
      });
    });
    res.json({ keys });
  });
  router.post("/", async (req, res) => {
    const input = z
      .object({
        publicKey,
        replace: z.boolean().default(false),
        password: z.string().max(128).optional(),
      })
      .strict()
      .parse(req.body);
    const userId = actor(req).userId;
    if (input.replace)
      insist(
        await accountAttempt(db, config, "identity", userId, 5),
        429,
        "Too many attempts. Try again in 15 minutes.",
      );
    const key = await db.$transaction(
      async (tx) => {
        const users = await tx.$queryRaw<
          { passwordHash: string }[]
        >`SELECT "passwordHash" FROM users WHERE id=${userId}::uuid FOR UPDATE`;
        const current = await tx.publicKey.findFirst({
          where: { userId, revokedAt: null },
        });
        if (current?.publicKey === input.publicKey) return current;
        if (current) {
          insist(
            input.replace &&
              input.password &&
              (await argon2.verify(users[0].passwordHash, input.password)),
            409,
            "Another messaging identity exists. Replace it explicitly with your account password.",
          );
          await tx.publicKey.update({
            where: { id: current.id },
            data: { revokedAt: new Date() },
          });
          const peers = await tx.conversationMember.findMany({
            where: {
              conversation: { members: { some: { userId } } },
              userId: { not: userId },
            },
          });
          for (const peer of peers) {
            const blocked = await tx.block.findFirst({
              where: {
                OR: [
                  { blockerId: userId, blockedId: peer.userId },
                  { blockerId: peer.userId, blockedId: userId },
                ],
              },
            });
            if (blocked) continue;
            await notify(
              tx,
              peer.userId,
              "IDENTITY_CHANGED",
              peer.conversationId,
            );
          }
        }
        const result = await tx.publicKey.create({
          data: { userId, publicKey: input.publicKey },
        });
        await refresh(tx, userId, "identity");
        return result;
      },
      { timeout: 15_000 },
    );
    res.json({ key });
  });
  return router;
}
