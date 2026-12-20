import { z } from "zod";
export const username = z
  .string()
  .trim()
  .min(3)
  .max(24)
  .regex(
    /^[a-zA-Z0-9_]+$/,
    "Use letters, numbers and underscores for your username",
  )
  .transform((s) => s.toLowerCase());
export const password = z
  .string()
  .min(12, "Use at least 12 characters")
  .max(128);
export const registration = z.object({ username, password }).strict();
export const login = z
  .object({
    username,
    password: z.string().min(1).max(128),
    label: z.string().max(80).default("Web browser"),
  })
  .strict();
export type Profile = { id: string; username: string; displayName: string };
