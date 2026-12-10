"use client";
import { Dialog } from "@base-ui/react/dialog";
import { Activity, Cable, Check, ChevronRight, CircleHelp, Command, Copy, KeyRound, Menu, Moon, Plug, Search, Send, Server, Settings, Sun, Wrench, X, type LucideIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { googleProducts, type Provider } from "@/lib/catalog";

export type Section = "connections" | "tools" | "mcp-access" | "activity" | "settings";
export const navigation: { id: Section; label: string; href: string; icon: LucideIcon }[] = [
  { id: "connections", label: "Connections", href: "/", icon: Plug },
  { id: "tools", label: "Tool catalog", href: "/tools", icon: Wrench },
  { id: "mcp-access", label: "MCP access", href: "/mcp-access", icon: Cable },
  { id: "activity", label: "Activity", href: "/activity", icon: Activity },
  { id: "settings", label: "Settings", href: "/settings", icon: Settings },
];

const icons: Partial<Record<Provider, LucideIcon>> = { mail: Server, telegram: Send, mcp: Cable };

export function ProviderIcon({ provider, small }: { provider: Provider; small?: boolean }) {
  const product = googleProducts.find(item => item.id === provider);
  const Icon = icons[provider] ?? Plug;
  const size = small ? 17 : 24;
  return <span className={`provider-icon ${product ? "google-product" : provider}${small ? " small" : ""}`} aria-hidden="true">
    {product ? <Image width={size} height={size} src={`/providers/google/${product.logo}`} alt="" unoptimized /> : <Icon strokeWidth={1.85} />}
  </span>;
}

export function Wordmark() {
  return <Link href="/" className="wordmark"><span className="brand-icon"><Command size={19} strokeWidth={2.2} /></span>Open Compose</Link>;
}

function Navigation({ section, close }: { section: Section; close?: () => void }) {
  function links(items: typeof navigation) {
    return items.map(({ id, label, href, icon: Icon }) => (
      <Link key={id} href={href} onClick={close} className={`nav-link ${section === id ? "active" : ""}`} aria-current={section === id ? "page" : undefined}>
        <Icon size={16} aria-hidden />{label}{section === id && <i />}
      </Link>
    ));
  }
  return <nav className="nav" aria-label="Workspace">
    <div><p className="nav-label">Workspace</p>{links(navigation.slice(0, 3))}</div>
    <div><p className="nav-label">Manage</p>{links(navigation.slice(3))}</div>
  </nav>;
}

function SidebarContent({ section, close }: { section: Section; close?: () => void }) {
  return <>
    <div className="sidebar-head"><Wordmark />{close && <button className="icon-btn" type="button" aria-label="Close navigation" onClick={close}><X size={18} /></button>}</div>
    <Navigation section={section} close={close} />
    <div className="sidebar-footer">
      <span className="host-icon"><Server size={15} /></span>
      <span><strong>My workspace</strong><small>Self-hosted instance</small></span>
    </div>
  </>;
}

export function Shell({ section, children, help }: { section: Section; children: ReactNode; help: () => void }) {
  const [mobile, setMobile] = useState(false);
  const { resolvedTheme, setTheme } = useTheme();
  const menu = useRef<HTMLButtonElement>(null);
  const title = navigation.find(item => item.id === section)?.label;
  return <div className="shell">
    <aside className="sidebar"><SidebarContent section={section} /></aside>
    <Dialog.Root open={mobile} onOpenChange={setMobile}>
      <Dialog.Portal>
        <Dialog.Backdrop className="overlay side-overlay" />
        <Dialog.Popup className="mobile-nav dialog-side" finalFocus={menu}>
          <Dialog.Title className="sr-only">Navigation</Dialog.Title>
          <SidebarContent section={section} close={() => setMobile(false)} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
    <div className="shell-main">
      <header className="topbar">
        <div className="breadcrumbs">
          <button ref={menu} className="icon-btn menu-toggle" type="button" onClick={() => setMobile(true)} aria-label="Open navigation"><Menu size={19} /></button>
          <span className="crumb-home">Workspace</span><ChevronRight size={13} className="crumb-home" aria-hidden /><span>{title}</span>
        </div>
        <div className="top-actions">
          <button className="icon-btn" type="button" onClick={help} aria-label="Quick start" title="Quick start"><CircleHelp size={17} /></button>
          <button className="icon-btn theme-toggle" type="button" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")} title="Toggle theme" aria-label="Toggle theme">
            <Sun className="sun" size={17} /><Moon className="moon" size={17} />
          </button>
        </div>
      </header>
      <main className="content" id="main-content">{children}</main>
    </div>
  </div>;
}

export function Button({ variant = "secondary", className = "", type = "button", ...props }: ComponentProps<"button"> & { variant?: "primary" | "secondary" | "ghost" | "danger" }) {
  return <button type={type} className={`btn ${variant} ${className}`} {...props} />;
}

export function Modal({ open, onClose, title, description, children, side }: {
  open: boolean; onClose: () => void; title: string; description?: string; children: ReactNode; side?: boolean;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current && typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
    opener.current = document.activeElement;
  }
  wasOpen.current = open;
  return <Dialog.Root open={open} onOpenChange={next => { if (!next) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className={`overlay ${side ? "side-overlay" : ""}`} />
      <Dialog.Popup className={side ? "dialog-side detail-panel" : "dialog"} initialFocus={close} finalFocus={() => opener.current}>
        <div className="dialog-heading">
          <div><Dialog.Title>{title}</Dialog.Title>{description && <Dialog.Description>{description}</Dialog.Description>}</div>
          <Dialog.Close ref={close} className="icon-btn" aria-label="Close"><X size={18} /></Dialog.Close>
        </div>
        {children}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}

export function CopyButton({ value, label = "Copy", compact }: { value: string; label?: string; compact?: boolean }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const button = useRef<HTMLButtonElement>(null);
  return <Button ref={button} className="copy-button" onClick={async () => {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
    } catch {
      const field = document.createElement("textarea");
      field.value = value;
      field.readOnly = true;
      field.style.cssText = "position:fixed;inset:0 auto auto 0;opacity:0;font-size:16px";
      (button.current?.parentElement ?? document.body).append(field);
      field.select();
      try {
        setStatus(document.execCommand("copy") ? "copied" : "failed");
      } catch {
        setStatus("failed");
      } finally {
        field.remove();
        button.current?.focus({ preventScroll: true });
      }
    }
    window.setTimeout(() => setStatus("idle"), 2000);
  }} aria-label={status === "copied" ? "Copied" : status === "failed" ? "Could not copy" : label} title={label}>
    {status === "copied" ? <Check size={14} /> : <Copy size={14} />}
    {!compact && (status === "copied" ? "Copied" : status === "failed" ? "Copy failed" : label)}
  </Button>;
}

export function TextField({ label, hint, ...input }: ComponentProps<"input"> & { label: string; hint?: string }) {
  return <label className="field">{label}<input {...input} />{hint && <small>{hint}</small>}</label>;
}

export function SearchBox({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return <label className="searchbox">
    <Search size={16} aria-hidden /><input type="search" aria-label={label} placeholder={label} value={value} onChange={event => onChange(event.target.value)} />
    {value && <button type="button" aria-label="Clear search" onClick={() => onChange("")}><X size={14} /></button>}
  </label>;
}

export function Empty({ icon: Icon = KeyRound, title, children }: { icon?: LucideIcon; title: string; children?: ReactNode }) {
  return <div className="empty"><span className="empty-icon"><Icon size={19} strokeWidth={1.65} /></span><strong>{title}</strong>{children}</div>;
}

export function Heading({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className="page-heading"><div><h1>{title}</h1><p>{description}</p></div>{action}</div>;
}
