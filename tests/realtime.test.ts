import { describe, it, expect, afterAll } from "vitest";
import { io } from "socket.io-client";
import { fixture } from "./helpers";
describe("authenticated websocket transport", () => {
  const f = fixture();
  afterAll(async () => {
    await new Promise<void>((r) => f.realtime.io.close(() => r()));
    await f.db.$disconnect();
  });
  it("rejects anonymous sockets and disconnects a revoked session", async () => {
    await new Promise<void>((r) => f.http.listen(0, "127.0.0.1", r));
    const port = (f.http.address() as { port: number }).port;
    const url = `http://127.0.0.1:${port}`;
    const anonymous = io(url, {
      transports: ["websocket"],
      reconnection: false,
      extraHeaders: { Origin: f.config.APP_ORIGIN },
    });
    const failure = await new Promise<Error>((r) =>
      anonymous.once("connect_error", r),
    );
    expect(failure.message).toBe("Authentication required");
    anonymous.close();
    const a = f.client();
    const ua = await a.register();
    const socket = io(url, {
      transports: ["websocket"],
      reconnection: false,
      auth: { csrf: a.csrf },
      extraHeaders: { Origin: f.config.APP_ORIGIN, Cookie: a.cookies },
    });
    await new Promise<void>((r, reject) => {
      socket.once("connect", r);
      socket.once("connect_error", reject);
    });
    expect(f.realtime.isOnline(ua.id)).toBe(true);
    const b = f.client();
    await b.register();
    const delivered = new Promise<any>((r) => socket.once("notification", r));
    await b.send("/invitations", { recipientId: ua.id });
    await f.realtime.flush();
    expect((await delivered).type).toBe("INVITATION");
    const disconnected = new Promise<void>((r) =>
      socket.once("disconnect", () => r()),
    );
    await a.send("/auth/logout", {});
    await disconnected;
    expect(socket.connected).toBe(false);
    socket.close();
  });
});
