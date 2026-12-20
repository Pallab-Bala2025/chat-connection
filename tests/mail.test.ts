import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  localMailEnvironment,
  readMailSettings,
} from "../apps/server/src/config";
const smtp = vi.hoisted(() => ({
  verify: vi.fn(),
  close: vi.fn(),
  sendMail: vi.fn(),
  create: vi.fn(),
}));
vi.mock("nodemailer", () => ({ default: { createTransport: smtp.create } }));
import { checkMailConnection } from "../apps/server/src/mail";

describe("local SMTP configuration", () => {
  const env = {
    MAIL_MODE: "smtp",
    SMTP_HOST: "smtp.example.org",
    SMTP_PORT: "587",
    SMTP_USER: "sender@example.org",
    SMTP_PASSWORD: "disposable-test-only",
    MAIL_FROM: "Haven <sender@example.org>",
  };
  beforeEach(() => {
    vi.clearAllMocks();
    smtp.create.mockReturnValue(smtp);
    smtp.verify.mockResolvedValue(true);
  });
  it("passes local mail settings through and isolates browser tests from real email", () => {
    expect(localMailEnvironment(env, false)).toEqual(env);
    expect(localMailEnvironment(env, true)).toEqual({
      MAIL_MODE: "development",
    });
    expect(readMailSettings(localMailEnvironment({}, false)).MAIL_MODE).toBe(
      "development",
    );
  });
  it("fails closed for missing SMTP credentials or a placeholder sender", () => {
    expect(() => readMailSettings({ ...env, SMTP_PASSWORD: "" })).toThrow(
      "required",
    );
    expect(() =>
      readMailSettings({ ...env, MAIL_FROM: "Haven <noreply@example.com>" }),
    ).toThrow("sender");
  });
  it("checks TLS-protected SMTP authentication without sending email", async () => {
    await checkMailConnection(readMailSettings(env));
    expect(smtp.create).toHaveBeenCalledWith(
      expect.objectContaining({
        secure: false,
        requireTLS: true,
        logger: false,
        debug: false,
      }),
    );
    expect(smtp.verify).toHaveBeenCalledOnce();
    expect(smtp.close).toHaveBeenCalledOnce();
    expect(smtp.sendMail).not.toHaveBeenCalled();
    await checkMailConnection(readMailSettings({ ...env, SMTP_PORT: "465" }));
    expect(smtp.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ secure: true }),
    );
  });
});
