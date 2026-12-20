import type { Tx } from "./pairs";
export type NoticeType =
  | "INVITATION"
  | "ACCEPTED"
  | "DECLINED"
  | "MESSAGE"
  | "UNBLOCKED"
  | "IDENTITY_CHANGED";
export const noticeText: Record<NoticeType, string> = {
  INVITATION: "You have a new conversation invitation.",
  ACCEPTED: "Your invitation was accepted.",
  DECLINED: "An invitation was declined.",
  MESSAGE: "You have a new encrypted message.",
  UNBLOCKED: "A connection is available again.",
  IDENTITY_CHANGED: "A conversation identity changed. Verify it again.",
};
export async function refresh(tx: Tx, userId: string, kind = "connections") {
  await tx.outboxEvent.create({
    data: { userId, event: "refresh", payload: { kind } },
  });
}
export async function notify(
  tx: Tx,
  userId: string,
  type: NoticeType,
  entityId?: string,
) {
  const p = await tx.notificationPreference.findUnique({ where: { userId } });
  const allowed =
    type === "MESSAGE"
      ? p?.messages !== false
      : type === "UNBLOCKED"
        ? true
        : p?.invitations !== false;
  if (allowed) {
    const n = await tx.notification.create({
      data: { userId, type, entityId },
    });
    await tx.outboxEvent.create({
      data: {
        userId,
        event: "notification",
        payload: { id: n.id, type, text: noticeText[type] },
      },
    });
  }
  await refresh(tx, userId, type === "MESSAGE" ? "messages" : "connections");
}
