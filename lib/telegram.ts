import { Api, TelegramClient, password, sessions, utils, Logger, WebSocketTransport } from "teleproto";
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

const codeFor = (error: unknown) => {
  const code = (error as { errorMessage?: unknown } | null)?.errorMessage;
  if (typeof code !== "string") return "";
  if (code.startsWith("RECAPTCHA_CHECK_")) return "RECAPTCHA_REQUIRED";
  return /^[A-Z][A-Z_]{2,55}(?:_\d{1,5})?$/.test(code) ? code : "";
};

function makeTelegramClient(settings: TelegramSession, session: sessions.StringSession, webSocket: boolean, requestAttempts: number) {
  return new TelegramClient(session, settings.apiId, settings.apiHash, {
    connectionRetries: 1, requestRetries: requestAttempts, timeout: 10, floodSleepThreshold: 0,
    baseLogger: new Logger(LogLevel.NONE), autoReconnect: false,
    ...(webSocket ? { transport: new WebSocketTransport() } : {}),
  });
}

class TelegramTransportError extends PublicError {
  constructor() {
    super("Open Compose could not reach Telegram. Try again in a moment.", 502);
  }
}

async function withTelegram<T>(settings: TelegramSession, run: (client: TelegramClient, session: sessions.StringSession) => Promise<T>, requestAttempts = 1) {
  async function attempt(webSocket: boolean): Promise<T> {
    const session = new sessions.StringSession(settings.session);
    const client = makeTelegramClient(settings, session, webSocket, requestAttempts);
    const timer = setTimeout(() => { void client.destroy().catch(() => {}); }, 28_000);
    try {
      try {
        await client.connect();
        if (!client.connected) throw new TelegramTransportError();
      } catch (error) {
        if (codeFor(error)) throw error;
        console.warn("Telegram connection failed", { transport: webSocket ? "wss" : "tcp", type: error instanceof Error ? error.name : "Unknown" });
        throw new TelegramTransportError();
      }
      return await run(client, session);
    } finally {
      clearTimeout(timer);
      await client.destroy().catch(() => {});
    }
  }

  const preferWebSocket = process.env.VERCEL === "1";
  try {
    return await attempt(preferWebSocket);
  } catch (error) {
    // Retry transport establishment only. A sent login code or message is never retried here.
    if (!(error instanceof TelegramTransportError)) throw error;
    return attempt(!preferWebSocket);
  }
}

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
    // Teleproto handles DC redirects only when an additional request attempt is available.
    }, 3);
  } catch (error) {
    if (error instanceof PublicError) throw error;
    const code = codeFor(error);
    console.warn("Telegram sendCode rejected", { code: code || "UNKNOWN", type: error instanceof Error ? error.name : "Unknown" });
    if (code.includes("FLOOD")) throw new PublicError("Telegram has limited sign-in attempts. Wait and try again.", 429);
    if (code === "API_ID_INVALID") throw new PublicError("Telegram rejected the API ID and hash as a pair. Use the values from the same app at my.telegram.org.");
    if (code === "PHONE_NUMBER_INVALID") throw new PublicError("Telegram rejected the phone number. Enter the number registered to your Telegram account, with its international prefix.");
    if (code === "PHONE_NUMBER_BANNED") throw new PublicError("Telegram blocked sign-in for this number.");
    if (code === "RECAPTCHA_REQUIRED" || code === "UPDATE_APP_TO_LOGIN" || code === "SMS_CODE_CREATE_FAILED") {
      throw new PublicError("Telegram did not offer a login code for this connection (" + code + ").", 409);
    }
    throw new PublicError("Telegram could not send a login code" + (code ? " (" + code + ")" : "") + ".", 502);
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

function historyMessage(message: Api.TypeMessage) {
  if (message instanceof Api.MessageEmpty) return { id: message.id, unavailable: true };
  const reply = message.replyTo instanceof Api.MessageReplyHeader ? message.replyTo : undefined;
  return {
    id: message.id, text: message.message, sender: message.senderId?.toString(),
    date: new Date(message.date * 1000).toISOString(), replyToMessageId: reply?.replyToMsgId,
    replyToChatId: reply?.replyToPeerId && utils.getPeerId(reply.replyToPeerId),
  };
}

export async function telegramMessages(settings: TelegramSession, chat: string, options: {
  limit: number; beforeMessageId?: number; maxResponseChars: number;
}) {
  return withTelegram(settings, async client => {
    const entity = await resolveChat(client, chat);
    const messages: ReturnType<typeof historyMessage>[] = [];
    let responseChars = 2; // JSON array brackets
    const history = client.iterMessages(entity, { limit: options.limit, offsetId: options.beforeMessageId ?? 0 });
    for await (const message of history) {
      const item = historyMessage(message);
      const itemChars = JSON.stringify(item).length + (messages.length ? 1 : 0);
      if (responseChars + itemChars > options.maxResponseChars) {
        // The last returned ID keeps this message available on the next page.
        if (messages.length || !item.text) break;
        // Keep a cursor even if one message exceeds the entire response budget.
        const shortened = { ...item, text: "", textTruncated: true };
        const textBudget = options.maxResponseChars - responseChars - JSON.stringify(shortened).length;
        shortened.text = item.text.slice(0, Math.floor(textBudget / 6)); // A JSON-escaped code unit uses up to six characters.
        return [shortened];
      }
      messages.push(item);
      responseChars += itemChars;
    }
    return messages;
  });
}

export async function telegramSend(settings: TelegramSession, chat: string, text: string) {
  return withTelegram(settings, async client => {
    const message = await client.sendMessage(await resolveChat(client, chat), { message: text, parseMode: undefined, linkPreview: false });
    return { id: message.id };
  });
}
