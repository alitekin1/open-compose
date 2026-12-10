"use client";
import { ArrowDownUp, ArrowRight, ArrowUpRight, Cable, ChevronRight, CircleCheck, Command, Layers3, Plug, Plus, Search, Wrench } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { providers, tools, type Connection, type Provider, type Workspace } from "@/lib/catalog";
import { Button, CopyButton, Empty, Heading, ProviderIcon, SearchBox } from "./ui";

function Endpoint({ endpoint }: { endpoint: string }) {
  return <section className="endpoint-panel" aria-label="MCP endpoint">
    <div className="endpoint-copy">
      <span className="endpoint-kicker"><Cable size={15} strokeWidth={1.8} /> MCP ENDPOINT</span>
      <h2>One endpoint for every tool</h2>
      <p>Connect an agent once and use your linked accounts from a single MCP server.</p>
      <div className="endpoint-actions">
        <div className="code-field"><span className="code-dot" /><code>{endpoint}</code><CopyButton value={endpoint} label="Copy endpoint" compact /></div>
        <Link href="/mcp-access" className="endpoint-link">Set up an agent <ArrowUpRight size={14} /></Link>
      </div>
    </div>
    <div className="wiring" aria-hidden="true">
      <div className="wire-stack"><ProviderIcon provider="gmail" /><ProviderIcon provider="calendar" /><ProviderIcon provider="telegram" /></div>
      <div className="wire-branches"><i /><i /><i /></div>
      <div className="wire-hub"><Command size={24} strokeWidth={1.8} /></div>
      <div className="wire-end"><i /></div>
      <span className="wire-client"><Layers3 size={22} strokeWidth={1.65} /></span>
    </div>
  </section>;
}

const categories = ["All services", "Google", "Email", "Messaging", "MCP"] as const;
type Category = typeof categories[number];

export function ConnectionsPage({ workspace, choose, connect, details, account }: {
  workspace: Workspace; choose: () => void; connect: (provider: Provider) => void; details: (provider: Provider) => void; account: (id: string) => void;
}) {
  const [category, setCategory] = useState<Category>("All services");
  const [view, setView] = useState<"library" | "accounts">("library");
  const [query, setQuery] = useState("");
  const [reverse, setReverse] = useState(false);
  const showing = providers.filter(provider => (category === "All services" || category === provider.category) && (
    provider.name + " " + provider.description + " " + provider.auth
  ).toLowerCase().includes(query.trim().toLowerCase()));
  const accounts = workspace.connections.filter(item => (item.label + " " + item.account + " " +
    providers.filter(provider => item.providers.includes(provider.id)).map(provider => provider.name).join(" ")).toLowerCase().includes(query.trim().toLowerCase()));

  function setTab(next: typeof view) {
    setView(next);
    setQuery("");
  }

  return <>
    <Heading title="Connections" description="Connect the accounts your agents need and manage them in one place." action={<Button variant="primary" onClick={choose}><Plus size={16} /> Connect service</Button>} />
    <Endpoint endpoint={workspace.endpoint} />
    <section className="connections-section" aria-label="Integrations">
      <div className="section-tabs">
        <Button className={view === "library" ? "current" : ""} variant="ghost" aria-pressed={view === "library"} onClick={() => setTab("library")}><Layers3 size={16} /> Integrations</Button>
        <Button className={view === "accounts" ? "current" : ""} variant="ghost" aria-pressed={view === "accounts"} onClick={() => setTab("accounts")}><Plug size={16} /> Connected accounts <span className="nav-count">{workspace.connections.length}</span></Button>
      </div>
      <div className="library-toolbar">
        {view === "library" ? <div className="category-rail" aria-label="Service category">{categories.map(item => (
          <button key={item} type="button" className={item === category ? "selected" : ""} onClick={() => setCategory(item)} aria-pressed={item === category}>{item}</button>
        ))}</div> : <div className="results">{accounts.length} {accounts.length === 1 ? "account" : "accounts"}</div>}
        <SearchBox value={query} onChange={setQuery} label={view === "library" ? "Search integrations" : "Search accounts"} />
      </div>
      {view === "library" && (showing.length ? <div className="provider-grid">
        {showing.map(provider => {
          const connected = workspace.connections.filter(item => item.providers.includes(provider.id));
          const count = connected.length;
          const custom = provider.id === "mcp";
          const toolCount = custom
            ? connected.reduce((total, item) => total + (item.mcpTools?.length ?? 0), 0)
            : tools.filter(tool => tool.provider === provider.id).length;
          const entity = custom ? "server" : "account";
          return <article className="provider-card" key={provider.id}>
            <div className="provider-card-head"><ProviderIcon provider={provider.id} /><span className={`status-pill ${count ? "connected" : ""}`}>{count > 0 && <span className="status-dot" />}{count ? `${count} ${entity}${count === 1 ? "" : "s"}` : provider.auth}</span></div>
            <h2>{provider.name}</h2><p>{provider.description}</p>
            <div className="provider-card-footer">
              <span className="tool-count"><Wrench size={13} />{toolCount} {toolCount === 1 ? "tool" : "tools"}</span>
              <div className="card-actions">
                {count > 0 && <Button className="connect-card" onClick={() => details(provider.id)} aria-label={`Manage ${provider.name}`}>Manage <ChevronRight size={14} /></Button>}
                <Button className="connect-card" onClick={() => connect(provider.id)} aria-label={count ? `Add another ${provider.name}` : `Connect ${provider.name}`}>
                  <Plus size={14} />{count ? "Add" : custom ? "Add server" : "Connect"}
                </Button>
              </div>
            </div>
          </article>;
        })}
      </div> : <Empty icon={Search} title="No integrations found"><p>Try a different search or category.</p><Button onClick={() => { setQuery(""); setCategory("All services"); }}>Clear filters</Button></Empty>)}
      {view === "accounts" && (accounts.length ? <div className="table">
        <div className="table-head account-row"><span>Account</span><span>Services</span><button type="button" onClick={() => setReverse(!reverse)} aria-label="Reverse connection order"><ArrowDownUp size={14} /></button></div>
        {(reverse ? [...accounts].reverse() : accounts).map(item => <button type="button" className="table-record account-row" key={item.id} onClick={() => account(item.id)}>
          <span className="account-name"><ProviderIcon provider={item.providers[0]} small /><span><b>{item.label}</b><small>{item.account}</small></span></span>
          <span className="account-services">{providers.filter(provider => item.providers.includes(provider.id)).map(provider => provider.name).join(", ")}</span>
          <ChevronRight size={15} />
        </button>)}
      </div> : <Empty icon={Plug} title={query ? "No accounts match your search" : "No connected accounts yet"}>
        {!query ? <><p>Connect a service to make tools available to an agent.</p><Button onClick={choose}><Plus size={15} /> Connect service</Button></> : <Button onClick={() => setQuery("")}>Clear search</Button>}
      </Empty>)}
    </section>
  </>;
}

export function ProviderDetails({ provider, connections, openAccount, connect }: { provider: Provider; connections: Connection[]; openAccount: (id: string) => void; connect: () => void }) {
  const custom = provider === "mcp";
  return <div className="detail-content">
    <div className="detail-section"><h3>{custom ? "Connected servers" : "Connected accounts"}</h3>
      <div className="picker">{connections.filter(item => item.providers.includes(provider)).map(item => (
        <button className="picker-row" type="button" onClick={() => openAccount(item.id)} key={item.id}>
          <ProviderIcon provider={provider} small /><span><strong>{item.label}</strong><small>{item.account}</small></span><ChevronRight size={15} />
        </button>
      ))}</div>
      <Button onClick={connect}><Plus size={15} /> {custom ? "Add another server" : "Connect another account"}</Button>
    </div>
    {!custom && <div className="detail-section"><h3>Available tools</h3><ul className="clean-list">{tools.filter(tool => tool.provider === provider).map(tool => <li key={tool.name}><Wrench size={15} /><code>{tool.name}</code><span className="status-pill">{tool.write ? "Write" : "Read"}</span></li>)}</ul></div>}
  </div>;
}

export function AccountDetails({ connection, disconnect, refreshTools, busy, error }: {
  connection: Connection; disconnect: () => void; refreshTools: () => void; busy: boolean; error: string;
}) {
  const [confirm, setConfirm] = useState(false);
  const custom = connection.providers.includes("mcp");
  const name = custom ? "server" : "account";
  return <div className="detail-content">
    <div className="detail-section"><span className="status-pill connected inline-action"><CircleCheck size={14} />Connected</span>
      <dl className="summary-list"><div><dt>{custom ? "Server origin" : "Account"}</dt><dd>{connection.account}</dd></div><div><dt>Connected on</dt><dd>{new Date(connection.createdAt).toLocaleDateString()}</dd></div>
        <div><dt>Connection ID</dt><dd><code>{connection.id}</code><CopyButton value={connection.id} label="Copy connection ID" compact /></dd></div></dl>
    </div>
    {custom ? <div className="detail-section">
      <h3>Discovered tools</h3>
      <ul className="clean-list">{connection.mcpTools?.map(tool => <li key={tool.name}><Wrench size={15} /><code>{tool.name}</code><span className="status-pill">{tool.write ? "Write access" : "Read"}</span></li>)}</ul>
      <Button disabled={busy} onClick={refreshTools}>Refresh tools</Button>
    </div> : <div className="detail-section"><h3>Services</h3><ul className="clean-list">{providers.filter(provider => connection.providers.includes(provider.id)).map(provider =>
      <li key={provider.id}><ProviderIcon provider={provider.id} small />{provider.name}</li>
    )}</ul></div>}
    <div className="detail-section"><h3>Disconnect {name}</h3><p className="muted">Disconnecting removes this {name} from every agent that uses the workspace.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="action-row">
        {confirm && <Button onClick={() => setConfirm(false)} disabled={busy}>Cancel</Button>}
        <Button variant="danger" disabled={busy} onClick={() => confirm ? disconnect() : setConfirm(true)}>
          {busy ? "Working…" : confirm ? "Confirm disconnect" : `Disconnect ${name}`}
        </Button>
      </div>
    </div>
  </div>;
}
