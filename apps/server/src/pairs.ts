import type { Prisma } from "../../../generated/prisma/client";
import { insist } from "./errors";
export type Tx = Prisma.TransactionClient;
export const pairKey = (a: string, b: string) => [a, b].sort().join(":");
export async function lockPair(tx: Tx, a: string, b: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${pairKey(a, b)}, 0))::text`;
}
export async function assertUnblocked(tx: Tx, a: string, b: string) {
  const block = await tx.block.findFirst({
    where: {
      OR: [
        { blockerId: a, blockedId: b },
        { blockerId: b, blockedId: a },
      ],
    },
  });
  insist(!block, 403, "This connection is unavailable");
}
export async function conversationAccess(
  tx: Tx,
  id: string,
  userId: string,
  lock = true,
) {
  const conversation = await tx.conversation.findFirst({
    where: { id, members: { some: { userId } } },
    include: { members: true },
  });
  insist(
    conversation && conversation.members.length === 2,
    404,
    "Conversation unavailable",
  );
  const peerId = conversation.members.find((m) => m.userId !== userId)!.userId;
  if (lock) await lockPair(tx, userId, peerId);
  await assertUnblocked(tx, userId, peerId);
  return { conversation, peerId };
}
