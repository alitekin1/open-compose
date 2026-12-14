# Open Compose

Open Compose gives a self-hosted workspace one MCP endpoint for Google products, IMAP/SMTP mailboxes, Telegram, and custom Streamable HTTP MCP servers. Connect accounts in the dashboard, give each agent a scoped key, and manage the connections centrally.

## Run locally

Requires Node.js 22.13 or later and npm. Google connections also require [gogcli](https://github.com/openclaw/gogcli/releases) v0.48.3 or later on the Open Compose host.

```bash
npm ci
npm run dev
```

Open [the workspace](http://127.0.0.1:3000). For a production build, run `npm run build` and then `npm start`. Copy `.env.example` to `.env.local` to change the defaults. If you change the port, update both Next's port and `OPEN_COMPOSE_URL`.

## Deploy to Vercel

[![Deploy to Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Falitekin1%2Fopen-compose&env=OPEN_COMPOSE_CONVEX_URL,OPEN_COMPOSE_CONVEX_SECRET,OPEN_COMPOSE_KEY,OPEN_COMPOSE_ADMIN_PASSWORD&envLink=https%3A%2F%2Fgithub.com%2Falitekin1%2Fopen-compose%23deploy-to-vercel)

1. Clone the repository and run `npm ci`. Create a dedicated Convex project with `npx convex dev --once`, then deploy it with `npx convex deploy`. Copy the production deployment URL ending in `.convex.cloud`.
2. Generate two independent 64-character hex values with `openssl rand -hex 32`. Set one as `OPEN_COMPOSE_CONVEX_SECRET` on your production Convex deployment. Keep the second as the encryption key.
3. Use the deploy button or import the repository into Vercel. Add the production environment variables below. Vercel installs the pinned Linux build of gogcli and checks its SHA-256 during the build.

| Vercel variable | Value |
| --- | --- |
| `OPEN_COMPOSE_CONVEX_URL` | Production Convex URL from step 1 |
| `OPEN_COMPOSE_CONVEX_SECRET` | Same secret configured on Convex in step 2 |
| `OPEN_COMPOSE_KEY` | Second hex value from step 2, kept stable across redeployments |
| `OPEN_COMPOSE_ADMIN_PASSWORD` | Your unique dashboard password of at least 16 characters |
| `OPEN_COMPOSE_URL` | Optional. Set to your HTTPS origin for a custom domain. The default comes from Vercel. |

4. Open your production URL and sign in with the dashboard password. For Google, register the hosted callback shown in **Settings** on your Web OAuth client, then upload that client's JSON. Add your connections and use **MCP access** to get the hosted MCP URL and issue an agent key.

The hosted workspace starts empty. Convex stores account metadata, encrypted credentials, OAuth state, and hashes of agent keys. SQLite remains the default for local installations. Keep a backup of the encryption key alongside any Convex data export.

## Connect accounts

| Integration | Setup | Agent tools |
| --- | --- | --- |
| Google products | One Google OAuth flow through gogcli | 19 integrations including Gmail, Drive, Calendar, Docs, Sheets, Tasks, and Meet |
| Custom Email | Hostname, email, username, and password | List and read inbox mail, send SMTP mail |
| Telegram | Telegram API credentials, phone number, and login code | List chats, read paginated chat history, and send messages |
| Custom MCP Server | MCP URL, optional Bearer token or API key header | Tools discovered from the server |

### Google

1. Enable the APIs you plan to use in your Google Cloud project and configure its consent screen. Add the account as a test user when the project is in testing mode.
2. Create an OAuth client and import its JSON in **Settings**. For automatic browser sign-in, choose a **Web application** client and add the callback URL shown in Settings before downloading its JSON. For a **Desktop app** client, the dashboard asks you to paste the full callback URL after consent.
3. Choose a Google integration from **Connections → Google**. Select individual products or **Select all**, then complete consent once for the selection. Gmail requests permission to read, send, and modify messages, including their labels. Reconnect Gmail to upgrade an older grant. Drive uses a read-only scope, and selecting Docs also allows creating app-managed files.

Open Compose opens Google in the default browser on a local macOS or Linux workspace. For other setups, copy the sign-in link to a regular browser. If Google reports `access_denied` and your project is in Testing, add the account under [Google Auth Platform → Audience → Test users](https://console.cloud.google.com/auth/audience).

The catalog includes Gmail, Calendar, Drive, Docs, Sheets, Slides, Forms, Contacts, Tasks, Chat, Meet, Classroom, Sites, YouTube, Photos, Analytics, Search Console, Apps Script, and AdSense. Google Photos exposes app-created media. Some products also require a compatible Google account or property on the Google side. Google Keep and Groups use separate Workspace service-account setup in gogcli.

`GOOGLE_OAUTH_CLIENT_FILE` takes precedence over credentials imported in the dashboard. Each connection uses a separate gogcli home under the workspace data directory.

### Custom mail

The default configuration uses the same server for both IMAP TLS on port 993 and SMTP TLS on port 465. Enter your server (for example, `mail.bamelak.com`), username, and password. If the username is a full email address, Open Compose uses it as the sender address. For a short username, supply a sender address in Advanced server settings. If your provider requires an app password, enter that as the password. Open **Advanced server settings** for a separate SMTP host or STARTTLS, typically on port 587. Both servers are verified before the account is saved.

### Telegram

Register an application at [my.telegram.org](https://my.telegram.org/apps). Add its API ID and hash in **Settings** or set `TELEGRAM_API_ID` and `TELEGRAM_API_HASH` in the environment. These environment values take precedence. Choose **Telegram** in Connections, enter your international phone number, and enter the login code and two-step verification password if required.

`telegram_read_messages` returns a JSON array from newest to oldest. It defaults to 10 messages and accepts `limit` up to 200. To continue, pass the last returned `id` as `before_message_id` with the same `chat` and `connectionId` you used for the previous page. The cursor is exclusive. Long messages can shorten a page, so continue until the tool returns `[]`. If one message exceeds the response limit on its own, it returns with `textTruncated: true`. Replies include `replyToMessageId` when available and `replyToChatId` when Telegram supplies a separate chat reference.

### Custom MCP servers and additional accounts

Choose **Custom MCP Server** in **Connections**, enter the full Streamable HTTP URL and any credentials, then select **Verify and add server**. Open a connected server’s details to refresh its tools. Open Compose gives each server’s tools unique names and forwards calls through its shared MCP endpoint. Choose individual servers when you create an agent key. Read-only keys can use upstream tools marked read-only. Other tools require write access.

To connect another account or server, select **Add** on the connected integration card. **Manage** lists the separate connections.

## Connect an agent

1. In **MCP access**, create a key and select the allowed services, or open an existing key and choose **Edit permissions**. Newly issued keys default to read-only access.
2. Add the workspace's Streamable HTTP endpoint to the agent's MCP client. Use the URL and configuration shown in MCP access, or set the `Authorization` header to `Bearer <agent-key>`. Clients can also use `X-API-Key` with the raw key.
3. If the agent can use multiple accounts for a service, call `list_connections` to obtain the `connectionId` for tool calls.

For ChatGPT, open **Plugins → Add custom MCP server**, enter the HTTPS MCP URL, and choose **OAuth**. Select **Client ID Metadata Document (CIMD)** or **Dynamic Client Registration (DCR)** when asked. On the Open Compose authorization page, paste a dedicated agent key with the permissions you want to grant. Revoking the key also invalidates its OAuth tokens.

For Nod Desktop, use **Apps → Connect MCP**. Paste the MCP endpoint, choose **Access token** and paste the raw `oc_…` key, or choose **API key** to send it in `X-API-Key`.

When the agent runs on the same host, the default endpoint is `http://127.0.0.1:3000/mcp`. For remote clients, use an HTTPS reverse proxy that preserves the public Host header, set `OPEN_COMPOSE_URL` to the public origin, and set a unique `OPEN_COMPOSE_ADMIN_PASSWORD` of at least 16 characters. The instance currently has one administrative workspace.

The dashboard displays each agent key once and stores its hash. Keys can be revoked independently. Activity records tool names and outcomes, with message content and arguments excluded. Disconnecting removes the local account from all issued keys. To end upstream access too, revoke the grant in your Google account or terminate the session from Telegram's device settings.

## Data

SQLite and encrypted provider credentials are stored in `.open-compose/` by default. Keep the data directory and its encryption key together for backups. With an environment-supplied `OPEN_COMPOSE_KEY`, retain that value separately and restore it alongside the directory.

## License

Project source is MIT. See [LICENSE](LICENSE). Google product marks are sourced from [Google Workspace](https://workspace.google.com/features/), [Google’s Brand Resource Center](https://about.google/brand-resource-center/products-and-services/), and the corresponding product sites. The AdSense mark is from [Simple Icons](https://github.com/simple-icons/simple-icons).
