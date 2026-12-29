import "server-only";
import nodemailer from "nodemailer";

// The office mailbox, from the environment settings (see .env.example).
const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, INVOICE_FROM_EMAIL } = process.env;

export const mailReady = () => !!(SMTP_HOST && SMTP_USER && SMTP_PASSWORD);
export const mailFrom = () => INVOICE_FROM_EMAIL || SMTP_USER || "";

export async function sendMail(mail: {
  fromName: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
  attachments: { filename: string; content: Buffer; contentType: string }[];
}) {
  const port = Number(SMTP_PORT || 465);
  const transport = nodemailer.createTransport({
    host: SMTP_HOST,
    port,
    secure: port === 465,
    // Never send the password or an invoice over an open connection, except to a server on this machine (tests).
    requireTLS: port !== 465 && SMTP_HOST !== "localhost",
    auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  const { fromName, ...rest } = mail;
  return transport.sendMail({ ...rest, from: { name: fromName, address: mailFrom() } });
}
