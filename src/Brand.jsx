import React from "react";

const reloadSectionKey = scope => `plateora-logo-reload:${scope}`;

export function readLogoReloadSection(scope) {
  try { return sessionStorage.getItem(reloadSectionKey(scope)); }
  catch { return null; }
}

export function clearLogoReloadSection(scope) {
  try { sessionStorage.removeItem(reloadSectionKey(scope)); }
  catch { /* Reloading still works when browser storage is restricted. */ }
}

export default function Brand({ large = false, reloadScope, section, onRefresh }) {
  const interactive = Boolean(reloadScope);
  const Element = interactive ? "button" : "span";
  const className = `brand${large ? " brand-large" : ""}${interactive ? " brand-reload" : ""}`;
  function reload() {
    if (onRefresh) return onRefresh();
    try { if (section) sessionStorage.setItem(reloadSectionKey(reloadScope), section); }
    catch { /* Fall back to the usual workspace entry page. */ }
    window.location.reload();
  }
  const props = interactive
    ? { type: "button", onClick: reload, "aria-label": "Refresh Plateora", title: "Refresh Plateora" }
    : { role: "img", "aria-label": "Plateora" };

  return (
    <Element className={className} {...props}>
      <img className="brand-mark plateora-mark" src="/plateora-mark.svg" alt="" width="32" height="32" draggable={false} />
      <span className="brand-word" aria-hidden="true">Plate<span className="brand-accent">ora</span></span>
    </Element>
  );
}
