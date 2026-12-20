import { Server } from "socket.io";
import type { Server as HttpServer } from "node:http";
import type { Config } from "./config";
import type { DB } from "./db";
import { authServices, hash, safeEqual } from "./auth";
import { signalSchema, authorizeSignal } from "./transport";

export function createRealtime(http: HttpServer, db: DB, config: Config) {
  const auth = authServices(db, config);
  const io = new Server(http, {
    transports: ["websocket"],
    maxHttpBufferSize: 24_000,
    cors: { origin: config.APP_ORIGIN, credentials: true },
    allowRequest: (req, done) =>
      done(null, req.headers.origin === config.APP_ORIGIN),
  });
  function tokenFrom(header: string | undefined) {
    const cookie = header
      ?.split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith(`${auth.cookie}=`));
    return cookie?.slice(auth.cookie.length + 1);
  }
  const isOnline = (id: string) =>
    (io.sockets.adapter.rooms.get(`user:${id}`)?.size ?? 0) > 0;
  async function presence(userId: string) {
    const visible =
      (await db.privacySetting.findUnique({ where: { userId } }))?.presence ??
      false;
    const members = await db.conversationMember.findMany({
      where: {
        conversation: { members: { some: { userId } } },
        userId: { not: userId },
      },
    });
    for (const m of members) {
      const blocked = await db.block.findFirst({
        where: {
          OR: [
            { blockerId: userId, blockedId: m.userId },
            { blockerId: m.userId, blockedId: userId },
          ],
        },
      });
      if (!blocked)
        io.to(`user:${m.userId}`).emit("presence", {
          userId,
          online: visible && isOnline(userId),
        });
    }
  }
  io.use(async (socket, next) => {
    try {
      const token = tokenFrom(socket.handshake.headers.cookie);
      const session = await auth.authenticate(token);
      if (
        !session ||
        !safeEqual(
          session.csrfHash,
          hash(String(socket.handshake.auth.csrf ?? "")),
        )
      ) {
        next(new Error("Authentication required"));
        return;
      }
      socket.data.userId = session.userId;
      socket.data.sessionId = session.id;
      socket.data.token = token;
      next();
    } catch {
      next(new Error("Authentication unavailable"));
    }
  });
  io.on("connection", (socket) => {
    socket.join(`user:${socket.data.userId}`);
    socket.join(`session:${socket.data.sessionId}`);
    void presence(socket.data.userId).catch(() => {});
    socket.use(async (_packet, next) => {
      try {
        if (!(await auth.authenticate(socket.data.token))) {
          socket.disconnect(true);
          return;
        }
        next();
      } catch {
        socket.disconnect(true);
      }
    });
    let signals = 0;
    let windowStart = Date.now();
    socket.on("signal", async (raw, ack) => {
      if (typeof ack !== "function") return;
      try {
        if (Date.now() - windowStart > 10_000) {
          signals = 0;
          windowStart = Date.now();
        }
        if (++signals > 60) {
          ack({ error: "Signal limit reached" });
          return;
        }
        const input = signalSchema.parse(raw);
        const peerId = await db.$transaction((tx) =>
          authorizeSignal(tx, input, socket.data.userId),
        );
        io.to(`user:${peerId}`).emit("signal", {
          ...input,
          fromUserId: socket.data.userId,
        });
        ack({ ok: true });
      } catch {
        ack({ error: "Direct connection unavailable" });
      }
    });
    const timer = setInterval(async () => {
      try {
        if (!(await auth.authenticate(socket.data.token)))
          socket.disconnect(true);
      } catch {
        socket.disconnect(true);
      }
    }, 30_000);
    timer.unref();
    socket.on("disconnect", () => {
      clearInterval(timer);
      void presence(socket.data.userId).catch(() => {});
    });
  });
  let flushing = false;
  async function flush() {
    if (flushing) return;
    flushing = true;
    try {
      const batch = await db.outboxEvent.findMany({
        orderBy: { createdAt: "asc" },
        take: 100,
      });
      for (const e of batch) {
        // Durable notifications/history are fetched after reconnect. Events contain metadata only.
        io.to(`user:${e.userId}`).emit(e.event, {
          ...(e.payload as object),
          eventId: e.id,
        });
        await db.outboxEvent.deleteMany({ where: { id: e.id } });
      }
    } finally {
      flushing = false;
    }
  }
  const revoke = (userId: string, sessionId?: string) =>
    io
      .in(sessionId ? `session:${sessionId}` : `user:${userId}`)
      .disconnectSockets(true);
  return { io, isOnline, presence, flush, revoke };
}
