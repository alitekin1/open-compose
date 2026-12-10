import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { simpleParser } from "mailparser";
import { z } from "zod";
import { PublicError } from "./errors";

const hostname = z.string().trim().min(1).max(253).regex(/^[a-z0-9][a-z0-9.-]*$/i, "Enter a hostname without a URL or port.");
export const mailSchema = z.object({
  label: z.string().trim().min(1).max(90).optional(),
  email: z.email().optional(),
  host: hostname,
  username: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(2048),
  imapPort: z.number().int().min(1).max(65535).default(993),
  smtpHost: hostname.optional(),
  smtpPort: z.number().int().min(1).max(65535).default(465),
  smtpStartTls: z.boolean().default(false),
}).transform((input, context) => {
  const email = z.email().safeParse(input.email ?? input.username);
  if (!email.success) {
    context.addIssue({ code: "custom", path: ["email"], message: "Enter the sender address in Advanced server settings." });
    return z.NEVER;
  }
  return { ...input, email: email.data, label: input.label ?? email.data };
});
export type MailSettings = z.infer<typeof mailSchema>;

async function withInbox<T>(settings: MailSettings, run: (client: ImapFlow) => Promise<T>) {
  const client = new ImapFlow({
    host: settings.host, port: settings.imapPort, secure: true,
    auth: { user: settings.username, pass: settings.password },
    connectionTimeout: 12_000, greetingTimeout: 10_000, socketTimeout: 25_000,
    logger: false, disableAutoIdle: true,
  });
  client.on("error", () => {});
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX", { readOnly: true });
    try {
      return await run(client);
    } finally {
      lock.release();
    }
  } finally {
    client.close();
  }
}

function smtp(settings: MailSettings) {
  return nodemailer.createTransport({
    host: settings.smtpHost || settings.host, port: settings.smtpPort,
    secure: !settings.smtpStartTls, requireTLS: settings.smtpStartTls,
    auth: { user: settings.username, pass: settings.password },
    connectionTimeout: 12_000, greetingTimeout: 10_000, socketTimeout: 25_000,
    disableFileAccess: true, disableUrlAccess: true,
  });
}

export async function verifyMail(settings: MailSettings) {
  try {
    await withInbox(settings, async () => {});
  } catch {
    throw new PublicError("IMAP sign-in failed. Check the hostname, TLS port, username, and password.");
  }
  const transport = smtp(settings);
  try {
    await transport.verify();
  } catch {
    throw new PublicError("SMTP sign-in failed. Check the outgoing server, port, and TLS settings.");
  } finally {
    transport.close();
  }
}

export async function listMail(settings: MailSettings, limit: number) {
  return withInbox(settings, async client => {
    const total = client.mailbox ? client.mailbox.exists : 0;
    if (!total) return [];
    const messages = await client.fetchAll(`${Math.max(1, total - limit + 1)}:${total}`, { envelope: true, uid: true });
    return messages.reverse().map(({ uid, envelope }) => ({
      uid, subject: envelope?.subject, from: envelope?.from, date: envelope?.date,
    }));
  });
}

export async function readMail(settings: MailSettings, uid: number) {
  return withInbox(settings, async client => {
    const message = await client.fetchOne(String(uid), { source: { maxLength: 768 * 1024 } }, { uid: true });
    if (!message || !message.source) throw new PublicError("This message could not be found in the inbox.");
    const parsed = await simpleParser(message.source, { skipImageLinks: true, skipHtmlToText: false });
    return { uid, from: parsed.from?.text, subject: parsed.subject, date: parsed.date, text: parsed.text?.slice(0, 60_000) };
  });
}

export async function sendMail(settings: MailSettings, to: string, subject: string, text: string) {
  const transport = smtp(settings);
  try {
    const sent = await transport.sendMail({ from: settings.email, to, subject, text });
    if (!sent.accepted.length) throw new PublicError("The outgoing server rejected the recipient.");
    return { messageId: sent.messageId, accepted: sent.accepted };
  } finally {
    transport.close();
  }
}
