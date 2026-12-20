import {
  randomBytes,
  createHash,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import argon2 from "argon2";
import {
  Router,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { DB } from "./db";
import type { Config } from "./config";
import { insist } from "./errors";
import { accountAttempt, audit } from "./security";
import { refresh } from "./events";
import { registration, login } from "../../../packages/contracts/src/auth";

export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export const secret = () => randomBytes(32).toString("hex");
export const safeEqual = (a: unknown, b: unknown) =>
  typeof a === "string" &&
  typeof b === "string" &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const publicUser = {
  id: true,
  username: true,
  displayName: true,
} as const;
const argonOptions = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1,
};
export const hashPassword = (value: string) => argon2.hash(value, argonOptions);
export type AuthRequest = Request & {
  auth: { userId: string; sessionId: string };
};
export const actor = (req: Request) => (req as AuthRequest).auth;
export function authServices(db: DB, config: Config) {
  const secure = config.NODE_ENV === "production";
  const cookie = secure ? "__Host-haven_session" : "haven_session";
  const csrfCookie = secure ? "__Host-haven_csrf" : "haven_csrf";
  const options = {
    httpOnly: true,
    secure,
    sameSite: "strict" as const,
    path: "/",
  };
  const csrfFor = (token: string) =>
    createHmac("sha256", config.AUTH_SECRET)
      .update(`csrf:${token}`)
      .digest("hex");
  const authenticate = async (token: unknown) =>
    typeof token === "string"
      ? db.userSession.findFirst({
          where: {
            tokenHash: hash(token),
            expiresAt: { gt: new Date() },
          },
        })
      : null;
  const requireAuth = async (
    req: Request,
    _res: Response,
    next: NextFunction,
  ) => {
    try {
      const session = await authenticate(req.cookies[cookie]);
      insist(session, 401, "Please sign in");
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method))
        insist(
          safeEqual(
            hash(String(req.headers["x-csrf-token"] ?? "")),
            session.csrfHash,
          ),
          403,
          "Refresh your session and try again",
        );
      (req as AuthRequest).auth = {
        userId: session.userId,
        sessionId: session.id,
      };
      next();
    } catch (e) {
      next(e);
    }
  };
  const csrf = (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        insist(
          req.headers.origin === config.APP_ORIGIN,
          403,
          "Origin not allowed",
        );
        insist(
          safeEqual(req.cookies[csrfCookie], req.headers["x-csrf-token"]),
          403,
          "Refresh your session and try again",
        );
      }
      next();
    } catch (e) {
      next(e);
    }
  };
  return {
    cookie,
    csrfCookie,
    options,
    csrfFor,
    authenticate,
    requireAuth,
    csrf,
  };
}
export function authRouter(
  db: DB,
  config: Config,
  onRevoke: (userId: string, sessionId?: string) => void,
) {
  const router = Router();
  const a = authServices(db, config);
  const limiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: config.NODE_ENV === "test" ? 200 : 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many attempts. Please try again later." },
  });
  const dummy = hashPassword(secret());
  router.get("/csrf", (req, res) => {
    const existing = req.cookies[a.csrfCookie];
    const token =
      typeof req.cookies[a.cookie] === "string"
        ? a.csrfFor(req.cookies[a.cookie])
        : typeof existing === "string" && /^[a-f0-9]{64}$/.test(existing)
          ? existing
          : secret();
    res.cookie(a.csrfCookie, token, a.options).json({ csrf: token });
  });
  router.post("/register", limiter, async (req, res) => {
    const input = registration.parse(req.body);
    const passwordHash = await hashPassword(input.password);
    try {
      await db.user.create({
        data: {
          username: input.username,
          displayName: input.username,
          passwordHash,
        },
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") {
        res
          .status(409)
          .json({
            error:
              "That username is already taken. Choose another username or sign in.",
          });
        return;
      }
      throw error;
    }
    res
      .status(201)
      .json({
        message: "Account created. Sign in with your username and password.",
      });
  });
  router.post("/login", limiter, async (req, res) => {
    const input = login.parse(req.body);
    insist(
      await accountAttempt(db, config, "login", input.username, 10),
      429,
      "Too many attempts. Try again in 15 minutes.",
    );
    const user = await db.user.findUnique({
      where: { username: input.username },
    });
    const valid = await argon2.verify(
      user?.passwordHash ?? (await dummy),
      input.password,
    );
    insist(
      user && valid,
      401,
      "Sign-in failed. Check your username and password.",
    );
    const token = secret();
    const csrf = a.csrfFor(token);
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600_000);
    await db.$transaction(async (tx) => {
      const current = await tx.$queryRaw<
        { passwordHash: string }[]
      >`SELECT "passwordHash" FROM users WHERE id = ${user.id}::uuid FOR UPDATE`;
      insist(
        current[0]?.passwordHash === user.passwordHash,
        401,
        "Credentials changed. Sign in again.",
      );
      await tx.userSession.create({
        data: {
          userId: user.id,
          tokenHash: hash(token),
          csrfHash: hash(csrf),
          label: input.label,
          expiresAt,
        },
      });
    });
    audit("signed_in", user.id);
    res
      .cookie(a.cookie, token, { ...a.options, expires: expiresAt })
      .cookie(a.csrfCookie, csrf, { ...a.options, expires: expiresAt })
      .json({
        user: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
        },
        csrf,
      });
  });
  router.get("/me", a.requireAuth, async (req, res) =>
    res.json({
      user: await db.user.findUnique({
        where: { id: actor(req).userId },
        select: publicUser,
      }),
      csrf: a.csrfFor(req.cookies[a.cookie]),
    }),
  );
  router.get("/sessions", a.requireAuth, async (req, res) =>
    res.json({
      sessions: await db.userSession.findMany({
        where: { userId: actor(req).userId, expiresAt: { gt: new Date() } },
        select: { id: true, label: true, createdAt: true, expiresAt: true },
        orderBy: { createdAt: "desc" },
      }),
      current: actor(req).sessionId,
    }),
  );
  router.delete("/sessions/:id", a.requireAuth, async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    await db.userSession.deleteMany({
      where: { id, userId: actor(req).userId },
    });
    onRevoke(actor(req).userId, id);
    res.sendStatus(204);
  });
  router.post("/logout-all", a.requireAuth, async (req, res) => {
    await db.userSession.deleteMany({ where: { userId: actor(req).userId } });
    onRevoke(actor(req).userId);
    audit("sessions_revoked", actor(req).userId);
    res
      .clearCookie(a.cookie, a.options)
      .clearCookie(a.csrfCookie, a.options)
      .sendStatus(204);
  });
  router.post("/logout", a.requireAuth, async (req, res) => {
    await db.userSession.deleteMany({ where: { id: actor(req).sessionId } });
    onRevoke(actor(req).userId, actor(req).sessionId);
    res
      .clearCookie(a.cookie, a.options)
      .clearCookie(a.csrfCookie, a.options)
      .sendStatus(204);
  });
  router.delete("/account", a.requireAuth, limiter, async (req, res) => {
    const input = z
      .object({
        password: z.string().min(1).max(128),
        username: z.string().max(32),
      })
      .strict()
      .parse(req.body);
    const userId = actor(req).userId;
    insist(
      await accountAttempt(db, config, "delete", userId, 5),
      429,
      "Too many attempts. Try again in 15 minutes.",
    );
    const user = await db.user.findUnique({ where: { id: userId } });
    insist(
      user &&
        user.username === input.username &&
        (await argon2.verify(user.passwordHash, input.password)),
      401,
      "Check your username and password",
    );
    await db.$transaction(async (tx) => {
      // Same ordering as chat operations: pair locks, then account row.
      const conversations = await tx.conversation.findMany({
        where: { members: { some: { userId } } },
        orderBy: { pairKey: "asc" },
        include: { members: true },
      });
      for (const conversation of conversations)
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${conversation.pairKey}, 0))`;
      const rows = await tx.$queryRaw<
        { passwordHash: string }[]
      >`SELECT "passwordHash" FROM users WHERE id=${userId}::uuid FOR UPDATE`;
      insist(
        rows[0]?.passwordHash === user.passwordHash,
        401,
        "Credentials changed. Sign in again.",
      );
      for (const conversation of conversations)
        for (const member of conversation.members)
          if (member.userId !== userId)
            await refresh(tx, member.userId, "conversations");
      await tx.conversation.deleteMany({
        where: { members: { some: { userId } } },
      });
      await tx.user.delete({ where: { id: userId } });
    });
    onRevoke(userId);
    audit("account_deleted", userId);
    res
      .clearCookie(a.cookie, a.options)
      .clearCookie(a.csrfCookie, a.options)
      .sendStatus(204);
  });
  return router;
}
