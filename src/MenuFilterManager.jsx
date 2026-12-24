import React, { useState } from "react";
import { Modal, requestId } from "./ui.jsx";
import { Pencil, Plus, Trash2 } from "lucide-react";

export default function MenuFilterManager({ groups, type, outletId, api, onRefresh, onClose, onChange, categoriesOnly = false }) {
  const [current, setCurrent] = useState(type || groups[0]?.id);
  const selected = groups.find(group => group.id === current) || groups[0];
  const [editing, setEditing] = useState(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const removing = editing?.action.startsWith("remove-");

  function begin(action, previousLabel = "") {
    setError("");
    setName(previousLabel);
    setEditing({ action, previousLabel, commandId: requestId() });
  }
  async function save(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api("/api/menu/filters", {
        method: "POST",
        body: { outletId, type: selected?.id, ...editing, label: name },
      });
      await onRefresh();
      const next = result.createdType || (editing.action === "remove-group"
        ? groups.find(group => group.custom && group.id !== selected?.id)?.id || (categoriesOnly ? null : "tags")
        : selected?.id);
      onChange(next);
      setCurrent(next);
      setEditing(null);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <Modal title="Manage menu categories" onClose={() => { if (!busy) onClose(); }} footer={editing ? <>
    <button type="button" className="button secondary" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
    <button type="submit" className={"button " + (removing ? "danger" : "primary")} form="menu-filter-editor" disabled={busy}>
      {busy ? "Saving…" : removing ? "Confirm removal" : "Save"}
    </button>
  </> : <button type="button" className="button secondary" onClick={onClose}>Done</button>}>
    {editing ? <form id="menu-filter-editor" className="menu-filter-editor" onSubmit={save}>
      {removing ? <p>Remove <strong>{editing.previousLabel}</strong> from the POS filters and the dishes using it?</p>
        : <label className="field">{editing.action.endsWith("-group") ? "Category name" : "Tag name"}
          <input autoFocus required maxLength={40} list={editing.action === "create-tag" ? "reusable-menu-tags" : undefined} value={name} disabled={busy}
            onChange={event => {
              setName(event.target.value);
              setEditing({ ...editing, commandId: requestId() });
            }}/>
        </label>}
      {editing.action === "create-tag" && <datalist id="reusable-menu-tags">
        {[...new Set(groups.filter(group => group.id !== selected.id).flatMap(group => group.tags))].map(tag => <option value={tag} key={tag}/>)}
      </datalist>}
      {error && <p className="error-message" role="alert">{error}</p>}
    </form> : <div className="menu-filter-editor">
      <div className="menu-filter-manager-actions">
        {selected && <label className="field">Category
          <select value={selected.id} onChange={event => setCurrent(event.target.value)}>
            {groups.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
          </select>
        </label>}
        <button type="button" className="button secondary" onClick={() => begin("create-group")}><Plus size={16}/> Add category</button>
      </div>
      <div className="menu-filter-manager-actions">
        {!categoriesOnly && <button type="button" className="button primary" onClick={() => begin("create-tag")}><Plus size={16}/> Add tag</button>}
        {selected?.custom && <>
          <button type="button" className="button secondary" onClick={() => begin("rename-group", selected.label)}><Pencil size={15}/> Rename category</button>
          <button type="button" className="button secondary" onClick={() => begin("remove-group", selected.label)}><Trash2 size={15}/> Remove category</button>
        </>}
      </div>
      {!categoriesOnly && (selected.tags.length ? <ul className="menu-filter-manager-list">
        {selected.tags.map(tag => <li key={tag}>
          <span>{tag}</span>
          <button type="button" className="icon-button" aria-label={"Edit " + tag} onClick={() => begin("rename-tag", tag)}><Pencil size={16}/></button>
          <button type="button" className="icon-button" aria-label={"Remove " + tag} onClick={() => begin("remove-tag", tag)}><Trash2 size={16}/></button>
        </li>)}
      </ul> : <p>No tags in {selected.label} yet.</p>)}
    </div>}
  </Modal>;
}
