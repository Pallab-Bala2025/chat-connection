import nodemailer from "nodemailer";
import type { MailSettings } from "./config";
export type Mail = { to: string; subject: string; text: string };
export type Mailer = { send(mail: Mail): Promise<void>; inbox: Mail[] };
function smtpTransport(config: MailSettings) {
  return nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_PORT === 465,
    requireTLS: config.SMTP_PORT !== 465,
    auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD },
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
}
export async function checkMailConnection(config: MailSettings) {
  if (config.MAIL_MODE !== "smtp")
    throw new Error("Set MAIL_MODE=smtp to enable real email delivery");
  const transport = smtpTransport(config);
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
}
export function createMailer(config: MailSettings): Mailer {
  const inbox: Mail[] = [];
  const transport = config.MAIL_MODE === "smtp" ? smtpTransport(config) : null;
  return {
    inbox,
    async send(mail) {
      if (transport)
        await transport.sendMail({ ...mail, from: config.MAIL_FROM });
      else {
        inbox.push(mail);
        if (inbox.length > 50) inbox.shift();
      }
    },
  };
}
