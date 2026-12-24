import RefreshButton from "./RefreshButton.jsx";
import AdaptiveActions from "./AdaptiveActions.jsx";
import React, { useEffect, useRef, useState } from "react";
import { SalesChart, WorkspaceState, useWorkspace } from './WorkspaceKit.jsx';
import {
  Plus,
  Search,
  Pencil,
  Trash2,
  Check,
  X,
  ArrowUpRight,
  CreditCard,
  Building2,
  Radio,
  Receipt,
  Package,
  AlertCircle,
} from "lucide-react";
import "./admin.css";
import DateRangePicker from "./DateRangePicker.jsx";
import MenuFilterManager from "./MenuFilterManager.jsx";
import { menuFilterKey } from "../server/menu-filters.mjs";
import { calculateOutletGst } from "../server/gst-amounts.mjs";
import { MAX_EXTRA_PRICE_PAISE, MAX_MENU_EXTRAS } from "../server/menu-extras.mjs";
import { today } from "./business-data.js";
import { Modal, requestId } from "./ui.jsx";
import { downloadCsv, downloadFile } from "./business-data.js";
import { menuCsvHeaders, menuCsvRow, parseMenuCsv } from "../server/menu-csv.mjs";
import OutletServiceSettings from "./OutletServiceSettings.jsx";
import {RestaurantLicenseCard} from "./PlatformAdmin.jsx";
import PaymentSettings from "./PaymentSettings.jsx";
import {BillHistorySettings} from "./BillHistoryControls.jsx";
import {hasPlanFeature, STANDARD_PLAN} from '../server/plan-features.mjs';

const money = (value) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format((value || 0) / 100);
const EMPTY_ITEM = {
  name: "",
  description: "",
  category: "Mains",
  tags: [],
  cuisines: [],
  customFilters: {},
  price: "",
  productionCost: "",
  offer: null,
  available: true,
  vegetarian: true,
  extras: [],
  code: "",
  preparationMode: "kitchen",
  publishAt: "",
  archiveAt: "",
  dineInPrice: "",
  takeawayPrice: "",
  takeawayPackagingFee: "",
  deliveryPrice: "",
  swiggyPrice: "",
  zomatoPrice: "",
  websitePrice: "",
};
const localDateTime = value => value
  ? new Date(Date.parse(value) + 330 * 60000).toISOString().slice(0, 16) : "";
const scheduledISO = value => value ? new Date(value + "+05:30").toISOString() : null;

function ErrorMessage({ error }) {
  return error ? (
    <p className="admin-error" role="alert">
      <AlertCircle size={16} />
      {error}
    </p>
  ) : null;
}

function MenuFileImport({ outletId, api, onClose, onImported, items }) {
  const [upload, setUpload] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function choose(file) {
    setUpload(null);
    setError("");
    if (!file) return;
    try {
      const excel = /\.xlsx$/i.test(file.name);
      if (file.size > (excel ? 1024 : 256) * 1024) {
        throw new Error(excel ? "Choose an Excel file smaller than 1 MB." : "Choose a menu CSV smaller than 256 KB.");
      }
      const csv = excel ? await (await import("./menu-workbook.js")).menuWorkbookCsv(file) : await file.text();
      const rows = parseMenuCsv(csv);
      setUpload({ csv, count: rows.length, commandId: requestId() });
    } catch (error) {
      setError(error.message);
    }
  }
  async function save() {
    if (!upload || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api("/api/menu/import", {
        method: "POST", body: { outletId, csv: upload.csv, commandId: upload.commandId },
      });
      onClose();
      onImported(result);
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }
  return <Modal title="Import menu file" onClose={() => { if (!busy) onClose(); }} footer={<>
    <button className="button secondary" onClick={onClose} disabled={busy}>Cancel</button>
    <button className="button primary" onClick={save} disabled={!upload || busy}>{busy ? "Importing…" : "Import menu items"}</button>
  </>}>
    <p>Use the same item code to update a dish. A new code creates a new dish. Choose saved tags and cuisines in Excel. In CSV, separate multiple selections with |. Optional dates use ISO date and time.</p>
    <button className="button secondary" onClick={() => downloadCsv("plateora-current-menu.csv", menuCsvHeaders, items.map(menuCsvRow))}
      disabled={!items.length || busy}>Download current menu</button>
    <label className="field">Menu file
      <input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={event => choose(event.target.files?.[0])}/>
    </label>
    {upload && <p role="status">{upload.count} menu rows ready to import.</p>}
    <ErrorMessage error={error}/>
  </Modal>;
}

function selectedMenuFilters(choices = [], selected = []) {
  const keys = new Set(selected.map(value => value.trim().replace(/\s+/g, " ").toLowerCase()));
  return choices.filter(value => keys.has(value.trim().replace(/\s+/g, " ").toLowerCase()));
}

function MenuTags({ groups, form, setForm }) {
  const [category, setCategory] = useState("");
  const [query, setQuery] = useState("");
  const selected = groups.find(group => group.id === category);
  const assignments = group => group.custom ? form.customFilters[group.id] || [] : form[group.id];
  function toggle(tag) {
    const existing = assignments(selected);
    const values = existing.includes(tag) ? existing.filter(value => value !== tag) : [...existing, tag];
    setForm(selected.custom
      ? {...form, customFilters:{...form.customFilters, [selected.id]:values}}
      : {...form, [selected.id]:values});
  }
  return <div className="menu-editor-assignments">
    <label>Tag group<select value={category} onChange={event => { setCategory(event.target.value); setQuery(""); }}>
      <option value="">Choose a tag group</option>
      {groups.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
    </select></label>
    {selected && <>
      <label>Find a tag<input type="search" value={query} placeholder="Search tags in this category" onChange={event => setQuery(event.target.value)} /></label>
      <div className="menu-filter-choices" role="group" aria-label={selected.label + " tags"}>
        {selected.tags.filter(tag => tag.toLowerCase().includes(query.trim().toLowerCase())).map(tag => {
          const chosen = assignments(selected).includes(tag);
          return <label key={tag}><input type="checkbox" checked={chosen}
            disabled={!chosen && assignments(selected).length >= 12} onChange={() => toggle(tag)}/>{tag}</label>;
        })}
        {!selected.tags.length && <p className="op-form-help">Add tags using Manage categories.</p>}
      </div>
    </>}
    <div className="menu-assignment-summary" aria-label="Selected category tags">
      {groups.flatMap(group => {
        const tags = assignments(group);
        return tags.map(tag => (
        <button type="button" className="button secondary" key={group.id + ":" + tag}
          onClick={() => { setCategory(group.id); setQuery(tag); }}>{group.label}{tag && " · " + tag}</button>
        ));
      })}
    </div>
  </div>;
}

function MenuCategories({ groups, primaryCategories, form, setForm }) {
  function toggleCategory(group, included) {
    setForm(current => {
      const customFilters = { ...current.customFilters };
      if (included) customFilters[group.id] ??= [];
      else delete customFilters[group.id];
      return { ...current, customFilters };
    });
  }

  return <div className="menu-editor-assignments">
    <label>Primary category
      <select value={form.category} onChange={event => {
        const category = event.target.value;
        setForm(current => ({ ...current, category }));
      }}>
        {primaryCategories.map(category => <option key={category}>{category}</option>)}
      </select>
    </label>
    {groups.length > 0 && <fieldset className="menu-editor-details">
      <legend>Additional POS categories</legend>
      <div className="menu-filter-choices">
        {groups.filter(group => menuFilterKey(group.label) !== menuFilterKey(form.category)).map(group =>
          <label key={group.id}><input type="checkbox" checked={Object.hasOwn(form.customFilters, group.id)}
            onChange={event => toggleCategory(group, event.target.checked)}/>{group.label}</label>
        )}
      </div>
    </fieldset>}
  </div>;
}

function MenuPriceGst({ price, config }) {
  if (config?.enabled === false) return <small className="menu-price-gst">GST off</small>;
  const rate = ((config?.cgstBps ?? 250) + (config?.sgstBps ?? 250)) / 100;
  const inclusive = config?.priceMode === "inclusive";
  const amount = Number(price);
  const preview = price !== "" && Number.isFinite(amount) && amount >= 0
    ? calculateOutletGst(Math.round(amount * 100), config)
    : null;
  return <small className="menu-price-gst">
    <span>{rate}% GST {inclusive ? "included" : "excluded"}</span>
    {preview && <span>GST {money(preview.taxPaise)} · Customer pays {money(preview.totalPaise)}</span>}
  </small>;
}

function MenuExtrasEditor({ extras, onChange, taxConfig }) {
  function updateExtra(id, patch) {
    onChange(extras.map(extra => extra.id === id ? { ...extra, ...patch } : extra));
  }

  return <fieldset className="menu-editor-details menu-extras-editor">
    <legend>Extra (optional)</legend>
    {extras.map((extra, index) => <div className="menu-extra-row" key={extra.id}>
      <label>Extra name<input required maxLength={60} value={extra.name}
        onChange={event => updateExtra(extra.id, { name: event.target.value })}/></label>
      <label>Extra price (₹)<input aria-label="Extra price (₹)" type="number" required min="0" max={MAX_EXTRA_PRICE_PAISE / 100} step=".01"
        value={extra.price} onChange={event => updateExtra(extra.id, { price: event.target.value })}/>
        <MenuPriceGst price={extra.price} config={taxConfig}/>
      </label>
      <button type="button" className="icon-button" aria-label={"Remove extra " + (index + 1)}
        onClick={() => onChange(extras.filter(option => option.id !== extra.id))}><Trash2 size={16}/></button>
    </div>)}
    <button type="button" className="button secondary" disabled={extras.length >= MAX_MENU_EXTRAS}
      onClick={() => onChange([...extras, { id: requestId(), name: "", price: "" }])}><Plus size={16}/> Add extra</button>
  </fieldset>;
}

function MenuSchedule({ start, end, onChange, required = false }) {
  const [preset, setPreset] = useState("custom");
  const range = [start?.slice(0, 10) || end?.slice(0, 10) || today(), end?.slice(0, 10) || start?.slice(0, 10) || today()];
  return <div className="menu-item-schedule">
    <div className="menu-schedule-heading">
      <strong>{required ? "Offer schedule" : "Publishing schedule"}</strong>
      <DateRangePicker range={range} preset={preset} setPreset={setPreset} triggerLabel={required ? "Choose offer dates" : "Choose publishing dates"}
        dialogLabel={required ? "Select offer dates" : "Select publishing dates"} setRange={([from,to]) =>
          onChange(from + "T" + (start?.slice(11) || "00:00"), to + "T" + (end?.slice(11) || "23:59"))} />
    </div>
    <div className="admin-form-row">
      <label>{required ? "Offer starts (India)" : "Publish from (India)"}<input type="datetime-local" required={required}
        value={start || ""} onChange={event => { setPreset("custom"); onChange(event.target.value, end); }} /></label>
      <label>{required ? "Offer ends (India)" : "Archive from (India)"}<input type="datetime-local" required={required}
        value={end || ""} onChange={event => { setPreset("custom"); onChange(start, event.target.value); }} /></label>
    </div>
  </div>;
}

async function menuPhotoJpeg(file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 12 * 1024 * 1024)
    throw new Error("Choose a JPG, PNG, or WebP photo up to 12 MB.");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 720 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [.82, .65, .45]) {
      const jpeg = canvas.toDataURL("image/jpeg", quality).split(",")[1];
      if (jpeg && jpeg.length <= 262144) return jpeg;
    }
    throw new Error("Choose a smaller photo.");
  } finally {
    bitmap.close();
  }
}

function unitMargin(price, cost, config) {
  return calculateOutletGst(price, config).taxablePaise - cost;
}

export function MenuView({ data, api, onRefresh, onNotice, onTrackIngredients }) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [managingCategories, setManagingCategories] = useState(false);
  const [importing, setImporting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [form, setForm] = useState(EMPTY_ITEM);
  const estimatedMargin = form.productionCost !== "" && form.price !== ""
    ? unitMargin(Math.round(Number(form.price) * 100), Math.round(Number(form.productionCost) * 100), data.outlet.taxConfig)
    : null;
  const [packagingMode, setPackagingMode] = useState("default");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const busyRef = useRef(false);
  busyRef.current = busy;
  const owner =
    data.user.role === "owner" || !!data.user.permissions?.menu?.write;
  const filters = data.outlet.menuFilters || {};
  const groups = [
    ...(filters.groups || []).map(group => ({...group, custom:true})),
    {id:"tags", label:"Tags", tags:filters.tags || []},
    {id:"cuisines", label:"Cuisines", tags:filters.cuisines || []},
  ];
  const managedCategories = groups.filter(group => group.custom);
  const primaryCategories = [...new Set(["Mains", form.category, ...data.menu.map(item => item.category)])];
  const tagGroups = groups.filter(group => group.tags.length && (!group.custom || Object.hasOwn(form.customFilters, group.id)));
  const categories = [...new Set([...managedCategories.map(group => group.label), ...data.menu.map(item => item.category)])];
  const itemCategories = item => [item.category, ...managedCategories
    .filter(group => Object.hasOwn(item.customFilters || {}, group.id) && menuFilterKey(group.label) !== menuFilterKey(item.category))
    .map(group => group.label)];
  const items = data.menu.filter(
    (item) =>
      (category === "All" || itemCategories(item).includes(category)) &&
      `${item.name} ${item.category} ${itemCategories(item).join(" ")} ${[...(item.tags || []), ...Object.values(item.customFilters || {}).flat()].join(" ")}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );

  const [photoLoading, setPhotoLoading] = useState(false);
  async function choosePhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setPhotoLoading(true);
    setError("");
    try {
      const photoJpeg = await menuPhotoJpeg(file);
      setForm(current => ({...current, photoJpeg}));
    } catch (failure) {
      setError(failure.message || "This photo could not be opened.");
    } finally {
      setPhotoLoading(false);
    }
  }
  const photoPreview = form.photoJpeg === undefined ? form.photoUrl :
    form.photoJpeg ? `data:image/jpeg;base64,${form.photoJpeg}` : null;

  function closeEditor() {
    setEditing(null);
  }
  useEffect(() => {
    setEditing(null);
    setManagingCategories(false);
    setRemoving(null);
    setImporting(false);
    setError("");
    setCategory("All");
  }, [data.outlet.id]);
  useEffect(() => {
    if (!editing || removing) return;
    const previous = document.activeElement;
    const dialog = document.querySelector(".admin-modal");
    const controls = () => [
      ...(dialog?.querySelectorAll(
        "button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled)",
      ) || []),
    ];
    dialog?.querySelector("input")?.focus();
    const keydown = (event) => {
      if (document.querySelector(".plateora-date-popover")) return;
      if (event.key === "Escape" && !busyRef.current) closeEditor();
      if (event.key === "Tab") {
        const elements = controls();
        if (!elements.length) {
          event.preventDefault();
          return;
        }
        if (event.shiftKey && document.activeElement === elements[0]) {
          event.preventDefault();
          elements.at(-1).focus();
        } else if (
          !event.shiftKey &&
          document.activeElement === elements.at(-1)
        ) {
          event.preventDefault();
          elements[0].focus();
        }
      }
    };
    document.addEventListener("keydown", keydown);
    return () => {
      document.removeEventListener("keydown", keydown);
      if (previous?.isConnected) previous.focus();
    };
  }, [!!editing, !!removing]);
  function open(item) {
    setPackagingMode(item?.takeawayPackagingFeePaise == null ? "default" : "custom");
    setEditing(item || "new");
    setForm(
      item
        ? {
            ...item,
            extras: (item.extras || []).map(extra => ({ id: extra.id, name: extra.name, price: String(extra.pricePaise / 100) })),
            price: (item.pricePaise / 100).toFixed(2),
            productionCost: item.productionCostPaise == null ? "" : item.productionCostPaise / 100,
            available: item.availableForSale ?? item.available,
            code: item.code || "",
            tags: selectedMenuFilters(data.outlet.menuFilters?.tags, item.tags),
            cuisines: selectedMenuFilters(data.outlet.menuFilters?.cuisines, item.cuisines),
            customFilters: item.customFilters || {},
            offer: item.offer ? {...item.offer, value:item.offer.type === "fixed" ? item.offer.value / 100 : item.offer.value, from:localDateTime(item.offer.from), to:localDateTime(item.offer.to)} : null,
            preparationMode: item.preparationMode || "kitchen",
            publishAt: localDateTime(item.publishAt),
            archiveAt: localDateTime(item.archiveAt),
            dineInPrice:
              item.channelPrices?.["dine-in"] == null
                ? ""
                : item.channelPrices["dine-in"] / 100,
            takeawayPackagingFee: item.takeawayPackagingFeePaise == null ? "" : String(item.takeawayPackagingFeePaise / 100),
            takeawayPrice:
              item.channelPrices?.takeaway == null
                ? ""
                : item.channelPrices.takeaway / 100,
            deliveryPrice:
              item.channelPrices?.delivery == null
                ? ""
                : item.channelPrices.delivery / 100,
            swiggyPrice:
              item.channelPrices?.swiggy == null
                ? ""
                : item.channelPrices.swiggy / 100,
            zomatoPrice:
              item.channelPrices?.zomato == null
                ? ""
                : item.channelPrices.zomato / 100,
            websitePrice:
              item.channelPrices?.website == null
                ? ""
                : item.channelPrices.website / 100,
          }
        : { ...EMPTY_ITEM },
    );
    setError("");
  }
  async function save(event) {
    event.preventDefault();
    if (busy || photoLoading) return;
    const price = Number(form.price);
    if (!Number.isFinite(price) || price <= 0 || price > 100000) {
      setError("Enter a price between ₹0.01 and ₹1,00,000.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api(
        editing === "new"
          ? "/api/menu"
          : `/api/menu/${encodeURIComponent(editing.id)}`,
        {
          method: editing === "new" ? "POST" : "PATCH",
          body: {
            outletId: data.outlet.id,
            name: form.name.trim(),
            description: form.description.trim(),
            category: form.category,
            offer: form.offer ? {...form.offer, value:form.offer.type === "fixed" ? Math.round(Number(form.offer.value)*100) : Number(form.offer.value), from:scheduledISO(form.offer.from), to:scheduledISO(form.offer.to)} : null,
            tags: form.tags,
            cuisines: form.cuisines,
            customFilters: form.customFilters,
            pricePaise: Math.round(price * 100),
            productionCostPaise: form.productionCost === "" ? null : Math.round(Number(form.productionCost) * 100),
            available: form.available,
            vegetarian: form.vegetarian,
            extras: form.extras.map(extra => ({ id: extra.id, name: extra.name.trim(), pricePaise: Math.round(Number(extra.price) * 100) })),
            code: form.code.trim() || undefined,
            preparationMode: form.preparationMode,
            photoJpeg: form.photoJpeg,
            takeawayPackagingFeePaise: packagingMode === "default" ? null : Math.round(Number(form.takeawayPackagingFee) * 100),
            publishAt: scheduledISO(form.publishAt),
            archiveAt: scheduledISO(form.archiveAt),
            channelPrices: Object.fromEntries(
              [
                ["dine-in", "dineInPrice"],
                ["takeaway", "takeawayPrice"],
                ["delivery", "deliveryPrice"],
                ["swiggy", "swiggyPrice"],
                ["zomato", "zomatoPrice"],
                ["website", "websitePrice"],
              ]
                .filter(
                  ([channel, field]) =>
                    form[field] !== "" && form[field] != null,
                )
                .map(([channel, field]) => [
                  channel,
                  Math.round(Number(form[field]) * 100),
                ]),
            ),
          },
        },
      );
      await onRefresh();
      closeEditor();
      onNotice(editing === "new" ? "Menu item added." : "Menu item updated.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function removeItem() {
    setBusy(true);
    setError("");
    try {
      await api("/api/menu/" + encodeURIComponent(removing.id), {
        method: "DELETE", body: { outletId: data.outlet.id, commandId: removing.commandId },
      });
      await onRefresh();
      setRemoving(null);
      onNotice("Menu item removed.");
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  async function downloadTemplate() {
    setDownloading(true);
    setError("");
    try {
      const { createMenuWorkbook } = await import("./menu-workbook.js");
      const { tags = [], cuisines = [] } = data.outlet.menuFilters || {};
      const categories = [...new Set(data.menu.map(item => item.category))].sort();
      const workbook = await createMenuWorkbook({ categories, tags, cuisines });
      downloadFile("plateora-menu-template.xlsx", new Blob([workbook], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setDownloading(false);
    }
  }
  async function toggle(item) {
    setBusy(true);
    setError("");
    try {
      await api(`/api/menu/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        body: { outletId: data.outlet.id, available: !item.available },
      });
      await onRefresh();
      onNotice(
        `${item.name} ${item.available ? "marked unavailable" : "is available"}.`,
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="admin-page">
      <div className="admin-heading">
        <div>
          <h1>Menu management</h1>
          <p>Keep your menu ready for service at {data.outlet.name}.</p>
        </div>
        {owner && (
          <AdaptiveActions className="op-inline-actions" moreLabel="More menu actions">
            <button className="button secondary" onClick={downloadTemplate} disabled={downloading}>{downloading ? "Preparing…" : "Download Excel template"}</button>
            <button className="button secondary" onClick={() => downloadCsv("plateora-menu-template.csv", menuCsvHeaders, [])}>Download CSV template</button>
            <button className="button secondary" onClick={() => setImporting(true)}>Import CSV or Excel</button>
            <button className="button secondary" onClick={() => setManagingCategories(true)}>Manage categories</button>
            <button className="admin-primary" onClick={() => open(null)}><Plus size={18} />Add item</button>
          </AdaptiveActions>
        )}
      </div>
      <div className="admin-toolbar">
        <label className="admin-search search-control">
          <Search size={18} />
          <input
            aria-label="Search menu items"
            placeholder="Search items or categories"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label className="admin-select-label">
          Category
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option>All</option>
            {categories.map((cat) => (
              <option key={cat}>{cat}</option>
            ))}
          </select>
        </label>
        <span className="admin-muted">{items.length} items</span>
      </div>
      <ErrorMessage error={!editing ? error : ""} />
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Item</th>
              <th>Category</th>
              <th>Price / tax</th>
              <th>Availability</th>
              {owner && (
                <th>
                  <span className="admin-sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td>
                  <div className="admin-item-name">
                    <span
                      className={`admin-food-mark ${item.vegetarian ? "veg" : "nonveg"}`}
                      aria-label={
                        item.vegetarian ? "Vegetarian" : "Non vegetarian"
                      }
                    />
                    <div>
                      <strong>{item.name}</strong>
                      <small>
                        {item.code ? `${item.code} · ` : ""}
                        {item.description}
                      </small>
                      <span className="menu-schedule-hint">{item.preparationMode === "counter" ? "Ready at counter" : item.preparationMode==='both' ? "Dine-in kitchen · takeaway ready" : "Kitchen preparation"}</span>
                      {onTrackIngredients && <button type="button" className="text-button menu-ingredient-link"
                        aria-label={`Track ingredients for ${item.name}`} onClick={() => onTrackIngredients(item.id)}>
                        Track ingredients
                      </button>}
                      {(item.publishAt || item.archiveAt) && (
                        <span className="menu-schedule-hint">
                          {item.archiveAt &&
                          new Date(item.archiveAt) <= new Date()
                            ? "Archived"
                            : item.publishAt &&
                                new Date(item.publishAt) > new Date()
                              ? `Scheduled ${new Date(item.publishAt).toLocaleString("en-IN")}`
                              : "Scheduled lifecycle configured"}
                        </span>
                      )}
                    </div>
                  </div>
                </td>
                <td>{itemCategories(item).join(" · ")}{item.tags?.length > 0 &&
                  <small className="menu-schedule-hint">{item.tags.join(" · ")}</small>}
                  {item.cuisines?.length > 0 && <small className="menu-schedule-hint">{item.cuisines.join(" · ")}</small>}
                </td>
                <td className="admin-amount">
                  {money(item.pricePaise)}
                  {owner && item.productionCostPaise != null && <small className="menu-schedule-hint">
                    Cost {money(item.productionCostPaise)} · Gross profit {money(unitMargin(item.pricePaise, item.productionCostPaise, data.outlet.taxConfig))}
                  </small>}
                  <small className="menu-schedule-hint">
                    {data.outlet.taxConfig?.enabled === false ? "GST disabled" : `${((data.outlet.taxConfig?.cgstBps ?? 250) + (data.outlet.taxConfig?.sgstBps ?? 250)) / 100}% GST · ${data.outlet.taxConfig?.priceMode === "inclusive" ? "included" : "added"}`}
                  </small>
                </td>
                <td>
                  {owner ? (
                    <button
                      className={`admin-status-button ${item.available ? "is-available" : ""}`}
                      onClick={() => toggle(item)}
                      disabled={busy}
                      aria-label={`${item.available ? "Mark unavailable" : "Make available"}: ${item.name}`}
                    >
                      <span />
                      {item.available ? "Available" : "Unavailable"}
                    </button>
                  ) : (
                    <span>{item.available ? "Available" : "Unavailable"}</span>
                  )}
                </td>
                {owner && (
                  <td>
                    <button
                      className="admin-icon-button"
                      aria-label={`Edit ${item.name}`}
                      onClick={() => open(item)}
                    >
                      <Pencil size={16} />
                    </button>
                    <button type="button" className="admin-icon-button" aria-label={"Remove " + item.name}
                      onClick={() => { setError(""); setRemoving({ ...item, commandId: requestId() }); }}>
                      <Trash2 size={16} />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {items.length === 0 && (
          <div className="admin-empty">
            <Package size={30} />
            <h3>No matching menu items</h3>
            <p>Try a different name or category.</p>
          </div>
        )}
      </div>
      {importing && <MenuFileImport outletId={data.outlet.id} items={data.menu} api={api}
        onClose={() => setImporting(false)}
        onImported={async ({ created, updated }) => {
          await onRefresh();
          onNotice(`Menu imported. ${created} created · ${updated} updated.`);
        }}/>}
      {managingCategories && <MenuFilterManager groups={groups} outletId={data.outlet.id} api={api} onRefresh={onRefresh}
        onClose={() => setManagingCategories(false)} onChange={() => {}} />}
      {removing && <Modal title="Remove menu item?" onClose={() => { if (!busy) setRemoving(null); }} footer={<>
        <button type="button" className="button secondary" onClick={() => setRemoving(null)} disabled={busy}>Cancel</button>
        <button type="button" className="button danger" onClick={removeItem} disabled={busy}>{busy ? "Removing…" : "Remove item"}</button>
      </>}>
        <p>{removing.name} will be removed from the active menu. Past bills and kitchen tickets keep their records.</p>
        <ErrorMessage error={error} />
      </Modal>}
      {editing && !removing && (
        <div
          className="admin-modal-backdrop"
          onClick={() => !busy && closeEditor()}
        >
          <section
            className="admin-modal menu-item-editor"
            role="dialog"
            aria-modal="true"
            aria-labelledby="menu-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="admin-modal-heading">
              <div>
                <h2 id="menu-modal-title">
                  {editing === "new" ? "Add menu item" : "Edit menu item"}
                </h2>
                <p>{data.outlet.name}</p>
              </div>
              <button
                aria-label="Close item editor"
                className="admin-icon-button"
                disabled={busy}
                onClick={closeEditor}
              >
                <X size={20} />
              </button>
            </div>
            <form onSubmit={save}>
              <div className="menu-item-editor-layout">
                <section className="menu-editor-column" aria-label="Dish and pricing">
                  <h3>Dish and pricing</h3>
                  <div className="admin-form-row">
                    <label>Item name<input required maxLength={100} value={form.name}
                      onChange={event => setForm({...form,name:event.target.value})}/></label>
                    <label>Item code<input maxLength={40} value={form.code} placeholder="Auto-generated if blank"
                      onChange={event => setForm({...form,code:event.target.value})}/></label>
                  </div>
                  <label>Description<textarea maxLength={240} rows={2} value={form.description}
                    onChange={event => setForm({...form,description:event.target.value})}/></label>
                  <div className="admin-form-row">
                    <label>Making cost per item (₹)<input type="number" min="0" max="100000" step=".01" value={form.productionCost}
                      onChange={event => setForm({...form,productionCost:event.target.value})}/></label>
                    <label>Selling price (₹)<input aria-label="Selling price (₹)" required type="number" min=".01" max="100000" step=".01" value={form.price}
                      onChange={event => setForm({...form,price:event.target.value})}/>
                      <MenuPriceGst price={form.price} config={data.outlet.taxConfig}/>
                    </label>
                  </div>
                  <label className="menu-profit-field">Estimated gross profit per item
                    <output data-sign={estimatedMargin > 0 ? "positive" : estimatedMargin < 0 ? "negative" : "neutral"}>
                      {estimatedMargin === null ? "—" : `${estimatedMargin > 0 ? "+" : estimatedMargin < 0 ? "−" : ""}${money(Math.abs(estimatedMargin))}`}
                    </output>
                  </label>
                  <label>Preparation mode<select value={form.preparationMode} onChange={event => setForm({...form,preparationMode:event.target.value})}>
                      <option value="kitchen">Made to order</option><option value="counter">Ready to serve</option>
                      {editing?.preparationMode === "both" && <option value="both">Legacy · cook dine-in only</option>}
                    </select><small>Takeaway sends both types to the kitchen. Ready-to-serve items go for packing.</small></label>
                  <div className="menu-photo-editor">
                    {photoPreview && <img src={photoPreview} alt="Dish photo preview"/>}
                    <div>
                      <label>Item photo (optional)<input type="file" accept="image/jpeg,image/png,image/webp"
                        disabled={busy || photoLoading} onChange={choosePhoto}/></label>
                      {photoPreview && <button type="button" className="button secondary" disabled={busy || photoLoading}
                        onClick={() => setForm(current => ({...current, photoJpeg: null}))}>Remove photo</button>}
                    </div>
                  </div>
                  <label>Packaging charge<select value={packagingMode}
                    onChange={event => { setPackagingMode(event.target.value); setForm({...form,takeawayPackagingFee:event.target.value === "default" ? "" : "0"}); }}>
                    <option value="default">Outlet default ({money(data.outlet.takeawayPackagingFeePerItemPaise ?? 1000)})</option>
                    <option value="custom">Custom charge for this item</option>
                  </select></label>
                  {packagingMode === "custom" && <label>Custom packaging per item (₹)<input required type="number" min="0" max="10000" step=".01"
                    value={form.takeawayPackagingFee} onChange={event => setForm({...form,takeawayPackagingFee:event.target.value})}/></label>}
                  <div className="menu-editor-flags">
                    <label className="admin-check-label"><input type="checkbox" checked={form.vegetarian}
                      onChange={() => setForm(current => ({...current, vegetarian: true}))}/> Vegetarian item</label>
                    <label className="admin-check-label"><input type="checkbox" checked={!form.vegetarian}
                      onChange={() => setForm(current => ({...current, vegetarian: false}))}/> Non-vegetarian item</label>
                    <label className="admin-check-label"><input type="checkbox" checked={form.available}
                      onChange={event => setForm({...form,available:event.target.checked})}/> Available for sale</label>
                  </div>
                </section>
                <section className="menu-editor-column" aria-label="Menu placement and schedule">
                  <h3>Menu placement</h3>
                  <MenuCategories groups={managedCategories} primaryCategories={primaryCategories} form={form} setForm={setForm}/>
                  {tagGroups.length > 0 && <details className="menu-editor-details">
                    <summary>Tags and cuisines</summary>
                    <MenuTags groups={tagGroups} form={form} setForm={setForm}/>
                  </details>}
                  <MenuExtrasEditor extras={form.extras} taxConfig={data.outlet.taxConfig} onChange={extras => setForm(current => ({...current, extras}))}/>
                  <details className="menu-editor-details" open={form.publishAt || form.archiveAt ? true : undefined}>
                    <summary>Schedule availability</summary>
                    <MenuSchedule start={form.publishAt} end={form.archiveAt}
                      onChange={(publishAt,archiveAt) => setForm({...form,publishAt,archiveAt})}/>
                  </details>
                  <label className="admin-check-label"><input type="checkbox" checked={!!form.offer}
                    onChange={event => setForm({...form,offer:event.target.checked ? {type:"percent",value:"",from:"",to:""} : null})}/> Schedule a special offer</label>
                  {form.offer && <>
                    <div className="admin-form-row">
                      <label>Offer type<select value={form.offer.type}
                        onChange={event => setForm({...form,offer:{...form.offer,type:event.target.value,value:""}})}>
                        <option value="percent">% Off</option><option value="fixed">₹ Less per item</option>
                      </select></label>
                      <label>Offer value<input required type="number" min=".01" step=".01" max={form.offer.type === "percent" ? "100" : "100000"}
                        value={form.offer.value} onChange={event => setForm({...form,offer:{...form.offer,value:event.target.value}})}/></label>
                    </div>
                    <MenuSchedule start={form.offer.from} end={form.offer.to} required
                      onChange={(from,to) => setForm({...form,offer:{...form.offer,from,to}})}/>
                  </>}
                </section>
              </div>
              <ErrorMessage error={error} />
              <div className="admin-modal-actions">
                {editing !== "new" && <button type="button" className="button danger" disabled={busy}
                  onClick={() => { setError(""); setRemoving({ ...editing, commandId: requestId() }); }}>
                  <Trash2 size={16} />Remove item
                </button>}
                <button
                  type="button"
                  className="admin-secondary"
                  onClick={() => setEditing(null)}
                  disabled={busy}
                >
                  Cancel
                </button>
                <button className="admin-primary" disabled={busy || photoLoading}>
                  <Check size={17} />
                  {busy ? "Saving…" : "Save item"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </section>
  );
}

const reportDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function ReportsView({ outletId, api, from, to }) {
  const query = new URLSearchParams({ outletId, from, to });
  const remote = useWorkspace(api, `/api/reports?${query}`);
  const { value: report, error, refresh } = remote;
  if (error && !report)
    return (
      <section className="admin-page">
        <h1>Sales reports</h1>
        <ErrorMessage error={error} />
        <button
          className="admin-secondary"
          onClick={refresh}
        >
          Try again
        </button>
      </section>
    );
  if (!report)
    return (
      <section className="admin-page" aria-busy="true">
        <h1>Sales reports</h1>
        <p className="admin-muted">Loading saved sales…</p>
      </section>
    );
  const { periodSummary: summary, period } = report;
  const openOrders = report.summary.openOrders;
  const paidAt = order => order.paidAt ?? order.createdAt;
  const paidOrders = report.orders.filter(order => {
    if (order.status !== 'closed' || order.paymentStatus !== 'paid') return false;
    const day = reportDay.format(new Date(paidAt(order)));
    return day >= period.from && day <= period.to;
  }).sort((a, b) => Date.parse(paidAt(b)) - Date.parse(paidAt(a)));
  return (
    <section className="admin-page">
      <div className="admin-heading">
        <div>
          <h1>Sales reports</h1>
          <p>
            Recorded payments and outlet performance. Dates follow India time.
          </p>
        </div>
        <RefreshButton label="Refresh reports" onClick={refresh} />
      </div>
      <WorkspaceState remote={remote} />
      <div className="admin-metrics">
        <div>
          <span>Net sales</span>
          <strong>{money(summary.salesPaise)}</strong>
          <small>Paid sales less credits in this period</small>
        </div>
        <div>
          <span>Orders created</span>
          <strong>{summary.createdOrders}</strong>
          <small>All orders in this period</small>
        </div>
        <div>
          <span>Average paid bill</span>
          <strong>{money(summary.averageBillPaise)}</strong>
          <small>Before credits in this period</small>
        </div>
        <div>
          <span>Open orders</span>
          <strong>{openOrders}</strong>
          <small>Currently awaiting settlement</small>
        </div>
      </div>
      <div className="admin-report-grid">
        <section className="admin-panel">
          <div className="admin-panel-heading">
            <h2>Sales trend</h2>
            <span className="admin-muted">INR</span>
          </div>
          <SalesChart rows={report.daily} />
        </section>
        <section className="admin-panel">
          <div className="admin-panel-heading">
            <h2>Payment breakdown</h2>
            <CreditCard size={19} />
          </div>
          <span className="admin-muted">Payments in this period</span>
          {report.byPayment.length ? (
            report.byPayment.map((payment) => (
              <div className="admin-summary-row" key={payment.method}>
                <span className="admin-capitalize">
                  {payment.method}
                  <small>
                    {payment.count} payment{payment.count === 1 ? "" : "s"}
                  </small>
                </span>
                <strong>{money(payment.totalPaise)}</strong>
              </div>
            ))
          ) : (
            <div className="admin-empty compact">
              <CreditCard size={28} />
              <p>No payments in this period.</p>
            </div>
          )}
          <p className="admin-footnote">
            Payment methods are manually recorded. Bank settlement is not
            connected.
          </p>
        </section>
      </div>
      <section className="admin-panel">
        <div className="admin-panel-heading">
          <h2>Top selling items</h2>
          <span className="admin-muted">Paid orders in this period</span>
        </div>
        {report.topItems.length ? (
          <table className="admin-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Quantity</th>
                <th>Item sales before tax</th>
              </tr>
            </thead>
            <tbody>
              {report.topItems.map((item) => (
                <tr key={item.name}>
                  <td>
                    <strong>{item.name}</strong>
                  </td>
                  <td>{item.quantity}</td>
                  <td className="admin-amount">{money(item.revenuePaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="admin-empty compact">
            <Receipt size={28} />
            <p>No item sales in this period.</p>
          </div>
        )}
      </section>
      <section className="admin-panel">
        <div className="admin-panel-heading">
          <h2>Recent paid bills</h2>
          <span className="admin-muted">{paidOrders.length} bills</span>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Bill</th>
                <th>Paid at</th>
                <th>Service</th>
                <th>Payment</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {paidOrders.slice(0, 20).map((order) => (
                <tr key={order.id}>
                  <td>
                    <strong>#{order.number}</strong>
                  </td>
                  <td>
                    {new Date(paidAt(order)).toLocaleString("en-IN", {
                      timeZone: "Asia/Kolkata",
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </td>
                  <td className="admin-capitalize">
                    {order.tableName || order.orderType}
                  </td>
                  <td className="admin-capitalize">{order.paymentMethod}</td>
                  <td className="admin-amount">{money(order.totalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {paidOrders.length === 0 && (
            <div className="admin-empty compact">
              <p>No paid bills in this period.</p>
            </div>
          )}
        </div>
      </section>
    </section>
  );
}

export function SettingsView({ data, api, onRefresh, onNotice, section="license" }) {
  const [plan, setPlan] = useState(data.subscription.plan);
  const [status, setStatus] = useState(data.subscription.status);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const owner = data.user.role === "owner";
  useEffect(() => {
    setPlan(data.subscription.plan);
    setStatus(data.subscription.status);
    setError("");
  }, [data.outlet.id, data.subscription.plan, data.subscription.status]);
  async function save(event) {
    event.preventDefault();
    setBusy("subscription");
    setError("");
    try {
      await api("/api/subscription", {
        method: "POST",
        body: { outletId: data.outlet.id, plan:STANDARD_PLAN, status },
      });
      await onRefresh();
      onNotice("Manual plan status updated.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }
  async function simulate() {
    setBusy("delivery");
    setError("");
    try {
      const result = await api("/api/integrations/simulate", {
        method: "POST",
        body: { outletId: data.outlet.id, commandId: crypto.randomUUID() },
      });
      await onRefresh();
      onNotice(`Simulated delivery order #${result.order.number} created.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }
  return <section className="settings-detail"><ErrorMessage error={error}/>
    {section==='license'&&<div className="settings-detail-panels">
        {data.license?.kind === "licensed-tenant" ? <RestaurantLicenseCard license={data.license} api={api}/> : <section className="admin-panel">
          <div className="admin-panel-heading">
            <h2>
              <CreditCard size={19} />
              Subscription
            </h2>
            <span className="admin-demo-label">Manual administration</span>
          </div>
          <p className="admin-description">
            Plan status is managed here for the pilot. Automatic charging,
            renewal and access expiry enforcement are not connected.
          </p>
          <form onSubmit={save}>
            <div className="admin-form-row">
              <div className="field"><span>Licence</span><strong>Standard</strong></div>
              <label>
                Status
                <select
                  aria-label="Status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  disabled={!owner || !!busy}
                >
                  <option value="active">Active</option>
                  <option value="expired">Expired</option>
                </select>
              </label>
            </div>
            <p className="admin-footnote">
              Reference expiry:{" "}
              {new Date(data.subscription.expiresAt).toLocaleDateString(
                "en-IN",
                {
                  timeZone: "Asia/Kolkata",
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                },
              )}
            </p>
            {owner && (
              <button className="admin-primary" disabled={!!busy}>
                {busy === "subscription" ? "Saving…" : "Save plan status"}
              </button>
            )}
          </form>
        </section>}

    </div>}
    {section==='delivery'&&<div className="settings-detail-panels">
        {hasPlanFeature(data.user,'integrations') && <section className="admin-panel">
          <div className="admin-panel-heading">
            <h2>
              <Radio size={19} />
              Delivery orders
            </h2>
            <span className="admin-demo-label">Simulation</span>
          </div>
          <p className="admin-description">
            Create a sample delivery order to walk through acceptance, kitchen
            preparation and billing. Swiggy and Zomato are not connected.
          </p>
          <div className="admin-connection">
            <span className="admin-connection-dot" />
            <div>
              <strong>Demo delivery provider</strong>
              <small>Sample orders only</small>
            </div>
          </div>
          {owner && (
            <button
              className="admin-secondary"
              onClick={simulate}
              disabled={!!busy}
            >
              <Plus size={17} />
              {busy === "delivery" ? "Creating…" : "Create simulated order"}
            </button>
          )}
        </section>}

    </div>}
  </section>;
}
