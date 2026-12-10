"use client";
import { ArrowRight, ExternalLink, KeyRound, LoaderCircle, Plug, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState, type FormEvent, type ReactNode } from "react";
import { googleIds, googleProducts, isGoogleProvider, providerIds, providers, type AgentKey, type BuiltInProvider, type Connection, type GoogleProvider, type Provider, type Workspace } from "@/lib/catalog";
import { googleSignInErrors, type GoogleSignInResult } from "@/lib/google-sign-in";
import { Button, CopyButton, ProviderIcon, TextField } from "./ui";

export async function api<T = { ok: true }>(action: string, value?: unknown): Promise<T> {
  const response = await fetch("/api/" + action, value === undefined ? { cache: "no-store" } : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || "Something went wrong."), { status: response.status });
  return result as T;
}

function formValues(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget).entries());
}

function useOperation() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (operation: () => Promise<void>) => {
    if (busy) return;
    setError("");
    setBusy(true);
    try { await operation(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Something went wrong."); }
    finally { setBusy(false); }
  };
  return { busy, error, setError, run };
}

function Submit({ busy, children, icon }: { busy: boolean; children: ReactNode; icon?: ReactNode }) {
  return <Button variant="primary" type="submit" disabled={busy}>{busy ? <LoaderCircle size={15} className="spin" /> : icon}{busy ? "Working…" : children}</Button>;
}

export function FormError({ error }: { error: string }) {
  return error ? <p className="form-error" role="alert">{error}</p> : null;
}

function StepRail({ stage, labels }: { stage: number; labels: [string, string] }) {
  return <div className="steps" aria-label="Connection progress">
    {labels.map((label, index) => <div key={label} aria-current={index === stage ? "step" : undefined} className={index === stage ? "current" : index < stage ? "done" : ""}><span>{index + 1}</span>{label}</div>)}
  </div>;
}

export function ConnectPicker({ select }: { select: (id: Provider) => void }) {
  return <div className="picker">
    {providers.map(provider => <button key={provider.id} type="button" className="picker-row" onClick={() => select(provider.id)}>
      <ProviderIcon provider={provider.id} /><span><strong>{provider.name}</strong><small>{provider.auth}</small></span><ArrowRight size={16} />
    </button>)}
  </div>;
}

export function ConnectForm({ provider, workspace, done }: { provider: Provider; workspace: Workspace; done: (message: string) => Promise<void> }) {
  if (provider === "mail") return <MailForm done={done} />;
  if (provider === "mcp") return <CustomServerForm done={done} />;
  if (provider === "telegram") {
    return workspace.telegramReady ? <TelegramForm done={done} /> : <SetupNeeded service="Telegram" />;
  }
  return workspace.googleReady ? <GoogleForm done={done} /> : <SetupNeeded service="Google" />;
}

function CustomServerForm({ done }: { done: (message: string) => Promise<void> }) {
  const operation = useOperation();
  const [auth, setAuth] = useState<"none" | "bearer" | "api-key">("none");
  return <form className="form-stack" onSubmit={event => {
    const data = formValues(event);
    void operation.run(async () => {
      await api("mcp-connect", {
        ...data,
        auth,
        url: String(data.url).trim(),
        token: auth === "bearer" ? String(data.token).trim().replace(/^Bearer\s+/i, "") : data.token,
      });
      await done("MCP server connected.");
    });
  }}>
    <TextField name="name" label="Server name" placeholder="Internal tools" maxLength={80} required />
    <TextField name="url" type="url" label="MCP endpoint URL" placeholder="https://tools.example.com/mcp" required spellCheck={false} autoCapitalize="none" />
    <label className="field">Authentication
      <select value={auth} onChange={event => setAuth(event.target.value as typeof auth)}>
        <option value="none">None</option><option value="bearer">Access token (Bearer)</option><option value="api-key">API key header</option>
      </select>
    </label>
    {auth === "api-key" && <TextField name="header" label="API key header name" defaultValue="X-API-Key" required spellCheck={false} />}
    {auth !== "none" && <TextField key={auth} name="token" label={auth === "bearer" ? "Access token" : "API key"} type="password" autoComplete="off" maxLength={8192} required />}
    <FormError error={operation.error} />
    <div className="form-actions"><Submit busy={operation.busy} icon={<Plug size={15} />}>Verify and add server</Submit></div>
  </form>;
}

function SetupNeeded({ service }: { service: string }) {
  return <div className="setup-notice">
    <span className="empty-icon"><KeyRound size={18} /></span>
    <div><strong>Set up {service} to continue</strong><p>{service === "Google" ? "Import your Google OAuth client JSON to enable sign-in across Google products." : "Add your Telegram API ID and hash to enable phone sign-in."}</p></div>
    <Link href="/settings" className="btn primary">Open settings <ArrowRight size={14} /></Link>
  </div>;
}

function MailForm({ done }: { done: (message: string) => Promise<void> }) {
  const op = useOperation();
  const [startTls, setStartTls] = useState(false);
  const advanced = useRef<HTMLDetailsElement>(null);
  return <form className="form-stack" onSubmit={event => {
    const data = formValues(event);
    void op.run(async () => {
      const username = String(data.username).trim();
      const email = String(data.email ?? "").trim();
      if (!email && !username.includes("@")) {
        if (advanced.current) advanced.current.open = true;
        throw new Error("Enter the sender address in Advanced server settings when using a short username.");
      }
      await api("mail-connect", { ...data, username, email: email || undefined, label: String(data.label ?? "").trim() || undefined, smtpHost: data.smtpHost || undefined, imapPort: Number(data.imapPort), smtpPort: Number(data.smtpPort), smtpStartTls: startTls });
      await done("Mailbox connected.");
    });
  }}>
    <TextField name="host" label="Mail server" placeholder="mail.company.com" required autoCapitalize="none" spellCheck={false} />
    <div className="field-pair">
      <TextField name="username" label="Username" autoComplete="username" placeholder="you@company.com" required />
      <TextField name="password" type="password" label="Password" autoComplete="current-password" required />
    </div>
    <details className="advanced" ref={advanced}>
      <summary>Advanced server settings</summary>
      <div className="advanced-body form-stack">
        <TextField name="email" type="email" label="Sender address" placeholder="you@company.com" />
        <TextField name="label" label="Account name" placeholder="Use the sender address" maxLength={90} />
        <TextField name="smtpHost" label="Outgoing server" placeholder="Use the mail server above" autoCapitalize="none" />
        <div className="field-pair">
          <TextField name="imapPort" label="IMAP TLS port" type="number" defaultValue={993} min={1} max={65535} required />
          <TextField key={String(startTls)} name="smtpPort" label="SMTP port" type="number" defaultValue={startTls ? 587 : 465} min={1} max={65535} required />
        </div>
        <label className="check"><input type="checkbox" checked={startTls} onChange={event => setStartTls(event.target.checked)} />Use STARTTLS for SMTP</label>
      </div>
    </details>
    <FormError error={op.error} />
    <div className="form-actions"><Submit busy={op.busy} icon={<Plug size={15} />}>Verify and connect</Submit></div>
  </form>;
}

type GoogleFlowLink = { id: string; url: string; automatic: boolean; systemBrowser: boolean };

function GoogleForm({ done }: { done: (message: string) => Promise<void> }) {
  const op = useOperation();
  const [email, setEmail] = useState("");
  const [selected, setSelected] = useState<GoogleProvider[]>([...googleIds]);
  const [flow, setFlow] = useState<GoogleFlowLink>();
  const [status, setStatus] = useState<GoogleSignInResult>("pending");
  const connected = useEffectEvent(() => done("Google account connected."));
  useEffect(() => {
    if (!flow?.automatic || status !== "pending") return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function check(id: string) {
      let next: GoogleSignInResult = "pending";
      try {
        next = (await api<{ status: GoogleSignInResult }>("google-status", { id })).status;
      } catch {
        // Retry transient failures while Google is handling consent.
      }
      if (!active) return;
      if (next === "pending") timer = setTimeout(() => void check(id), 1600);
      else if (next === "connected") await connected();
      else setStatus(next);
    }
    void check(flow.id);
    return () => { active = false; clearTimeout(timer); };
  }, [flow, status]);

  function restart() {
    if (!flow) return;
    void op.run(async () => {
      await api("cancel-sign-in", { id: flow.id, service: "google" });
      setFlow(undefined);
      setStatus("pending");
    });
  }

  return <form className="form-stack" onSubmit={event => {
    const data = formValues(event);
    void op.run(async () => {
      if (flow) {
        if (!flow.automatic) {
          await api("google-finish", { id: flow.id, redirect: data.redirect });
          await done("Google account connected.");
        }
        return;
      }
      const result = await api<GoogleFlowLink>("google-start", { email, selected });
      setFlow(result);
      if (result.systemBrowser) await api("google-launch", { id: result.id });
    });
  }}>
    <StepRail stage={flow ? 1 : 0} labels={["Choose services", "Authorize account"]} />
    {flow ? <>
      {status === "pending" && <>
        <p className="muted" role="status">{flow.automatic
          ? "Complete sign-in in your regular browser. This panel updates when Google returns."
          : "Complete sign-in in your regular browser. After Google redirects, copy the full URL from the address bar and paste it here."}</p>
        <div className="google-browser-actions">
          {flow.systemBrowser
            ? <Button disabled={op.busy} onClick={() => void op.run(async () => { await api("google-launch", { id: flow.id }); })}>
                Open in default browser <ExternalLink size={14} />
              </Button>
            : <a className="btn secondary inline-action" href={flow.url} target="_blank" rel="noreferrer">Open Google sign-in <ExternalLink size={14} /></a>}
          <CopyButton value={flow.url} label="Copy sign-in link" />
        </div>
        {!flow.automatic && <TextField name="redirect" type="url" label="Google callback URL" placeholder="http://127.0.0.1:…" required autoComplete="off" spellCheck={false} />}
      </>}
      <details className="advanced">
        <summary>Google blocks this sign-in</summary>
        <div className="advanced-body form-stack">
          <p className="muted">For <strong>disallowed_useragent</strong>, use the default browser or paste the sign-in link into Chrome, Safari, or Firefox.</p>
          <p className="muted">For <strong>access_denied</strong> on an app in Testing, add this Google account under <a href="https://console.cloud.google.com/auth/audience" target="_blank" rel="noreferrer">Audience → Test users</a> in Google Cloud, then start over.</p>
        </div>
      </details>
    </> : <>
      <TextField name="email" type="email" label="Google account" placeholder="you@gmail.com" value={email} onChange={event => setEmail(event.target.value)} required />
      <fieldset className="choices"><legend>Google products</legend>
        <div className="selection-bar">
          <span>{selected.length} of {googleIds.length} selected</span>
          <Button onClick={() => setSelected(selected.length === googleIds.length ? [] : [...googleIds])}>
            {selected.length === googleIds.length ? "Clear selection" : "Select all"}
          </Button>
        </div>
        <div className="product-options">
          {googleProducts.map(({ id, name }) => <label className="choice" key={id}><ProviderIcon provider={id} small />{name}
            <input type="checkbox" checked={selected.includes(id)} onChange={event => setSelected(event.target.checked ? [...selected, id] : selected.filter(item => item !== id))} />
          </label>)}
        </div>
        <small className="muted">Enable the matching APIs in Google Cloud before using these products.</small>
      </fieldset>
    </>}
    {status !== "pending" && status !== "connected" && <FormError error={status === "cancelled" ? "Google sign-in was cancelled." : googleSignInErrors[status]} />}
    <FormError error={op.error} />
    <div className="form-actions">
      {flow && <Button disabled={op.busy} onClick={restart}>Start over</Button>}
      {(!flow ? selected.length > 0 : !flow.automatic && status === "pending") &&
        <Submit busy={op.busy} icon={<ArrowRight size={15} />}>{flow ? "Finish connection" : "Continue with Google"}</Submit>}
    </div>
  </form>;
}

function TelegramForm({ done }: { done: (message: string) => Promise<void> }) {
  const op = useOperation();
  const [flow, setFlow] = useState<{ id: string; delivery: string; stage: "code" | "password" }>();
  const [phone, setPhone] = useState("");
  return <form className="form-stack" onSubmit={event => {
    const data = formValues(event);
    void op.run(async () => {
      if (!flow) {
        const result = await api<{ id: string; delivery: string }>("telegram-start", { phone: phone.replace(/[\s()-]/g, "") });
        setFlow({ ...result, stage: "code" });
        return;
      }
      const result = await api<{ needsPassword: boolean }>("telegram-finish", { id: flow.id, ...data });
      if (result.needsPassword) setFlow({ ...flow, stage: "password" });
      else await done("Telegram connected.");
    });
  }}>
    <StepRail stage={flow ? 1 : 0} labels={["Phone number", "Verify account"]} />
    {!flow && <TextField name="phone" label="Phone number" type="tel" placeholder="+1 202 555 0123" hint="Include your country calling code." autoComplete="tel" required value={phone} onChange={event => setPhone(event.target.value)} />}
    {flow?.stage === "code" && <TextField key="code" name="code" label="Login code" hint={`Check ${flow.delivery} for your verification code.`} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{4,8}" required />}
    {flow?.stage === "password" && <TextField key="password" name="password" type="password" label="Two-step verification password" autoComplete="current-password" required />}
    <FormError error={op.error} />
    <div className="form-actions">
      {flow && <Button disabled={op.busy} onClick={() => void op.run(async () => { await api("cancel-sign-in", { id: flow.id, service: "telegram" }); setFlow(undefined); })}>Start over</Button>}
      <Submit busy={op.busy} icon={<ArrowRight size={15} />}>{!flow ? "Send login code" : flow.stage === "password" ? "Connect account" : "Verify code"}</Submit>
    </div>
  </form>;
}

export function KeyForm({ done, connections, existing }: {
  done: (result?: { key: AgentKey; token: string }) => void; connections: Connection[]; existing?: AgentKey;
}) {
  const op = useOperation();
  const servers = connections.filter(connection => connection.providers.includes("mcp"));
  const [selected, setSelected] = useState<BuiltInProvider[]>(() => existing?.providers ?? providerIds.filter(id =>
    !isGoogleProvider(id) || ["gmail", "calendar", "drive"].includes(id) || connections.some(item => item.providers.includes(id)),
  ));
  const [selectedServers, setSelectedServers] = useState<string[]>(() => servers.map(server => server.id)
    .filter(id => existing?.customServerIds?.includes(id)));
  const [write, setWrite] = useState(existing?.write ?? false);
  return <form className="form-stack" onSubmit={event => {
    const data = formValues(event);
    const permissions = { name: data.name, providers: selected, customServerIds: selectedServers, write };
    void op.run(async () => {
      if (existing) {
        await api("key-update", { ...permissions, id: existing.id });
        done();
      } else {
        done(await api("key-create", permissions));
      }
    });
  }}>
    <TextField name="name" label="Key name" placeholder="Nod" defaultValue={existing?.name} required maxLength={80} />
    <fieldset className="choices"><legend>Allowed services</legend>
      <div className="selection-bar">
        <span>{selected.length} of {providerIds.length} selected</span>
        <Button onClick={() => setSelected(selected.length === providerIds.length ? [] : [...providerIds])}>
          {selected.length === providerIds.length ? "Clear selection" : "Select all"}
        </Button>
      </div>
      <div className="product-options">
      {providers.map(({ id, name }) => id === "mcp" ? null : <label className="choice" key={id}><ProviderIcon provider={id} small />{name}
        <input type="checkbox" checked={selected.includes(id)} onChange={event => setSelected(event.target.checked ? [...selected, id] : selected.filter(item => item !== id))} />
      </label>)}
      </div>
    </fieldset>
    {servers.length > 0 && <fieldset className="choices"><legend>Allowed MCP servers</legend>
      {servers.map(({ id, label }) => <label className="choice" key={id}><ProviderIcon provider="mcp" small />{label}
        <input type="checkbox" checked={selectedServers.includes(id)} onChange={event => setSelectedServers(event.target.checked ? [...selectedServers, id] : selectedServers.filter(item => item !== id))} />
      </label>)}
    </fieldset>}
    <label className="check"><input type="checkbox" checked={write} onChange={event => setWrite(event.target.checked)} />Allow write tools</label>
    <FormError error={op.error} />
    <div className="form-actions"><Button type="submit" variant="primary" disabled={op.busy || !(selected.length || selectedServers.length)}>{op.busy ? <LoaderCircle size={15} className="spin" /> : <KeyRound size={15} />}{op.busy ? "Saving…" : existing ? "Save permissions" : "Create key"}</Button></div>
  </form>;
}

export function SettingsForms({ workspace, changed }: { workspace: Workspace; changed: (message: string) => Promise<void> }) {
  const google = useOperation();
  const telegram = useOperation();
  const [googleInput, setGoogleInput] = useState<"file" | "paste">("file");
  const callbackUrl = workspace.endpoint.replace(/\/mcp$/, "/api/google-callback");
  return <div className="settings-grid">
    <article className="setting-card">
      <div className="setting-title"><ProviderIcon provider="gmail" /><div><h2>Google OAuth client</h2><p>{workspace.googleReady ? "Client configured" : "Setup required"}</p></div></div>
      <p>Enable the APIs for the Google products you want in Google Cloud, then download your OAuth client JSON. For automatic browser sign-in, choose a Web application client and register this callback. Desktop clients use a pasted callback URL.</p>
      <div className="code-field"><code>{callbackUrl}</code><CopyButton value={callbackUrl} label="Copy callback URL" compact /></div>
      <form className="form-stack" onSubmit={event => {
        const data = formValues(event);
        void google.run(async () => {
          let file = String(data.json ?? "").trim();
          if (googleInput === "file") {
            if (!(data.file instanceof File) || !data.file.size || data.file.size > 64 * 1024) throw new Error("Choose an OAuth JSON file under 64 KB.");
            file = await data.file.text();
          }
          await api("google-client", { file });
          await changed("Google OAuth client saved.");
        });
      }}>
        <div className="category-rail" aria-label="Google credentials input">
          <button type="button" className={googleInput === "file" ? "selected" : ""} aria-pressed={googleInput === "file"} onClick={() => setGoogleInput("file")}>Upload file</button>
          <button type="button" className={googleInput === "paste" ? "selected" : ""} aria-pressed={googleInput === "paste"} onClick={() => setGoogleInput("paste")}>Paste JSON</button>
        </div>
        {googleInput === "file"
          ? <TextField name="file" label="OAuth client JSON" type="file" accept=".json,application/json" required />
          : <label className="field">OAuth client JSON<textarea name="json" rows={4} maxLength={64 * 1024} required spellCheck={false} autoComplete="off" placeholder='{"web":{…}}' /></label>}
        <FormError error={google.error} />
        <div className="form-actions"><Submit busy={google.busy} icon={<Upload size={15} />}>Import client</Submit></div>
      </form>
    </article>
    <article className="setting-card">
      <div className="setting-title"><ProviderIcon provider="telegram" /><div><h2>Telegram API credentials</h2><p>{workspace.telegramReady ? "Credentials configured" : "Setup required"}</p></div></div>
      <p>Create an application in <a href="https://my.telegram.org/apps" target="_blank" rel="noreferrer">Telegram’s developer portal</a> and enter its API ID and hash to enable account sign-in.</p>
      <form className="form-stack" onSubmit={event => {
        const data = formValues(event);
        void telegram.run(async () => {
          const apiHash = String(data.apiHash ?? "").trim();
          await api("telegram-client", { apiId: Number(data.apiId), apiHash });
          await changed("Telegram API credentials saved.");
        });
      }}>
        <TextField name="apiId" label="API ID" type="number" min={1} max={2147483647} placeholder="12345678" required />
        <TextField name="apiHash" label="API hash" type="password" autoComplete="off" spellCheck={false} required />
        <FormError error={telegram.error} />
        <div className="form-actions"><Submit busy={telegram.busy}>Save credentials</Submit></div>
      </form>
    </article>
  </div>;
}

export function LoginForm({ done }: { done: () => Promise<void> }) {
  const op = useOperation();
  return <form className="form-stack" onSubmit={event => {
    const data = formValues(event);
    void op.run(async () => { await api("login", data); await done(); });
  }}>
    <TextField name="password" label="Workspace password" type="password" autoComplete="current-password" required />
    <FormError error={op.error} />
    <div className="form-actions"><Submit busy={op.busy}>Sign in</Submit></div>
  </form>;
}
