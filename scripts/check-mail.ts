import "dotenv/config";
import { readMailSettings } from "../apps/server/src/config";
import { checkMailConnection } from "../apps/server/src/mail";

try {
  const config = readMailSettings(process.env);
  await checkMailConnection(config);
  console.info(
    "SMTP connection and authentication succeeded. No email was sent. Sender approval and inbox delivery must still be confirmed with your provider.",
  );
} catch (error) {
  const code = (error as { code?: string })?.code;
  // SMTP responses can contain account information: output only fixed diagnostics.
  const message =
    code === "EAUTH"
      ? "SMTP authentication failed. Check the provider username and SMTP/app password."
      : code === "ETIMEDOUT" ||
          code === "ESOCKET" ||
          code === "ECONNECTION" ||
          code === "EDNS"
        ? "SMTP connection failed. Check the host, port, TLS settings and network access."
        : "SMTP is not ready. Set MAIL_MODE=smtp and complete SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD and an approved MAIL_FROM in .env.";
  console.error(message);
  process.exitCode = 1;
}
