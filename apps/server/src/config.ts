import { z } from "zod";

const mailSchema = z.object({
  MAIL_MODE: z.enum(["smtp", "development"]).default("smtp"),
  SMTP_HOST: z.string().default(""),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_USER: z.string().default(""),
  SMTP_PASSWORD: z.string().default(""),
  MAIL_FROM: z.string().default("Haven <noreply@example.com>"),
});
export type MailSettings = z.infer<typeof mailSchema>;
export function readMailSettings(env: unknown): MailSettings {
  const c = mailSchema.parse(env);
  if (c.MAIL_MODE === "smtp") {
    if (!c.SMTP_HOST || !c.SMTP_USER || !c.SMTP_PASSWORD)
      throw new Error(
        "SMTP_HOST, SMTP_USER and SMTP_PASSWORD are required for email delivery",
      );
    if (!c.MAIL_FROM || /example\.com|REPLACE_|[\r\n]/i.test(c.MAIL_FROM))
      throw new Error(
        "MAIL_FROM must use your provider-approved sender address",
      );
  }
  return c;
}
export function localMailEnvironment(
  env: NodeJS.ProcessEnv,
  testing: boolean,
): NodeJS.ProcessEnv {
  if (testing) return { MAIL_MODE: "development" };
  return {
    MAIL_MODE: env.MAIL_MODE ?? "development",
    SMTP_HOST: env.SMTP_HOST,
    SMTP_PORT: env.SMTP_PORT,
    SMTP_USER: env.SMTP_USER,
    SMTP_PASSWORD: env.SMTP_PASSWORD,
    MAIL_FROM: env.MAIL_FROM,
  };
}
const schema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  APP_ORIGIN: z.url(),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//),
  DB_POOL_SIZE: z.coerce.number().int().min(1).max(30).default(10),
  AUTH_SECRET: z
    .string()
    .min(32)
    .refine((v) => !v.includes("REPLACE_"), "Replace the example secret"),
  TRUST_PROXY: z.coerce.number().int().min(0).max(2).default(0),
  TURN_URL: z.string().default(""),
  TURN_SECRET: z.string().default(""),
});
export type Config = z.infer<typeof schema>;
export function readConfig(env: NodeJS.ProcessEnv): Config {
  const c = schema.parse({
    ...env,
    APP_ORIGIN: env.APP_ORIGIN || env.RENDER_EXTERNAL_URL,
  });
  const origin = new URL(c.APP_ORIGIN);
  if (origin.origin !== c.APP_ORIGIN || origin.username || origin.password)
    throw new Error("APP_ORIGIN must be an origin without a path");
  if (c.NODE_ENV === "production" && origin.protocol !== "https:")
    throw new Error("Production requires HTTPS");
  if (Boolean(c.TURN_URL) !== Boolean(c.TURN_SECRET))
    throw new Error("TURN URL and secret must be set together");
  if (c.TURN_URL && !/^turns?:[^@\s]+$/.test(c.TURN_URL))
    throw new Error(
      "TURN_URL must be a TURN server URL without embedded credentials",
    );
  return c;
}
