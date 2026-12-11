"use client";
import { Activity, ArrowRight, Cable, Check, ChevronRight, KeyRound, Plus, RefreshCw, Search, Wrench } from "lucide-react";
import { useState } from "react";
import { providers, tools, type AgentKey, type Workspace } from "@/lib/catalog";
import { Button, CopyButton, Empty, Heading, ProviderIcon, SearchBox } from "./ui";

export function ToolCatalog({ workspace, inspect }: { workspace: Workspace; inspect: (name: string) => void }) {
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"all" | "read" | "write">("all");
  const available = [
    ...tools.map(tool => ({
      ...tool, label: providers.find(provider => provider.id === tool.provider)!.name,
      connected: workspace.connections.some(item => item.providers.includes(tool.provider)),
    })),
    ...workspace.connections.flatMap(connection => (connection.mcpTools ?? []).map(tool => ({
      ...tool, provider: "mcp" as const, label: connection.label, connected: true,
    }))),
  ];
  const shown = available.filter(tool => (mode === "all" || tool.write === (mode === "write")) &&
    (tool.name + " " + tool.description + " " + tool.label).toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <Heading title="Tool catalog" description="Browse the operations Open Compose can expose to your agents." />
    <div className="library-toolbar standalone-toolbar"><div className="category-rail">{(["all", "read", "write"] as const).map(item => <button key={item} aria-pressed={mode === item} className={mode === item ? "selected" : ""} onClick={() => setMode(item)} type="button">{item === "all" ? "All tools" : item === "read" ? "Read" : "Write"}</button>)}</div>
      <SearchBox value={query} onChange={setQuery} label="Search tools" />
    </div>
    {shown.length ? <div className="table">
      <div className="table-head tool-row"><span>Tool</span><span>Service</span><span>Access</span><span /></div>
      {shown.map(tool => (
        <button className="table-record tool-row" type="button" key={tool.name} onClick={() => inspect(tool.name)}>
          <span className="tool-cell"><code>{tool.name}</code><small>{tool.description}</small></span>
          <span className="table-provider"><ProviderIcon provider={tool.provider} small />{tool.label}</span>
          <span className={`status-pill ${tool.connected ? "connected" : ""}`}>{tool.write ? "Write" : "Read"}</span><ChevronRight size={15} />
        </button>
      ))}
    </div> : <Empty icon={Search} title="No tools found"><Button onClick={() => { setQuery(""); setMode("all"); }}>Clear filters</Button></Empty>}
  </>;
}

export function clientConfig(endpoint: string, token = "YOUR_AGENT_KEY") {
  return JSON.stringify({ mcpServers: { "open-compose": { type: "http", url: endpoint, headers: { Authorization: "Bearer " + token } } } }, null, 2);
}

function CopyField({ label, value, copyLabel }: { label: string; value: string; copyLabel: string }) {
  return <div className="copy-field">
    <strong>{label}</strong>
    <div><code>{value}</code><CopyButton value={value} label={copyLabel} /></div>
  </div>;
}

export function McpAccess({ workspace, create, select }: { workspace: Workspace; create: () => void; select: (key: AgentKey) => void }) {
  const config = clientConfig(workspace.endpoint);
  return <>
    <Heading title="MCP access" description="Give each agent its own key for your workspace’s shared endpoint." action={<Button variant="primary" onClick={create}><Plus size={16} /> Create agent key</Button>} />
    <section className="config-grid">
      <article className="setting-card">
        <div className="setting-title"><span className="empty-icon"><Cable size={18} /></span><div><h2>Server connection</h2><p>Streamable HTTP</p></div></div>
        <p>In your MCP client, add this URL and set the Authorization header to <code>Bearer YOUR_AGENT_KEY</code>.</p>
        <CopyField label="MCP URL" value={workspace.endpoint} copyLabel="Copy endpoint" />
        <h2>Connect with ChatGPT</h2>
        <p>In Plugins, add a custom MCP server with this URL and select OAuth. Create a dedicated agent key and paste it on the Open Compose authorization screen.</p>
        <h2>Connect with Nod</h2>
        <ol className="nod-steps">
          <li>In Nod, choose <strong>Apps → Connect MCP</strong> and paste this server URL.</li>
          <li>Choose <strong>Access token</strong>, then paste the key by itself. For <strong>API key</strong>, use the <code>X-API-Key</code> header.</li>
        </ol>
      </article>
      <article className="setting-card config-template">
        <div className="config-top"><h2>Client configuration</h2><CopyButton value={config} label="Copy JSON" /></div>
        <pre><code>{config}</code></pre>
      </article>
    </section>
    <section className="list-section">
      <div className="list-title"><h2>Agent keys</h2><span className="status-pill">{workspace.keys.length} {workspace.keys.length === 1 ? "key" : "keys"}</span></div>
      {workspace.keys.length ? <div className="table">
        <div className="table-head key-row"><span>Name</span><span>Access</span><span>Last used</span><span /></div>
        {workspace.keys.map(key => <button key={key.id} type="button" className="table-record key-row" onClick={() => select(key)}>
          <span className="account-name"><span className="host-icon"><KeyRound size={15} /></span><span><b>{key.name}</b><small><code>{key.prefix}…</code></small></span></span>
          <span className="status-pill">{key.write ? "Read and write" : "Read only"}</span>
          <span>{key.lastUsed ? new Date(key.lastUsed).toLocaleString() : "Never"}</span><ChevronRight size={15} />
        </button>)}
      </div> : <Empty title="No agent keys yet"><p>Create a key to authenticate your first MCP client.</p><Button onClick={create}><Plus size={15} /> Create agent key</Button></Empty>}
    </section>
  </>;
}

export function CreatedKey({ token, endpoint, close }: { token: string; endpoint: string; close: () => void }) {
  return <div className="form-stack">
    <div className="key-ready"><Check size={18} /> Store this key now. The full value is only shown here.</div>
    <CopyField label="Agent key" value={token} copyLabel="Copy agent key" />
    <p className="muted">In Nod’s Connect MCP dialog, paste this URL and select Access token. Paste the key above as shown.</p>
    <CopyField label="MCP URL" value={endpoint} copyLabel="Copy endpoint" />
    <div className="form-actions"><CopyButton value={clientConfig(endpoint, token)} label="Copy client JSON" /><Button variant="primary" onClick={close}>Done <ArrowRight size={14} /></Button></div>
  </div>;
}

export function ActivityPage({ workspace, refresh, refreshing }: { workspace: Workspace; refresh: () => void; refreshing: boolean }) {
  return <>
    <Heading title="Activity" description="Review connection changes, key management, and recent tool calls." action={<Button onClick={refresh} disabled={refreshing}><RefreshCw size={15} className={refreshing ? "spin" : ""} /> Refresh</Button>} />
    {workspace.activity.length ? <div className="table standalone-toolbar">
      <div className="table-head activity-row"><span>Event</span><span>Subject</span><span>Status</span><span>Time</span></div>
      {workspace.activity.map(event => <div className="table-record activity-row" key={event.id}>
        <strong className="event-name">{event.action}</strong><span>{event.subject}</span><span className={`status-pill ${event.status === "success" ? "connected" : "failed"}`}>{event.status === "success" ? "Succeeded" : "Failed"}</span>
        <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString()}</time>
      </div>)}
    </div> : <div className="standalone-toolbar"><Empty icon={Activity} title="No activity yet"><p>Connection changes and tool calls will appear here.</p></Empty></div>}
  </>;
}

export function ToolDetails({ name, workspace }: { name: string; workspace: Workspace }) {
  const server = workspace.connections.find(item => item.mcpTools?.some(tool => tool.name === name));
  const remoteTool = server?.mcpTools?.find(tool => tool.name === name);
  const localTool = tools.find(item => item.name === name);
  const tool = localTool ?? remoteTool;
  if (!tool) return null;
  const provider = localTool?.provider ?? "mcp";
  const label = server?.label ?? providers.find(item => item.id === provider)!.name;
  const count = server ? 1 : workspace.connections.filter(item => item.providers.includes(provider)).length;
  return <div className="detail-content"><div className="detail-section">
    <dl className="summary-list">
      <div><dt>Service</dt><dd><ProviderIcon provider={provider} small />{label}</dd></div>
      <div><dt>Access</dt><dd><span className="status-pill">{tool.write ? "Write" : "Read"}</span></dd></div>
      <div><dt>Connected accounts</dt><dd>{count}</dd></div>
    </dl>
    <p className="muted">{tool.write ? "Agent keys require write access and permission for this service." : "Agent keys require permission for this service."}</p>
  </div></div>;
}
