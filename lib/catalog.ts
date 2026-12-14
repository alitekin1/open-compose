export const googleProducts = [
  { id: "gmail", name: "Gmail", logo: "gmail.svg", description: "Search, read, send, and label email in your Google inbox." },
  { id: "calendar", name: "Google Calendar", logo: "calendar.svg", description: "Find upcoming events and schedule time on your calendar." },
  { id: "drive", name: "Google Drive", logo: "drive.svg", description: "Find files and folders across your Google Drive." },
  { id: "docs", name: "Google Docs", logo: "docs.svg", description: "Read document text and create blank documents." },
  { id: "sheets", name: "Google Sheets", logo: "sheets.svg", description: "Read cells and update values in spreadsheets." },
  { id: "slides", name: "Google Slides", logo: "slides.svg", description: "Inspect presentations and list their slides." },
  { id: "forms", name: "Google Forms", logo: "forms.svg", description: "Read form questions and submitted responses." },
  { id: "contacts", name: "Google Contacts", logo: "contacts.png", description: "List contacts from your Google address book." },
  { id: "tasks", name: "Google Tasks", logo: "tasks.svg", description: "List task lists, find tasks, and add new ones." },
  { id: "chat", name: "Google Chat", logo: "chat.svg", description: "List spaces, read messages, and send replies." },
  { id: "meet", name: "Google Meet", logo: "meet.svg", description: "Create a meeting space and look up its details." },
  { id: "classroom", name: "Google Classroom", logo: "classroom.png", description: "List courses available to your Classroom account." },
  { id: "sites", name: "Google Sites", logo: "sites.svg", description: "List and search your Google Sites files." },
  { id: "youtube", name: "YouTube", logo: "youtube.png", description: "Search YouTube and read video metadata." },
  { id: "photos", name: "Google Photos", logo: "photos.svg", description: "List photos and videos created by this OAuth app." },
  { id: "analytics", name: "Google Analytics", logo: "analytics.webp", description: "List GA4 accounts and run a daily active-users report." },
  { id: "searchconsole", name: "Google Search Console", logo: "searchconsole.png", description: "List properties and query search performance." },
  { id: "appscript", name: "Google Apps Script", logo: "appscript.png", description: "Read the metadata for an Apps Script project." },
  { id: "adsense", name: "Google AdSense", logo: "adsense.svg", description: "List AdSense accounts available to your Google account." },
] as const;

export const googleIds = googleProducts.map(product => product.id);
export type GoogleProvider = (typeof googleIds)[number];

export const providers = [
  ...googleProducts.map(product => ({ ...product, category: "Google" as const, auth: "Google OAuth" })),
  { id: "mail", name: "Custom Email", category: "Email", auth: "IMAP / SMTP", description: "Connect a work, university, or self-hosted mailbox." },
  { id: "telegram", name: "Telegram", category: "Messaging", auth: "Phone sign-in", description: "Read chats and send messages using your Telegram account." },
  { id: "mcp", name: "Custom MCP Server", category: "MCP", auth: "Streamable HTTP", description: "Bring your own server and share its tools with selected agents." },
] as const;

export type Provider = (typeof providers)[number]["id"];
export const providerIds = [...googleIds, "mail", "telegram"] as const;
export type BuiltInProvider = (typeof providerIds)[number];

export function isGoogleProvider(id: Provider): id is GoogleProvider {
  return googleIds.some(product => product === id);
}

export const tools = [
  { name: "gmail_search", provider: "gmail", description: "Search messages using Gmail query syntax.", write: false },
  { name: "gmail_read", provider: "gmail", description: "Read a message by its Gmail message ID.", write: false },
  { name: "gmail_send", provider: "gmail", description: "Send a plain-text email from the selected Gmail account.", write: true },
  { name: "gmail_list_labels", provider: "gmail", description: "List Gmail labels and their IDs.", write: false },
  { name: "gmail_create_label", provider: "gmail", description: "Create a user label in Gmail.", write: true },
  { name: "gmail_modify_labels", provider: "gmail", description: "Add or remove labels on a Gmail message by message ID.", write: true },
  { name: "calendar_list_events", provider: "calendar", description: "List events on the primary calendar in a time range.", write: false },
  { name: "calendar_create_event", provider: "calendar", description: "Create an event on the primary calendar.", write: true },
  { name: "drive_list_files", provider: "drive", description: "List files and folders, with an optional Drive query.", write: false },
  { name: "docs_read", provider: "docs", description: "Read the plain text of a Google Doc by document ID.", write: false },
  { name: "docs_create", provider: "docs", description: "Create a blank Google Doc.", write: true },
  { name: "sheets_read", provider: "sheets", description: "Read values in an A1 range from a Google spreadsheet.", write: false },
  { name: "sheets_update", provider: "sheets", description: "Write a rectangle of raw values to a Google spreadsheet.", write: true },
  { name: "slides_list", provider: "slides", description: "List slides in a Google Slides presentation.", write: false },
  { name: "forms_get", provider: "forms", description: "Read a Google Form and its questions.", write: false },
  { name: "forms_list_responses", provider: "forms", description: "List responses to a Google Form.", write: false },
  { name: "contacts_list", provider: "contacts", description: "List people in Google Contacts.", write: false },
  { name: "tasks_list_tasklists", provider: "tasks", description: "List Google Tasks lists and the IDs needed to use them.", write: false },
  { name: "tasks_list", provider: "tasks", description: "List tasks in a Google Tasks list.", write: false },
  { name: "tasks_create", provider: "tasks", description: "Add a task to a Google Tasks list.", write: true },
  { name: "chat_list_spaces", provider: "chat", description: "List Google Chat spaces and their resource names.", write: false },
  { name: "chat_read_messages", provider: "chat", description: "Read recent messages in a Google Chat space.", write: false },
  { name: "chat_send_message", provider: "chat", description: "Send a text message to a Google Chat space.", write: true },
  { name: "meet_get_space", provider: "meet", description: "Read details for a Google Meet space by meeting code.", write: false },
  { name: "meet_create_space", provider: "meet", description: "Create a Google Meet space and return the meeting link.", write: true },
  { name: "classroom_list_courses", provider: "classroom", description: "List courses visible to the selected Google Classroom account.", write: false },
  { name: "sites_list", provider: "sites", description: "List Google Sites files visible to the selected account.", write: false },
  { name: "youtube_search", provider: "youtube", description: "Search YouTube for videos by keyword.", write: false },
  { name: "photos_list_media", provider: "photos", description: "List Google Photos media created by this OAuth app.", write: false },
  { name: "analytics_list_accounts", provider: "analytics", description: "List Google Analytics accounts and GA4 properties.", write: false },
  { name: "analytics_daily_active_users", provider: "analytics", description: "Report daily active users for a GA4 property.", write: false },
  { name: "searchconsole_list_properties", provider: "searchconsole", description: "List Search Console properties available to the account.", write: false },
  { name: "searchconsole_query", provider: "searchconsole", description: "Report top queries for a Search Console property over a date range.", write: false },
  { name: "appscript_get_project", provider: "appscript", description: "Read project metadata from the Apps Script API.", write: false },
  { name: "adsense_list_accounts", provider: "adsense", description: "List AdSense accounts available to the selected user.", write: false },
  { name: "mail_list_messages", provider: "mail", description: "List recent inbox messages with their IMAP UIDs.", write: false },
  { name: "mail_read_message", provider: "mail", description: "Read a plain-text message from the inbox by UID.", write: false },
  { name: "mail_send", provider: "mail", description: "Send a plain-text email using your mailbox’s SMTP server.", write: true },
  { name: "telegram_list_chats", provider: "telegram", description: "List chats with the references needed to read or send messages.", write: false },
  { name: "telegram_read_messages", provider: "telegram", description: "Read chat history from newest to oldest, including reply IDs when available. Start without a cursor, then pass the last message's id as before_message_id for the next page. Continue until the result is an empty array.", write: false },
  { name: "telegram_send_message", provider: "telegram", description: "Send a text message to a Telegram chat.", write: true },
] as const;

export type CustomToolSummary = { name: string; description: string; write: boolean };

export type Connection = {
  id: string;
  label: string;
  account: string;
  providers: Provider[];
  createdAt: string;
  mcpTools?: CustomToolSummary[];
};

export type AgentKey = {
  id: string;
  name: string;
  prefix: string;
  providers: BuiltInProvider[];
  customServerIds?: string[];
  write: boolean;
  createdAt: string;
  lastUsed: string | null;
};

export type Activity = {
  id: number | string;
  action: string;
  subject: string;
  status: "success" | "error";
  createdAt: string;
};

export type Workspace = {
  connections: Connection[];
  keys: AgentKey[];
  activity: Activity[];
  endpoint: string;
  googleReady: boolean;
  telegramReady: boolean;
};
