import { openDB } from "idb";
import {
  messageContentSchema,
  type Envelope,
  type MessageContent,
} from "../../contracts/src/messages";
import {
  sealLocal,
  openLocal,
  type Identity,
  type WrappedVault,
} from "./index";
export type MessageStatus =
  "pending" | "sent" | "delivered" | "read" | "received" | "failed";
export type LocalMessage = {
  id: string;
  conversationId: string;
  createdAt: string;
  content: MessageContent;
  envelope: Envelope;
  status: MessageStatus;
};
export type Pin = {
  ownPublicKey: string;
  peerPublicKey: string;
  ownKeyId: string;
  peerKeyId: string;
  safety: string;
};
export function localStore(userId: string) {
  const db = openDB(`haven-v1:${userId}`, 1, {
    upgrade(db) {
      db.createObjectStore("vault");
      db.createObjectStore("pins");
      db.createObjectStore("tombstones");
      db.createObjectStore("metadata");
      const messages = db.createObjectStore("messages", { keyPath: "id" });
      messages.createIndex("conversation", "conversationId");
      messages.createIndex("timeline", ["conversationId", "createdAt", "id"]);
    },
  });
  function assertOwner(identity: Identity) {
    if (identity.userId !== userId) throw new Error("Local identity mismatch");
  }
  const messageRecord = (identity: Identity, record: any): LocalMessage => {
    const opened = openLocal(
      identity,
      `message:${record.id}`,
      record.sealed,
    ) as { content: MessageContent; envelope: Envelope; status: MessageStatus };
    const content = messageContentSchema.parse(opened.content);
    if (
      content.id !== record.id ||
      content.conversationId !== record.conversationId
    )
      throw new Error("Local message context mismatch");
    return {
      id: record.id,
      conversationId: record.conversationId,
      createdAt: record.createdAt,
      ...opened,
      content,
    };
  };
  return {
    async getVault(): Promise<WrappedVault | undefined> {
      return (await db).get("vault", "identity");
    },
    async saveVault(vault: WrappedVault) {
      await (await db).put("vault", vault, "identity");
    },
    async deleteVault() {
      await (await db).delete("vault", "identity");
    },
    async isHidden(conversationId: string): Promise<boolean> {
      return !!(await (await db).get("tombstones", `h:${conversationId}`));
    },
    async hideConversation(conversationId: string) {
      await (await db).put("tombstones", true, `h:${conversationId}`);
      await (await db).delete("metadata", conversationId);
    },
    async restoreConversationList() {
      const tx = (await db).transaction("tombstones", "readwrite");
      let cursor = await tx.store.openCursor();
      while (cursor) {
        if (String(cursor.key).startsWith("h:")) await cursor.delete();
        cursor = await cursor.continue();
      }
      await tx.done;
    },
    async eraseDeviceData() {
      const database = await db;
      const tx = database.transaction(
        ["vault", "pins", "messages", "metadata", "tombstones"],
        "readwrite",
      );
      for (const name of [
        "vault",
        "pins",
        "messages",
        "metadata",
        "tombstones",
      ])
        await tx.objectStore(name).clear();
      await tx.done;
    },
    async saveMetadata(conversation: {
      id: string;
      peer: { id: string; username: string; displayName: string };
    }) {
      await (await db).put("metadata", conversation, conversation.id);
    },
    async pin(identity: Identity, conversationId: string, value: Pin) {
      assertOwner(identity);
      await (
        await db
      ).put(
        "pins",
        sealLocal(identity, `pin:${conversationId}`, value),
        conversationId,
      );
    },
    async getPin(
      identity: Identity,
      conversationId: string,
    ): Promise<Pin | undefined> {
      assertOwner(identity);
      const value = await (await db).get("pins", conversationId);
      return value
        ? (openLocal(identity, `pin:${conversationId}`, value) as Pin)
        : undefined;
    },
    async saveMessage(
      identity: Identity,
      envelope: Envelope,
      content: MessageContent,
      status: MessageStatus,
    ) {
      assertOwner(identity);
      const tx = (await db).transaction(
        ["messages", "tombstones"],
        "readwrite",
      );
      const tombstones = tx.objectStore("tombstones");
      const cleared = await tombstones.get(`c:${envelope.conversationId}`);
      const removed = await tombstones.get(`m:${envelope.id}`);
      const existing = await tx.objectStore("messages").get(envelope.id);
      if (removed || existing || (cleared && content.sentAt <= cleared)) {
        await tx.done;
        return false;
      }
      const sealed = sealLocal(identity, `message:${envelope.id}`, {
        envelope,
        content,
        status,
      });
      await tx.objectStore("messages").put({
        id: envelope.id,
        conversationId: envelope.conversationId,
        createdAt: content.sentAt,
        sealed,
      });
      await tx.done;
      return true;
    },
    async getMessage(
      identity: Identity,
      id: string,
    ): Promise<LocalMessage | undefined> {
      assertOwner(identity);
      const record = await (await db).get("messages", id);
      return record ? messageRecord(identity, record) : undefined;
    },
    async setStatus(identity: Identity, id: string, status: MessageStatus) {
      assertOwner(identity);
      const tx = (await db).transaction("messages", "readwrite");
      const record = await tx.store.get(id);
      if (record) {
        const old = messageRecord(identity, record);
        const rank: Record<MessageStatus, number> = {
          failed: 0,
          pending: 0,
          sent: 1,
          delivered: 2,
          read: 3,
          received: 3,
        };
        if (rank[status] >= rank[old.status])
          await tx.store.put({
            ...record,
            sealed: sealLocal(identity, `message:${id}`, {
              envelope: old.envelope,
              content: old.content,
              status,
            }),
          });
      }
      await tx.done;
    },
    async history(
      identity: Identity,
      conversationId: string,
      before?: { time: string; id: string },
      limit = 50,
    ): Promise<LocalMessage[]> {
      assertOwner(identity);
      const tx = (await db).transaction("messages");
      const upper = before
        ? [conversationId, before.time, before.id]
        : [conversationId, "\uffff", "\uffff"];
      let cursor = await tx.store
        .index("timeline")
        .openCursor(
          IDBKeyRange.bound([conversationId, "", ""], upper, false, !!before),
          "prev",
        );
      const messages: LocalMessage[] = [];
      while (cursor && messages.length < limit) {
        messages.push(messageRecord(identity, cursor.value));
        cursor = await cursor.continue();
      }
      await tx.done;
      return messages.reverse();
    },
    async removeMessage(id: string) {
      const tx = (await db).transaction(
        ["messages", "tombstones"],
        "readwrite",
      );
      await tx.objectStore("tombstones").put(true, `m:${id}`);
      await tx.objectStore("messages").delete(id);
      await tx.done;
    },
    async clearConversation(conversationId: string) {
      const tx = (await db).transaction(
        ["messages", "tombstones"],
        "readwrite",
      );
      await tx
        .objectStore("tombstones")
        .put(new Date().toISOString(), `c:${conversationId}`);
      let cursor = await tx
        .objectStore("messages")
        .index("conversation")
        .openCursor(conversationId);
      while (cursor) {
        await tx.objectStore("tombstones").put(true, `m:${cursor.value.id}`);
        await cursor.delete();
        cursor = await cursor.continue();
      }
      await tx.done;
    },
    async close() {
      (await db).close();
    },
  };
}
