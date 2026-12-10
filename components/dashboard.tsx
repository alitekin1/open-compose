"use client";
import { ArrowUpRight, Check, LoaderCircle, LogOut, Plug } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { providers, tools, type AgentKey, type Provider, type Workspace } from "@/lib/catalog";
import { googleSignInErrors, type GoogleSignInErrorCode } from "@/lib/google-sign-in";
import { AccountDetails, ConnectionsPage, ProviderDetails } from "./connections";
import { api, ConnectForm, ConnectPicker, FormError, KeyForm, LoginForm, SettingsForms } from "./forms";
import { ActivityPage, CreatedKey, McpAccess, ToolCatalog, ToolDetails } from "./management";
import { Button, Heading, Modal, ProviderIcon, Shell, Wordmark, type Section } from "./ui";

type DialogState =
  | { kind: "help" | "choose" | "new-key" }
  | { kind: "connect" | "provider"; provider: Provider }
  | { kind: "tool"; name: string }
  | { kind: "account"; id: string }
  | { kind: "created-key"; token: string }
  | { kind: "key" | "edit-key"; key: AgentKey };

export function Dashboard({ section }: { section: Section }) {
  const [workspace, setWorkspace] = useState<Workspace & { requiresLogin?: boolean }>();
  const [loading, setLoading] = useState(true);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [googleIssue, setGoogleIssue] = useState("");
  const [modal, setModal] = useState<DialogState>({ kind: "help" });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setWorkspace(await api("workspace"));
      setLocked(false);
    } catch (failure) {
      if ((failure as { status?: number }).status === 401) {
        setWorkspace(undefined);
        setLocked(true);
      } else {
        setError(failure instanceof Error ? failure.message : "The workspace is unavailable.");
      }
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void refresh();
    const url = new URL(window.location.href);
    const result = url.searchParams.get("google");
    if (result) {
      if (result === "connected" || result === "cancelled") {
        setToast(result === "connected" ? "Google account connected." : "Google sign-in cancelled.");
      } else {
        const code = Object.hasOwn(googleSignInErrors, result) ? result as GoogleSignInErrorCode : "failed";
        setGoogleIssue(googleSignInErrors[code]);
      }
      url.searchParams.delete("google");
      window.history.replaceState(window.history.state, "", url);
    }
  }, [refresh]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(""), 6000);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  function show(next: DialogState) {
    setModalError("");
    setConfirmRevoke(false);
    setModal(next);
    setOpen(true);
  }

  async function changed(message: string) {
    setToast(message);
    await refresh();
  }

  async function done(message: string) {
    setOpen(false);
    await changed(message);
  }

  async function remove(action: string, id: string, message: string) {
    if (busy) return;
    setBusy(true);
    setModalError("");
    try {
      await api(action, { id });
      await done(message);
    } catch (failure) {
      setModalError(failure instanceof Error ? failure.message : "The workspace could not complete this action.");
    } finally { setBusy(false); }
  }

  if (locked) return <main className="login-view"><div className="login-card"><Wordmark /><h1>Sign in</h1><p className="muted">Enter the password for your self-hosted workspace.</p><LoginForm done={refresh} /></div></main>;

  const choose = () => show({ kind: "choose" });
  const connect = (provider: Provider) => show({ kind: "connect", provider });
  const account = (id: string) => show({ kind: "account", id });
  const create = () => show({ kind: "new-key" });
  const close = () => { if (!busy) setOpen(false); };
  const provider = "provider" in modal ? providers.find(item => item.id === modal.provider) : undefined;
  const selectedAccount = modal.kind === "account" ? workspace?.connections.find(item => item.id === modal.id) : undefined;
  const selectedTool = modal.kind === "tool" ? tools.find(item => item.name === modal.name) ??
    workspace?.connections.flatMap(connection => connection.mcpTools ?? []).find(item => item.name === modal.name) : undefined;
  const side = ["provider", "account", "tool", "key"].includes(modal.kind);

  let title = "Quick start";
  let description: string | undefined;
  let body: React.ReactNode = <div className="form-stack">
    <ol className="guide-list">
      <li><span>1</span><div><strong>Connect a service</strong><p>Choose an integration and sign in to the account you want your agent to use.</p></div></li>
      <li><span>2</span><div><strong>Create an agent key</strong><p>Choose which services the key can use and whether it can run write tools.</p></div></li>
      <li><span>3</span><div><strong>Add Open Compose to your agent</strong><p>Use the shared Streamable HTTP URL and send your agent key in the Authorization header.</p></div></li>
    </ol>
    <div className="form-actions"><Link href="/mcp-access" className="btn primary" onClick={close}>Open MCP access <ArrowUpRight size={14} /></Link></div>
  </div>;

  if (workspace) {
    switch (modal.kind) {
      case "choose":
        title = "Connect a service";
        description = "Choose an integration to add to your workspace.";
        body = <ConnectPicker select={connect} />;
        break;
      case "connect":
        title = modal.provider === "mcp" ? "Add custom MCP server" : `Connect ${provider?.name}`;
        description = provider?.description;
        body = <ConnectForm key={modal.provider} provider={modal.provider} workspace={workspace} done={done} />;
        break;
      case "provider":
        title = provider?.name ?? "Integration";
        description = provider?.description;
        body = <ProviderDetails provider={modal.provider} connections={workspace.connections} openAccount={account} connect={() => connect(modal.provider)} />;
        break;
      case "account":
        title = selectedAccount?.label ?? "Account";
        body = selectedAccount ? <AccountDetails key={selectedAccount.id} connection={selectedAccount} busy={busy} error={modalError}
          disconnect={() => void remove("connection-remove", selectedAccount.id, selectedAccount.providers.includes("mcp") ? "MCP server disconnected." : "Account disconnected.")}
          refreshTools={async () => {
            if (busy) return;
            setBusy(true);
            setModalError("");
            try { await api("mcp-refresh", { id: selectedAccount.id }); await changed("MCP tools refreshed."); }
            catch (failure) { setModalError(failure instanceof Error ? failure.message : "Could not refresh the server’s tools."); }
            finally { setBusy(false); }
          }} /> : null;
        break;
      case "tool":
        title = modal.name;
        description = selectedTool?.description;
        body = <ToolDetails name={modal.name} workspace={workspace} />;
        break;
      case "new-key":
        title = "Create an agent key";
        description = "Set permissions for a single agent or client.";
        body = <KeyForm connections={workspace.connections} done={result => {
          if (result) show({ kind: "created-key", token: result.token });
          void refresh();
        }} />;
        break;
      case "edit-key":
        title = "Edit agent permissions";
        description = modal.key.name;
        body = <KeyForm key={modal.key.id} connections={workspace.connections} existing={modal.key} done={() => { void done("Agent permissions saved."); }} />;
        break;
      case "created-key":
        title = "Agent key created";
        body = <CreatedKey token={modal.token} endpoint={workspace.endpoint} close={close} />;
        break;
      case "key":
        title = modal.key.name;
        description = modal.key.prefix + "…";
        body = <div className="detail-content">
          <div className="detail-section"><h3>Permissions</h3><span className="status-pill inline-action">{modal.key.write ? "Read and write" : "Read only"}</span><ul className="clean-list">{providers.filter(provider => provider.id !== "mcp" && modal.key.providers.includes(provider.id)).map(provider =>
            <li key={provider.id}><ProviderIcon provider={provider.id} small />{provider.name}</li>
          )}{workspace.connections.filter(connection => modal.key.customServerIds?.includes(connection.id)).map(connection =>
            <li key={connection.id}><ProviderIcon provider="mcp" small />{connection.label}</li>
          )}</ul><Button onClick={() => show({ kind: "edit-key", key: modal.key })}>Edit permissions</Button></div>
          <div className="detail-section"><h3>Revoke key</h3><p className="muted">Clients using this key will immediately lose access.</p><FormError error={modalError} />
            <div className="action-row">{confirmRevoke && <Button onClick={() => setConfirmRevoke(false)} disabled={busy}>Cancel</Button>}
              <Button variant="danger" disabled={busy} onClick={() => confirmRevoke ? void remove("key-revoke", modal.key.id, "Agent key revoked.") : setConfirmRevoke(true)}>
                {busy ? "Revoking…" : confirmRevoke ? "Confirm revoke" : "Revoke key"}
              </Button>
            </div>
          </div>
        </div>;
        break;
    }
  }

  return <Shell section={section} help={() => show({ kind: "help" })}>
    {!workspace && loading && <div className="loading" role="status"><LoaderCircle size={18} className="spin" /> Loading workspace…</div>}
    {error && <div className="load-error" role="alert"><p>{error}</p><Button onClick={() => void refresh()}>Retry</Button></div>}
    {workspace && <>
      {googleIssue && <div className="load-error">
        <p role="alert">{googleIssue}</p>
        <div className="card-actions">
          <Button onClick={() => setGoogleIssue("")}>Dismiss</Button>
          <Button onClick={() => { setGoogleIssue(""); connect("gmail"); }}>Connect Google</Button>
        </div>
      </div>}
      {section === "connections" && <ConnectionsPage workspace={workspace} choose={choose} connect={connect} account={account} details={id => show({ kind: "provider", provider: id })} />}
      {section === "tools" && <ToolCatalog workspace={workspace} inspect={name => show({ kind: "tool", name })} />}
      {section === "mcp-access" && <McpAccess workspace={workspace} create={create} select={key => show({ kind: "key", key })} />}
      {section === "activity" && <ActivityPage workspace={workspace} refresh={() => void refresh()} refreshing={loading} />}
      {section === "settings" && <>
        <Heading title="Settings" description="Configure the provider credentials used for account sign-in." action={workspace.requiresLogin && <Button onClick={async () => {
          try { await api("logout", {}); await refresh(); } catch { setToast("Could not sign out. Try again."); }
        }}><LogOut size={15} /> Sign out</Button>} />
        <SettingsForms workspace={workspace} changed={changed} />
      </>}
    </>}
    <Modal open={open} onClose={close} title={title} description={description} side={side}>{body}</Modal>
    {toast && <div className="toast" role="status">{toast.endsWith(".") && !/not|cancel/.test(toast) ? <Check size={17} /> : <Plug size={17} />}{toast}</div>}
  </Shell>;
}
