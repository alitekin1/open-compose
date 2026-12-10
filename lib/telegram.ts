import { Api, TelegramClient, password, sessions, Logger } from "teleproto";
import { LogLevel } from "teleproto/extensions/Logger";
import { randomUUID } from "node:crypto";
import { addConnection, getSetting, saveFlow, takeFlow } from "./storage";
import { PublicError } from "./errors";

export type TelegramCredentials = { apiId: number; apiHash: string };
export type TelegramSession = TelegramCredentials & { session: string };
type TelegramFlow = TelegramSession & { phone: string; hash: string; needsPassword: boolean; expires: number; attempts: number };

export async function telegramCredentials() {
  const apiId = Number(process.env.TELEGRAM_API_ID);
  const apiHash = process.env.TELEGRAM_API_HASH;
  if (Number.isSafeInteger(apiId) && apiId > 0 && apiHash && /^[a-f0-9]{32}$/i.test(apiHash)) return { apiId, apiHash };
  return getSetting<TelegramCredentials>("telegram-client");
}

async function withTelegram<T>(settings: TelegramSession, run: (client: TelegramClient, session: sessions.StringSession) => Promise<T>) {
  const session = new sessions.StringSession(settings.session);
  const client = new TelegramClient(session, settings.apiId, settings.apiHash, {
    connectionRetries: 1, requestRetries: 1, timeout: 12, floodSleepThreshold: 0,
    baseLogger: new Logger(LogLevel.NONE), autoReconnect: false,
  });
  const timer = setTimeout(() => { void client.destroy().catch(() => {}); }, 35_000);
  try {
    await client.connect();
    return await run(client, session);
  } finally {
    clearTimeout(timer);
    await client.destroy().catch(() => {});
  }
}

const codeFor = (error: unknown) => (error as { errorMessage?: string } | null)?.errorMessage || "";

export async function beginTelegram(phone: string) {
  const credentials = await telegramCredentials();
  if (!credentials) throw new PublicError("Set your Telegram API ID and hash in Settings first.");
  const id = randomUUID();
  try {
    return await withTelegram({ ...credentials, session: "" }, async (client, session) => {
      const result = await client.sendCode(credentials, phone);
      if (result.emailRequired) throw new PublicError("Telegram requires email setup for this number. Complete it in the official app and try again.");
      await saveFlow("telegram:" + id, {
        ...credentials, phone, hash: result.phoneCodeHash, session: session.save(), needsPassword: false, expires: Date.now() + 10 * 60_000, attempts: 0,
      } satisfies TelegramFlow);
      return { id, delivery: result.emailCodeSent ? "email" : result.isCodeViaApp ? "Telegram" : "your phone" };
    });
  } catch (error) {
    if (error instanceof PublicError) throw error;
    if (codeFor(error).includes("FLOOD")) throw new PublicError("Telegram has limited sign-in attempts. Wait and try again.", 429);
    throw new PublicError("Telegram could not send a code. Check the phone number and Telegram API credentials.", 502);
  }
}

export async function finishTelegram(id: string, input: { code?: string; password?: string }) {
  const key = "telegram:" + id;
  const flow = await takeFlow<TelegramFlow>(key);
  if (!flow || flow.expires <= Date.now() || flow.attempts >= 5) throw new PublicError("This sign-in attempt expired. Request a new code.");
  flow.attempts += 1;
  return withTelegram(flow, async (client, session) => {
    try {
      let result: Api.auth.TypeAuthorization;
      if (flow.needsPassword) {
        if (!input.password) throw new PublicError("Enter your Telegram two-step verification password.");
        const current = await client.invoke(new Api.account.GetPassword());
        result = await client.invoke(new Api.auth.CheckPassword({ password: await password.computeCheck(current, input.password) }));
      } else {
        if (!input.code) throw new PublicError("Enter your Telegram login code.");
        result = await client.invoke(new Api.auth.SignIn({
          phoneNumber: flow.phone, phoneCodeHash: flow.hash, phoneCode: input.code,
        }));
      }
      if (!(result instanceof Api.auth.Authorization) || !(result.user instanceof Api.User)) {
        throw new PublicError("Sign in to an existing Telegram account.");
      }
      const user = result.user;
      const label = [user.firstName, user.lastName].filter(Boolean).join(" ") || "Telegram account";
      await addConnection({ id, label, account: user.username ? "@" + user.username : flow.phone, providers: ["telegram"] }, {
        apiId: flow.apiId, apiHash: flow.apiHash, session: session.save(),
      } satisfies TelegramSession);
      return { needsPassword: false };
    } catch (error) {
      const code = codeFor(error);
      if (code === "SESSION_PASSWORD_NEEDED") {
        await saveFlow(key, { ...flow, session: session.save(), needsPassword: true });
        return { needsPassword: true };
      }
      if (code === "PHONE_CODE_EXPIRED") throw new PublicError("The Telegram code expired. Request a new code.");
      await saveFlow(key, { ...flow, session: session.save() });
      if (error instanceof PublicError) throw error;
      if (code === "PASSWORD_HASH_INVALID") throw new PublicError("The two-step verification password is incorrect.");
      if (code === "PHONE_CODE_INVALID") throw new PublicError("The login code is incorrect. Check Telegram for the latest code.");
      throw new PublicError("Telegram could not finish sign-in. Try again or request a new code.", 502);
    }
  });
}

export async function telegramChats(settings: TelegramSession, limit: number) {
  return withTelegram(settings, async client => {
    const dialogs = await client.getDialogs({ limit });
    return dialogs.map(chat => ({ id: chat.id?.toString(), name: chat.title }));
  });
}

async function resolveChat(client: TelegramClient, chat: string) {
  if (chat.startsWith("@")) return client.getInputEntity(chat);
  const dialogs = await client.getDialogs({ limit: 100 });
  const dialog = dialogs.find(item => item.id?.toString() === chat);
  if (!dialog?.inputEntity) throw new PublicError("Chat not found. Use an ID from telegram_list_chats or a public @username.");
  return dialog.inputEntity;
}

export async function telegramMessages(settings: TelegramSession, chat: string, limit: number) {
  return withTelegram(settings, async client => {
    const messages = await client.getMessages(await resolveChat(client, chat), { limit });
    return messages.map(message => ({
      id: message.id, text: message.message, sender: message.senderId?.toString(),
      date: new Date(message.date * 1000).toISOString(),
    }));
  });
}

export async function telegramSend(settings: TelegramSession, chat: string, text: string) {
  return withTelegram(settings, async client => {
    const message = await client.sendMessage(await resolveChat(client, chat), { message: text, parseMode: undefined, linkPreview: false });
    return { id: message.id };
  });
}
