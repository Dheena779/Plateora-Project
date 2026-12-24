import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bell, Check, ChefHat, ChevronRight, ClipboardList, Megaphone, Package, PackageCheck, X } from "lucide-react";
import { isBusinessSupervisor } from "../server/plan-features.mjs";
import { money, requestId } from "./ui.jsx";
import "./notification-center.css";

const icons = { stock: Package, leave: ClipboardList, announcement: Megaphone, purchase: PackageCheck, kitchen: ChefHat };
const quantities = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });
const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const amount = (milli, unit) => `${quantities.format(milli / 1000)} ${unit}`;

function readSeen(key) {
  try {
    const ids = JSON.parse(localStorage.getItem(key) || "[]");
    return new Set(Array.isArray(ids) ? ids.filter(id => typeof id === "string") : []);
  } catch { return new Set(); }
}

function NotificationText({ item }) {
  return <>
    <strong>{item.title}</strong>
    {item.kind === "stock"
      ? <span>{amount(item.availableMilli, item.unit)} available · minimum {amount(item.minimumMilli, item.unit)}</span>
      : <span>{item.message}{item.amountPaise != null && ` · ${money(item.amountPaise)}`}</span>}
    {item.author && <small>{item.author}</small>}
    {item.createdAt && <time dateTime={item.createdAt}>{dateTime.format(new Date(item.createdAt))}</time>}
  </>;
}

export default function NotificationCenter({ data, api, onRefresh, onNavigate, readOnly }) {
  const key = `plateora-notifications:${data.user.id}:${data.outlet.id}`;
  const [seen, setSeen] = useState(() => readSeen(key));
  const migrated = useRef(false);
  const [marking, setMarking] = useState(false);
  const [readError, setReadError] = useState("");
  const [activeFeed, setActiveFeed] = useState(null);
  const [position, setPosition] = useState(null);
  const anchor = useRef(null);
  const panel = useRef(null);
  const panelId = useId();
  const [compose, setCompose] = useState(false);
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(null);
  const notifications = data.notifications.filter(item => item.kind !== "announcement");
  const announcements = data.notifications.filter(item => item.kind === "announcement");
  const entries = activeFeed === "announcements" ? announcements : notifications;
  const isRead = item => !item.actionRequired && (item.read || seen.has(item.id));
  const unread = entries.filter(item => !isRead(item) && !item.actionRequired);
  const label = activeFeed === "announcements" ? "Announcements" : "Notifications";
  const canMark = !readOnly && data.license?.writeAllowed !== false;
  const canAnnounce = canMark && isBusinessSupervisor(data.user);
  const outletId = data.outlet.id;

  useEffect(() => {
    if (!canMark || migrated.current) return;
    const legacy = readSeen(key);
    const ids = data.notifications.filter(item => !item.actionRequired && legacy.has(item.id) && !item.read).map(item => item.id).slice(0, 500);
    if (!ids.length) return;
    migrated.current = true;
    api("/api/notifications/read", {method: "POST", body: {outletId, ids}})
      .then(({readIds}) => {
        for (const id of readIds) legacy.delete(id);
        try {
          if (legacy.size) localStorage.setItem(key, JSON.stringify([...legacy]));
          else localStorage.removeItem(key);
        } catch { /* Existing device state can safely be submitted again. */ }
      })
      .catch(() => { /* Legacy state remains available on this device. */ });
  }, [api, canMark, data.notifications, key, outletId]);

  useLayoutEffect(() => {
    if (!activeFeed) return;
    const place = () => {
      const bounds = anchor.current.getBoundingClientRect();
      const width = Math.min(400, window.innerWidth - 24);
      setPosition({
        width,
        top: bounds.bottom + 8,
        right: Math.max(12, Math.min(window.innerWidth - bounds.right, window.innerWidth - width - 12)),
        maxHeight: Math.max(0, window.innerHeight - bounds.bottom - 20),
      });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [activeFeed]);

  useEffect(() => {
    if (!activeFeed) return;
    panel.current?.focus();
    const outside = event => {
      if (!panel.current?.contains(event.target) && !event.target.closest?.(".workspace-feed-trigger"))
        setActiveFeed(null);
    };
    const escape = event => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      closeFeed();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [activeFeed]);

  function closeFeed() {
    setActiveFeed(null);
    anchor.current?.focus();
  }

  async function mark(items) {
    if (!canMark || marking || !items.length) return;
    setMarking(true);
    setReadError("");
    try {
      const ids = items.map(item => item.id);
      for (let at = 0; at < ids.length; at += 500) {
        const {readIds} = await api("/api/notifications/read", {
          method: "POST", body: {outletId, ids: ids.slice(at, at + 500)},
        });
        setSeen(current => new Set([...current, ...readIds]));
      }
    } catch (err) {
      setReadError(err.message || "Read status could not be saved.");
    } finally { setMarking(false); }
  }

  async function publish(event) {
    event.preventDefault();
    if (busy || !canAnnounce || !title.trim() || !message.trim()) return;
    setBusy(true);
    setError("");
    const body = pending || { outletId: data.outlet.id, commandId: requestId(), title: title.trim(), message: message.trim() };
    try {
      await api("/api/notifications/announcements", { method: "POST", body });
      setPending(null);
      setCompose(false);
      setTitle("");
      setMessage("");
      await onRefresh();
    } catch (err) {
      setPending(err.status && err.status < 500 ? null : body);
      setError(err.message || "Announcement could not be posted.");
    } finally { setBusy(false); }
  }

  return <>
    <div className="workspace-feed-triggers">
      {[
        ["notifications", "Notifications", Bell, notifications],
        ["announcements", "Announcements", Megaphone, announcements],
      ].map(([id, title, Icon, items]) => {
        const count = items.filter(item => !isRead(item)).length;
        return <button key={id} className="icon-button notification-trigger workspace-feed-trigger" type="button"
          aria-label={title} aria-haspopup="dialog" aria-expanded={activeFeed === id}
          aria-controls={activeFeed === id ? panelId : undefined}
          title={count ? `${count} unread · ${title}` : title}
          onClick={event => {
            anchor.current = event.currentTarget;
            setActiveFeed(current => current === id ? null : id);
          }}>
          <Icon size={18} aria-hidden="true" />
          {count > 0 && <span className="notification-count" aria-hidden="true">{count > 99 ? "99+" : count}</span>}
        </button>;
      })}
    </div>
    {activeFeed && createPortal(
      <section className="workspace-feed-panel" role="dialog" aria-label={label} tabIndex={-1}
        id={panelId} ref={panel} style={position ?? { visibility: "hidden" }}>
        <header className="workspace-feed-heading">
          <h2>{label}</h2>
          {canMark && entries.length > 0 && <button className="button ghost" type="button" disabled={!unread.length || marking} onClick={() => mark(unread)}><Check size={15} />Mark all as read</button>}
          <button className="icon-button" type="button" aria-label={`Close ${label.toLowerCase()}`} onClick={closeFeed}><X size={17} /></button>
        </header>
        {readError && <p className="error-message" role="alert">{readError}</p>}
        {activeFeed === "announcements" && canAnnounce && (
          <div className="notification-actions">
            <button className="button secondary" type="button" disabled={busy} aria-expanded={compose} onClick={() => setCompose(value => !value)}>
              <Megaphone size={16} />{compose ? "Hide announcement form" : "New announcement"}
            </button>
          </div>
        )}
        {activeFeed === "announcements" && compose && <form className="notification-form" onSubmit={publish}>
          <label className="field">Title<input required maxLength={100} value={title} disabled={busy || !!pending} onChange={event => setTitle(event.target.value)} /></label>
          <label className="field">Announcement<textarea required maxLength={1000} rows={3} value={message} disabled={busy || !!pending} onChange={event => setMessage(event.target.value)} /></label>
          {error && <p className="error-message" role="alert">{error}</p>}
          <button className="button primary" type="submit" disabled={busy || !title.trim() || !message.trim()}>
            {busy ? "Publishing…" : pending ? "Retry announcement" : "Publish to this outlet"}
          </button>
        </form>}
        {entries.length ? <ul className="notification-list">
          {entries.map(item => {
            const Icon = icons[item.kind];
            const read = isRead(item);
            const details = <>
              <span className="notification-icon" data-kind={item.kind}><Icon size={18} aria-hidden="true" /></span>
              <span className="notification-text"><NotificationText item={item} /></span>
              {item.destination && <ChevronRight size={17} aria-hidden="true" />}
              {!read && <span className="notification-unread" aria-label={item.actionRequired ? "Awaiting kitchen completion" : "Unread"} />}
            </>;
            return <li key={item.id}>
              {item.destination || (canMark && !read)
                ? <button type="button" className="notification-item" disabled={marking} onClick={() => {
                  if (!read && !item.actionRequired) mark([item]);
                  if (item.destination) { setActiveFeed(null); onNavigate(item.destination, item); }
                }}>{details}</button>
                : <div className="notification-item">{details}</div>}
            </li>;
          })}
        </ul> : <p className="notification-empty">No {label.toLowerCase()} for this outlet.</p>}
      </section>, document.body)}
  </>;
}
