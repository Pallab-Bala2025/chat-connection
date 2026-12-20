import express from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { ZodError } from "zod";
import type { DB } from "./db";
import type { Config } from "./config";
import { authRouter, authServices } from "./auth";
import { HttpError } from "./errors";
import { invitationRouter } from "./invitations";
import { blockRouter } from "./blocks";
import { createRealtime } from "./realtime";
import { notificationRouter, settingsRouter } from "./notifications";
import { keyRouter } from "./keys";
import { conversationRouter } from "./messages";
import { discoveryRouter } from "./discovery";

export function createApp(db: DB, config: Config) {
  const app = express();
  const http = createServer(app);
  const realtime = createRealtime(http, db, config);
  app.disable("x-powered-by");
  app.set("trust proxy", config.TRUST_PROXY);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
          styleSrc: ["'self'"],
          connectSrc: [
            "'self'",
            config.APP_ORIGIN,
            config.APP_ORIGIN.replace(/^http/, "ws"),
          ],
          imgSrc: ["'self'", "data:"],
          fontSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: config.NODE_ENV === "production" ? [] : null,
        },
      },
      referrerPolicy: { policy: "no-referrer" },
    }),
  );
  app.use((_req, res, next) => {
    res.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(), display-capture=(), bluetooth=(), usb=(), serial=(), hid=(), clipboard-read=(), clipboard-write=()",
    );
    next();
  });
  app.use(
    cors({
      origin: config.APP_ORIGIN,
      credentials: true,
      methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "X-CSRF-Token"],
    }),
  );
  app.use(express.json({ limit: "32kb" }));
  app.use(cookieParser());
  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/ready", async (_req, res) => {
    await db.$queryRaw`SELECT 1`;
    res.json({ status: "ready" });
  });
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.use(
    "/api",
    rateLimit({
      windowMs: 60_000,
      limit: config.NODE_ENV === "test" ? 5000 : 300,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: { error: "Too many requests" },
    }),
  );
  app.use("/api", authServices(db, config).csrf);
  app.use("/api/auth", authRouter(db, config, realtime.revoke));
  app.use(
    "/api/invitations",
    authServices(db, config).requireAuth,
    invitationRouter(db),
  );
  app.use("/api/blocks", authServices(db, config).requireAuth, blockRouter(db));
  app.use(
    "/api/notifications",
    authServices(db, config).requireAuth,
    notificationRouter(db),
  );
  app.use(
    "/api/settings",
    authServices(db, config).requireAuth,
    settingsRouter(db, realtime.presence),
  );
  app.use(
    "/api/keys",
    authServices(db, config).requireAuth,
    keyRouter(db, config),
  );
  app.use(
    "/api/conversations",
    authServices(db, config).requireAuth,
    conversationRouter(db, realtime.isOnline, config),
  );
  app.use(
    "/api/discovery",
    authServices(db, config).requireAuth,
    discoveryRouter(db),
  );
  app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));
  app.use(express.static(resolve("dist/web"), { index: false }));
  app.get("/{*path}", (_req, res) =>
    res.sendFile(resolve("dist/web/index.html")),
  );
  app.use(
    (
      error: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (error instanceof ZodError) {
        res
          .status(400)
          .json({ error: error.issues[0]?.message ?? "Invalid input" });
        return;
      }
      if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      const code = (error as { code?: string })?.code;
      if (code === "P2002") {
        res
          .status(409)
          .json({ error: "This operation has already been performed" });
        return;
      }
      if (
        error instanceof SyntaxError ||
        (error as { type?: string })?.type === "entity.too.large"
      ) {
        res.status(400).json({ error: "Invalid request body" });
        return;
      }
      // Do not print request bodies, SQL parameters, authentication tokens or exception messages.
      console.error(
        JSON.stringify({
          event: "request_failed",
          type: error instanceof Error ? error.name : "Unknown",
          code,
        }),
      );
      res.status(500).json({ error: "Unable to complete the request" });
    },
  );
  return { app, http, realtime };
}
