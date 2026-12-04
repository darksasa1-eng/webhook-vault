import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  Code2,
  Copy,
  CreditCard,
  Database,
  FileJson,
  GitBranch,
  Inbox,
  LockKeyhole,
  Package,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Shield,
  ShieldCheck,
  Trash2,
  Webhook,
  X,
} from "lucide-react";

const storedKey = () => {
  try {
    return sessionStorage.getItem("vault-key") || "";
  } catch {
    return "";
  }
};
const bytes = (value) =>
  value < 1024 ? `${value} B` : `${(value / 1024).toFixed(1)} KB`;
const age = (value) => {
  const seconds = Math.max(
    0,
    Math.floor((Date.now() - new Date(value)) / 1000),
  );
  return seconds < 5
    ? "just now"
    : seconds < 60
      ? `${seconds}s ago`
      : seconds < 3600
        ? `${Math.floor(seconds / 60)}m ago`
        : `${Math.floor(seconds / 3600)}h ago`;
};
const iconFor = (index) => [CreditCard, GitBranch, Package][index % 3];

function JsonView({ value }) {
  const source = JSON.stringify(value, null, 2) ?? "null";
  const tokens = source.split(
    /("(?:\\.|[^"\\])*"\s*:|"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?\b)/g,
  );
  return (
    <pre className="json-view">
      <code>
        {tokens.map((token, index) => (
          <span
            key={index}
            className={
              token.endsWith(":")
                ? "json-key"
                : token.startsWith('"')
                  ? token.includes("[REDACTED]")
                    ? "json-redacted"
                    : "json-string"
                  : /^(true|false|null|\d)/.test(token)
                    ? "json-number"
                    : ""
            }
          >
            {token}
          </span>
        ))}
      </code>
    </pre>
  );
}

function Signature({ value }) {
  return (
    <span className={`signature ${value}`}>
      <ShieldCheck size={12} />
      {value === "valid"
        ? "Verified"
        : value === "invalid"
          ? "Invalid signature"
          : value === "missing"
            ? "Signature missing"
            : "Not configured"}
    </span>
  );
}

function Modal({ title, children, onClose }) {
  const dialog = useRef(null);
  const previousFocus = useRef(document.activeElement);
  useEffect(() => {
    const close = (event) => {
      if (event.key === "Escape") onClose();
      if (event.key === "Tab") {
        const items = [
          ...dialog.current.querySelectorAll(
            "button:not(:disabled), input:not(:disabled), a[href], select:not(:disabled)",
          ),
        ];
        const first = items[0];
        const last = items.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("keydown", close);
      if (previousFocus.current?.isConnected)
        previousFocus.current.focus({ preventScroll: true });
    };
  }, [onClose]);
  return (
    <div
      className="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="modal"
      >
        <header>
          <h2>{title}</h2>
          <button
            className="icon-button"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

export default function App() {
  const [config, setConfig] = useState(null);
  const [key, setKey] = useState(storedKey);
  const [draftKey, setDraftKey] = useState("");
  const [inboxes, setInboxes] = useState([]);
  const [inbox, setInbox] = useState("");
  const [events, setEvents] = useState([]);
  const [stats, setStats] = useState({
    total: 0,
    verified: 0,
    invalid: 0,
    bytes: 0,
  });
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState(null);
  const [event, setEvent] = useState(null);
  const [query, setQuery] = useState("");
  const [signature, setSignature] = useState("");
  const [offset, setOffset] = useState(0);
  const [tab, setTab] = useState("payload");
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [modal, setModal] = useState("");
  const closeModal = useCallback(() => setModal(""), []);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("http://127.0.0.1:4000/webhook");
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const ready = config && (config.demo || key);

  useEffect(() => {
    fetch("/api/config")
      .then((response) => response.json())
      .then(setConfig)
      .catch(() => setError("Cannot connect to the Vault server."));
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  const api = useCallback(
    async (path, options = {}) => {
      const response = await fetch(path, {
        ...options,
        headers: {
          "content-type": "application/json",
          ...(key ? { authorization: `Bearer ${key}` } : {}),
          ...options.headers,
        },
      });
      const body = await response.json();
      if (!response.ok) {
        if (response.status === 401) {
          setKey("");
          try {
            sessionStorage.removeItem("vault-key");
          } catch {}
        }
        throw new Error(body.error || "The request could not be completed.");
      }
      return body;
    },
    [key],
  );

  const load = useCallback(
    async (signal) => {
      const params = new URLSearchParams({
        inbox,
        query,
        signature,
        limit: "50",
        offset: String(offset),
      });
      const [inboxData, data] = await Promise.all([
        api("/api/inboxes", { signal }),
        api(`/api/events?${params}`, { signal }),
      ]);
      setInboxes(inboxData.inboxes);
      setEvents(data.events);
      setStats(data.stats);
      setTotal(data.total);
      setSelected((previous) =>
        data.events.some((item) => item.id === previous)
          ? previous
          : data.events[0]?.id || null,
      );
      setError("");
    },
    [api, inbox, query, signature, offset],
  );

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const update = () => {
      if (!document.hidden)
        load(controller.signal).catch((cause) => {
          if (cause.name !== "AbortError") setError(cause.message);
        });
    };
    update();
    const interval = paused ? null : setInterval(update, 2500);
    return () => {
      controller.abort();
      if (interval) clearInterval(interval);
    };
  }, [ready, load, paused]);

  useEffect(() => {
    if (!selected || !ready) {
      setEvent(null);
      return;
    }
    const controller = new AbortController();
    api(`/api/events/${selected}`, { signal: controller.signal })
      .then(setEvent)
      .catch((cause) => {
        if (cause.name !== "AbortError") setError(cause.message);
      });
    return () => controller.abort();
  }, [selected, events, ready, api]);

  async function action(callback) {
    setBusy(true);
    setError("");
    try {
      await callback();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }
  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
      setToast("Copied to clipboard");
    } catch {
      setError(
        "Clipboard access is unavailable. Select and copy the value manually.",
      );
    }
  }
  function selectInbox(id) {
    setInbox(id);
    setOffset(0);
    setMobileNav(false);
  }
  async function login(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const response = await fetch("/api/inboxes", {
        headers: { authorization: `Bearer ${draftKey}` },
      });
      if (!response.ok) throw new Error("The admin access key is not valid.");
      setKey(draftKey);
      try {
        sessionStorage.setItem("vault-key", draftKey);
      } catch {}
      setDraftKey("");
      setError("");
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  const activeInbox = inboxes.find((item) => item.id === inbox);
  const eventInbox = inboxes.find((item) => item.id === event?.inbox_id);

  if (!config || !ready)
    return (
      <div className="login-page">
        <div className="login-card">
          <div className="brand">
            <span className="brand-icon">
              <Webhook size={22} />
            </span>
            webhook<span>vault</span>
          </div>
          <div className="login-symbol">
            <LockKeyhole size={28} />
          </div>
          <h1>Your local event workspace.</h1>
          <p>
            Enter the admin access key printed at first startup or stored in
            your private data directory.
          </p>
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          {config && (
            <form onSubmit={login}>
              <label htmlFor="access-key">Admin access key</label>
              <input
                id="access-key"
                type="password"
                value={draftKey}
                onChange={(event) => setDraftKey(event.target.value)}
                autoComplete="current-password"
                required
                autoFocus
              />
              <button className="button primary" disabled={busy}>
                Unlock workspace <ArrowRight size={15} />
              </button>
            </form>
          )}
          <span className="login-foot">
            <Shield size={13} /> Stored in this browser session only
          </span>
        </div>
      </div>
    );

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "mobile-open" : ""}`}>
        <a className="brand" href="/">
          <span className="brand-icon">
            <Webhook size={21} />
          </span>
          webhook<span>vault</span>
        </a>
        <div className="workspace">
          <span className="workspace-avatar">W</span>
          <div>
            Local workspace<small>Developer environment</small>
          </div>
          <span className="workspace-tag">OSS</span>
        </div>
        <div className="nav-label">WORKSPACE</div>
        <button
          className={`nav-item ${!inbox ? "active" : ""}`}
          onClick={() => selectInbox("")}
        >
          <Activity size={17} />
          All events
          <span>{inboxes.reduce((sum, item) => sum + item.count, 0)}</span>
        </button>
        <div className="nav-heading">
          <span className="nav-label">YOUR INBOXES</span>
          <button
            className="icon-button"
            aria-label="Create inbox"
            disabled={config.demo}
            onClick={() => setModal("inbox")}
          >
            <Plus size={14} />
          </button>
        </div>
        <div className="inbox-nav">
          {inboxes.map((item, index) => {
            const Icon = iconFor(index);
            return (
              <button
                key={item.id}
                className={`nav-item ${inbox === item.id ? "active" : ""}`}
                onClick={() => selectInbox(item.id)}
              >
                <Icon size={16} />
                <span className="inbox-name">{item.name}</span>
                <span>{item.count}</span>
              </button>
            );
          })}
        </div>
        {!config.demo && (
          <button className="add-inbox" onClick={() => setModal("inbox")}>
            <Plus size={14} />
            Create an inbox
          </button>
        )}
        <div className="sidebar-bottom">
          <div className="storage-card">
            <div>
              <Database size={14} />
              Local by design
            </div>
            <p>
              SQLite storage. No account.
              <br />
              No telemetry or cloud sync.
            </p>
            <span>
              {stats.total} / {config.maxEvents.toLocaleString()} retained
              events
            </span>
          </div>
          <a
            href="https://github.com/darksasa1-eng/webhook-vault"
            target="_blank"
            rel="noreferrer"
          >
            <Code2 size={15} />
            Source and documentation
            <ArrowUpRight size={14} />
          </a>
          <div className="sidebar-version">
            <span className="tiny-dot" />
            Webhook Vault<span>v{config.version}</span>
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div>
            <button
              className="icon-button mobile-toggle"
              onClick={() => setMobileNav(!mobileNav)}
              aria-label="Toggle navigation"
            >
              <Inbox size={19} />
            </button>
            <span className="breadcrumb">
              Workspace
              <ChevronRight size={12} />
              <b>{activeInbox?.name || "All events"}</b>
            </span>
          </div>
          <div className="topbar-right">
            <span className="connection">
              <span className={`live-dot ${paused ? "paused" : ""}`} />
              {paused ? "Updates paused" : "Live polling"}
            </span>
            <span className="top-divider" />
            {config.demo ? (
              <span className="demo-badge">Interactive demo</span>
            ) : (
              <button
                className="text-button"
                onClick={() => {
                  setKey("");
                  try {
                    sessionStorage.removeItem("vault-key");
                  } catch {}
                }}
              >
                Lock workspace
              </button>
            )}
            <span className="avatar">SD</span>
          </div>
        </header>
        <main>
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                THE REQUEST ENDS HERE. THE DEBUGGING DOES NOT.
              </div>
              <h1>{activeInbox?.name || "Your webhooks, decoded."}</h1>
              <p>
                Capture the event. Inspect the details. Get back to building.
              </p>
            </div>
            <div className="heading-actions">
              <button
                className="button secondary"
                disabled={config.demo}
                title={
                  config.demo
                    ? "Inbox creation is disabled in the public demo"
                    : "Create an inbox"
                }
                onClick={() => setModal("inbox")}
              >
                <Plus size={15} />
                New inbox
              </button>
              {config.demo && (
                <button
                  className="button primary"
                  disabled={busy}
                  onClick={() =>
                    action(async () => {
                      await api("/api/demo", { method: "POST", body: "{}" });
                      await load();
                      setToast("Synthetic event captured");
                    })
                  }
                >
                  <Send size={14} />
                  Send test event
                </button>
              )}
            </div>
          </div>
          {config.demo && (
            <div className="demo-notice">
              <Radio size={14} />
              <span>
                You are exploring synthetic events. Real capture, deletion, and
                replay are disabled.
              </span>
              <a href="https://github.com/darksasa1-eng/webhook-vault#install">
                Run locally
                <ArrowUpRight size={12} />
              </a>
            </div>
          )}
          {error && (
            <div className="error" role="alert">
              {error}
              <button
                className="icon-button"
                onClick={() => setError("")}
                aria-label="Dismiss error"
              >
                <X size={15} />
              </button>
            </div>
          )}
          {activeInbox && (
            <div className="endpoint-card">
              <span>
                <Webhook size={15} />
                Capture URL
              </span>
              <code>
                {config.demo
                  ? "Capture URLs are hidden in the public demo"
                  : `${window.location.origin}${activeInbox.path}`}
              </code>
              {!config.demo && (
                <>
                  <button
                    className="icon-button"
                    aria-label="Copy capture URL"
                    onClick={() =>
                      copy(`${window.location.origin}${activeInbox.path}`)
                    }
                  >
                    <Copy size={15} />
                  </button>
                  <button
                    className="icon-button"
                    aria-label="Rotate capture URL"
                    onClick={() => {
                      if (
                        window.confirm(
                          "Rotate this capture URL? The previous URL will stop working.",
                        )
                      )
                        action(async () => {
                          await api(`/api/inboxes/${inbox}/rotate`, {
                            method: "POST",
                            body: "{}",
                          });
                          await load();
                          setToast("Capture URL rotated");
                        });
                    }}
                  >
                    <RotateCcw size={15} />
                  </button>
                  <button
                    className="icon-button danger"
                    aria-label="Delete inbox"
                    onClick={() => {
                      if (
                        window.confirm(
                          "Delete this inbox and every event inside it?",
                        )
                      )
                        action(async () => {
                          await api(`/api/inboxes/${inbox}`, {
                            method: "DELETE",
                          });
                          setInbox("");
                          await load();
                        });
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </>
              )}
            </div>
          )}
          <section className="stats-grid" aria-label="Capture statistics">
            {[
              {
                label: "Captured events",
                value: stats.total,
                icon: Inbox,
                className: "orange",
                note: "Retained in this workspace",
              },
              {
                label: "Verified signatures",
                value: stats.verified,
                icon: ShieldCheck,
                className: "green",
                note: "HMAC SHA-256 matched",
              },
              {
                label: "Invalid signatures",
                value: stats.invalid,
                icon: Shield,
                className: "purple",
                note: "Captured for inspection",
              },
              {
                label: "Payload received",
                value: bytes(stats.bytes),
                icon: Database,
                className: "blue",
                note: "Original request body size",
              },
            ].map((item) => (
              <article className="stat-card" key={item.label}>
                <div>
                  <span>{item.label}</span>
                  <span className={`stat-icon ${item.className}`}>
                    <item.icon size={16} />
                  </span>
                </div>
                <strong>{item.value}</strong>
                <small>{item.note}</small>
              </article>
            ))}
          </section>
          <section className="event-workspace" aria-label="Event inspector">
            <div className="event-list-panel">
              <div className="panel-heading">
                <h2>
                  Event stream <span>{total}</span>
                </h2>
                <div>
                  <button
                    className="icon-button"
                    aria-label={paused ? "Resume updates" : "Pause updates"}
                    onClick={() => setPaused(!paused)}
                  >
                    {paused ? <Play size={15} /> : <Pause size={15} />}
                  </button>
                  <button
                    className="icon-button"
                    aria-label="Refresh events"
                    onClick={() => action(() => load())}
                  >
                    <RefreshCw size={14} />
                  </button>
                </div>
              </div>
              <div className="list-filters">
                <div className="search-field">
                  <Search size={14} />
                  <input
                    aria-label="Search events"
                    placeholder="Search events..."
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setOffset(0);
                    }}
                    maxLength={128}
                  />
                </div>
                <select
                  aria-label="Filter signatures"
                  value={signature}
                  onChange={(event) => {
                    setSignature(event.target.value);
                    setOffset(0);
                  }}
                >
                  <option value="">All signatures</option>
                  <option value="valid">Verified</option>
                  <option value="invalid">Invalid</option>
                  <option value="missing">Missing</option>
                  <option value="unconfigured">Not configured</option>
                </select>
              </div>
              <div className="stream-caption">
                <span>EVENT / SOURCE</span>
                <span>RECEIVED</span>
              </div>
              <div className="event-rows">
                {events.length === 0 ? (
                  <div className="empty-state">
                    <Inbox size={30} />
                    <h3>No events here. Yet.</h3>
                    <p>
                      {inboxes.length
                        ? "Send a request to an inbox capture URL or adjust your filters."
                        : "Create your first inbox to start capturing requests."}
                    </p>
                    {!config.demo && !inboxes.length && (
                      <button
                        className="button primary"
                        onClick={() => setModal("inbox")}
                      >
                        Create an inbox
                      </button>
                    )}
                  </div>
                ) : (
                  events.map((item) => (
                    <button
                      key={item.id}
                      className={`event-row ${selected === item.id ? "selected" : ""}`}
                      aria-label={`Inspect ${item.label}`}
                      aria-pressed={selected === item.id}
                      onClick={() => {
                        setSelected(item.id);
                        setTab("payload");
                      }}
                    >
                      <span className="event-row-icon">
                        <Webhook size={17} />
                      </span>
                      <span className="event-row-body">
                        <b>{item.label}</b>
                        <span>
                          <span className="method-small">{item.method}</span>
                          {inboxes.find((box) => box.id === item.inbox_id)
                            ?.name || "Inbox"}
                        </span>
                      </span>
                      <span className="event-row-right">
                        <time dateTime={item.created_at}>
                          {age(item.created_at)}
                        </time>
                        <span>
                          <span className={`status-dot ${item.signature}`} />
                          {bytes(item.size)}
                        </span>
                      </span>
                    </button>
                  ))
                )}
              </div>
              <div className="list-bottom">
                <span>
                  {total
                    ? `${offset + 1}-${Math.min(offset + events.length, total)} of ${total}`
                    : "0 events"}
                </span>
                <div>
                  <button
                    className="icon-button"
                    aria-label="Previous page"
                    disabled={offset === 0}
                    onClick={() => setOffset(Math.max(0, offset - 50))}
                  >
                    <ArrowLeft size={13} />
                  </button>
                  <button
                    className="icon-button"
                    aria-label="Next page"
                    disabled={offset + 50 >= total}
                    onClick={() => setOffset(offset + 50)}
                  >
                    <ArrowRight size={13} />
                  </button>
                </div>
              </div>
            </div>
            <div className="inspector-panel">
              {event && selected ? (
                <>
                  <div className="inspector-heading">
                    <div className="event-title">
                      <span className="method-badge">{event.method}</span>
                      <h2>{event.label}</h2>
                    </div>
                    <Signature value={event.signature} />
                  </div>
                  <div className="event-meta">
                    <span>{eventInbox?.name || "Inbox"}</span>
                    <span className="meta-dot" />
                    <code>{event.id.slice(0, 8)}</code>
                    <button
                      className="icon-button"
                      aria-label="Copy event ID"
                      onClick={() => copy(event.id)}
                    >
                      <Copy size={11} />
                    </button>
                    <span className="meta-size">{bytes(event.size)}</span>
                  </div>
                  <div
                    className="inspector-tabs"
                    role="tablist"
                    aria-label="Event details"
                  >
                    {[
                      ["payload", "Payload"],
                      ["headers", "Headers"],
                      ["query", "Query"],
                      ["replays", "Replays"],
                    ].map(([id, label]) => (
                      <button
                        key={id}
                        role="tab"
                        aria-selected={tab === id}
                        className={tab === id ? "active" : ""}
                        onClick={() => setTab(id)}
                      >
                        {label}
                        {id === "headers" && (
                          <span>{Object.keys(event.headers).length}</span>
                        )}
                        {id === "replays" && event.replays.length > 0 && (
                          <span>{event.replays.length}</span>
                        )}
                      </button>
                    ))}
                    <span className="format-pill">
                      {tab === "payload" ? event.format.toUpperCase() : "JSON"}
                    </span>
                  </div>
                  <div
                    className="payload-wrapper"
                    role="tabpanel"
                    aria-label={`${tab} contents`}
                  >
                    <div className="payload-toolbar">
                      <span>
                        <FileJson size={12} />
                        {tab === "payload" ? "request.body" : `request.${tab}`}
                      </span>
                      <button
                        aria-label={`Copy ${tab}`}
                        onClick={() =>
                          copy(
                            JSON.stringify(
                              tab === "payload" ? event.body : event[tab],
                              null,
                              2,
                            ),
                          )
                        }
                      >
                        <Copy size={12} />
                        Copy
                      </button>
                    </div>
                    <JsonView
                      value={tab === "payload" ? event.body : event[tab]}
                    />
                  </div>
                  <div className="redaction-notice">
                    <LockKeyhole size={12} />
                    <span>Known secret fields redacted before storage</span>
                    <span className="read-only-label">READ ONLY</span>
                  </div>
                  <div className="capture-details">
                    <div>
                      <span>Received at</span>
                      <b>
                        {new Date(event.created_at).toLocaleString("en-US", {
                          hour12: false,
                        })}
                      </b>
                    </div>
                    <div>
                      <span>Source</span>
                      <b>
                        {event.synthetic
                          ? "Synthetic demo event"
                          : "Captured request"}
                      </b>
                    </div>
                  </div>
                  <div className="inspector-actions">
                    <button
                      className="button secondary compact"
                      onClick={() =>
                        action(async () => {
                          const data = await api(
                            `/api/events/${event.id}/export`,
                          );
                          const url = URL.createObjectURL(
                            new Blob([JSON.stringify(data, null, 2)], {
                              type: "application/json",
                            }),
                          );
                          const link = document.createElement("a");
                          link.href = url;
                          link.download = `event-${event.id}.json`;
                          link.click();
                          setTimeout(() => URL.revokeObjectURL(url), 1000);
                        })
                      }
                    >
                      <ArrowDownToLine size={14} />
                      Export JSON
                    </button>
                    <button
                      className="icon-button danger"
                      aria-label="Delete event"
                      disabled={config.demo || busy}
                      onClick={() => {
                        if (window.confirm("Delete this captured event?"))
                          action(async () => {
                            await api(`/api/events/${event.id}`, {
                              method: "DELETE",
                            });
                            await load();
                          });
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                    <button
                      className="button dark compact replay-button"
                      disabled={config.demo || !event.replayable || busy}
                      title={
                        config.demo
                          ? "Replay is disabled in the public demo"
                          : "Send the stored redacted JSON to a loopback endpoint"
                      }
                      onClick={() => {
                        setApproved(false);
                        setModal("replay");
                      }}
                    >
                      <RotateCcw size={14} />
                      Replay request
                    </button>
                  </div>
                </>
              ) : (
                <div className="empty-state inspector-empty">
                  <Code2 size={32} />
                  <h3>A little clarity for every request.</h3>
                  <p>
                    Select an event to inspect its payload, headers, signature
                    result, and replay history.
                  </p>
                </div>
              )}
            </div>
          </section>
          <footer className="workspace-footer">
            <span>
              <Shield size={12} />
              Local-first. Redacted by default.
            </span>
            <span>
              7-day retention
              <span className="footer-dot" />
              1,000-event limit
              <a
                href="https://github.com/darksasa1-eng/webhook-vault/blob/main/SECURITY.md"
                target="_blank"
                rel="noreferrer"
              >
                Security
                <ArrowUpRight size={10} />
              </a>
            </span>
          </footer>
        </main>
      </div>
      {toast && (
        <div className="toast" role="status">
          <Check size={15} />
          {toast}
        </div>
      )}
      {modal === "inbox" && (
        <Modal title="Create an inbox" onClose={closeModal}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              action(async () => {
                const box = await api("/api/inboxes", {
                  method: "POST",
                  body: JSON.stringify({ name }),
                });
                setModal("");
                setName("");
                selectInbox(box.id);
                setToast("Inbox created");
              });
            }}
          >
            <p>
              Give this endpoint a name. Each inbox has its own private capture
              URL.
            </p>
            <label htmlFor="inbox-name">Inbox name</label>
            <input
              id="inbox-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={40}
              placeholder="Payment events"
              required
              autoFocus
            />
            <button className="button primary" disabled={busy}>
              Create inbox
              <Plus size={14} />
            </button>
          </form>
        </Modal>
      )}
      {modal === "replay" && (
        <Modal title="Replay a redacted payload" onClose={closeModal}>
          <form
            onSubmit={(submit) => {
              submit.preventDefault();
              action(async () => {
                const result = await api(`/api/events/${event.id}/replay`, {
                  method: "POST",
                  body: JSON.stringify({ target, confirm: approved }),
                });
                setModal("");
                setToast(
                  `Replay completed: HTTP ${result.status} in ${result.latencyMs} ms`,
                );
                await load();
              });
            }}
          >
            <p>
              Only the stored redacted JSON is sent as POST. Original
              credentials, cookies, and signatures are not forwarded.
            </p>
            <label htmlFor="replay-url">Loopback HTTP endpoint</label>
            <input
              id="replay-url"
              type="url"
              value={target}
              onChange={(event) => setTarget(event.target.value)}
              required
              autoFocus
            />
            <small>
              The address is on the Vault server, not your browser's device.
            </small>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={approved}
                onChange={(event) => setApproved(event.target.checked)}
                required
              />
              <span>
                I authorize sending this redacted payload to the local endpoint.
              </span>
            </label>
            <button className="button primary" disabled={!approved || busy}>
              Replay request
              <Send size={14} />
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
