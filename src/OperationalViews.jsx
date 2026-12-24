import RefreshButton from "./RefreshButton.jsx";
import AdaptiveActions from "./AdaptiveActions.jsx";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Plus,
  Search,
  Package,
  Boxes,
  Truck,
  ClipboardList,
  Users,
  UserPlus,
  Clock3,
  CalendarDays,
  Check,
  X,
  Pencil,
  Trash2,
  ArrowRight,
  ShieldCheck,
  Utensils,
  Layers,
  ArrowLeftRight,
  GitMerge,
  Coffee,
  CheckCircle2,
  AlertCircle,
  LogIn,
  LogOut,
  Pause,
  Play,
  ListChecks,
  ListFilter,
  Building2,
  Download,
  Upload,
  ScanLine,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Modal, Spinner, money, requestId, sameId, shortTime } from "./ui.jsx";
import StyledSelect from "./StyledSelect.jsx";
import RowActionMenu from "./RowActionMenu.jsx";
import "./operational.css";
import {AttendancePunchRegister} from "./AttendancePunches.jsx";
import {attendanceClockBody} from "./attendance-location.js";
import "./stock-workspace.css";
import { downloadCsv as safeDownloadCsv } from "./business-data.js";
import PurchaseBillImport from "./PurchaseBillImport.jsx";
import DateRangePicker, { presetRange } from "./DateRangePicker.jsx";
import SharedTableBills from './SharedTableBills.jsx';
import PurchaseBillHistory from "./PurchaseBillHistory.jsx";
import {BUSINESS_ONLY_MODULES, hasPlanFeature} from '../server/plan-features.mjs';
import { canonicalUnit } from "../server/receipt-parser.mjs";
import { parsePurchaseCSV, buildPurchaseOrderItems, samePurchaseUnit, purchaseCSVTemplate } from "./purchase-csv.mjs";

export function permitted(user, module, write = false) {
  if (!hasPlanFeature(user, module)) return false;
  if (user?.role === "owner") return true;
  if (user?.permissions)
    return !!user.permissions[module]?.[write ? "write" : "read"];
  return !write && ["billing", "tables", "menu", "kitchen"].includes(module);
}
const qty = (value) =>
  new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(
    Number(value || 0) / 1000,
  );
const paise = (value) => Math.round(Number(value || 0) * 100);
const milli = (value) => Math.round(Number(value || 0) * 1000);
const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
const dateTime = (value) =>
  value
    ? new Date(value).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Kolkata",
      })
    : "—";
const datetimeValue = (value) => {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
};
function downloadCSV(name, rows) {
  safeDownloadCsv(name, rows[0] || [], rows.slice(1));
}
function useResource(api, path) {
  const [record, setRecord] = useState(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const sequence = useRef(0);
  const reload = useCallback(async () => {
    const id = ++sequence.current;
    setLoading(true);
    setError("");
    try {
      const value = await api(path);
      if (id === sequence.current) setRecord(value);
      return value;
    } catch (err) {
      if (id === sequence.current) setError(err.message);
    } finally {
      if (id === sequence.current) setLoading(false);
    }
  }, [api, path]);
  useEffect(() => {
    setRecord(null);
    reload();
    return () => {
      sequence.current++;
    };
  }, [reload]);
  useEffect(()=>{const change=()=>reload();window.addEventListener('plateora-data-change',change);return()=>window.removeEventListener('plateora-data-change',change);},[reload]);
  return { record, error, loading, reload };
}
function useWriter(api, reload, notice) {
  const intents = useRef(new Map());
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const run = async (
    path,
    body,
    method = "POST",
    message = "Changes saved.",
  ) => {
    setBusy(true);
    setError("");
    try {
      const intent = JSON.stringify([path, method, body]);
      if (!intents.current.has(intent))
        intents.current.set(intent, requestId());
      const result = await api(path, {
        method,
        body: {
          ...body,
          commandId: body.commandId || intents.current.get(intent),
        },
      });
      intents.current.delete(intent);
      await reload();
      notice?.(message);
      return result;
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, error, setError };
}
function ErrorBox({ error }) {
  return error ? (
    <div className="op-error" role="alert">
      <AlertCircle size={17} />
      {error}
    </div>
  ) : null;
}
function Badge({ value, tone }) {
  return (
    <span className={`op-badge ${tone || value || ""}`}>
      {String(value || "—").replaceAll("_", " ")}
    </span>
  );
}
function Empty({
  icon: Icon = Package,
  title = "No records yet",
  text = "Add your first record to get started.",
}) {
  return (
    <div className="op-empty">
      <Icon size={31} strokeWidth={1.4} />
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}
function Page({ title, subtitle, icon: Icon, actions, children, resource, className = "" }) {
  return (
    <section className={`op-page ${className}`}>
      <header className="op-page-header">
        <div className="op-page-title">
          <span className="op-module-icon">
            <Icon size={23} />
          </span>
          <div>
            <h1>{title}</h1>
            <p>{subtitle}</p>
          </div>
        </div>
        <AdaptiveActions className="op-page-actions" moreLabel="More page actions">
          <RefreshButton label={`Refresh ${title}`} onClick={resource?.reload} disabled={resource?.loading} loading={resource?.loading} />
          {actions}
        </AdaptiveActions>
      </header>
      <ErrorBox error={resource?.error} />
      {resource?.loading && !resource?.record ? (
        <div className="op-loading">
          <Spinner label="Loading saved records…" />
        </div>
      ) : (
        children
      )}
    </section>
  );
}
function Metrics({ items }) {
  return (
    <div className="op-metrics">
      {items.map(([label, value, hint, Icon]) => (
        <div key={label}>
          <span className="op-metric-label">
            {label}
            {Icon && <Icon size={17} />}
          </span>
          <strong>{value}</strong>
          {hint && <small>{hint}</small>}
        </div>
      ))}
    </div>
  );
}
function Tabs({ tabs, value, onChange }) {
  return (
    <AdaptiveActions className="adaptive-nav op-tabs" role="group" aria-label="Workspace sections" moreLabel="More sections">
      {tabs.map(([id, label, count]) => (
        <button
          key={id}
          className={id === value ? "active" : ""}
          aria-pressed={id === value}
          onClick={() => onChange(id)}
        >
          {label}
          {count !== undefined && <span>{count}</span>}
        </button>
      ))}
    </AdaptiveActions>
  );
}
function Table({ columns, rows, empty }) {
  return (
    <div className="op-table-wrap">
      <table className="op-table">
        <thead>
          <tr>
            {columns.map((col, index) => (
              <th key={index} className={col.numeric ? "numeric" : ""}>
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.id || index}>
              {columns.map((col, colIndex) => (
                <td key={colIndex} className={col.numeric ? "numeric" : ""}>
                  {col.render ? col.render(row) : (row[col.key] ?? "—")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <Empty {...empty} />}
    </div>
  );
}
function FormModal({
  title,
  description,
  fields,
  initial = {},
  onSave,
  onClose,
  children,
  wide = false,
  submitLabel = "Save record",
}) {
  const [form, setForm] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const close = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);
  const command = useRef(requestId());
  async function save(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onSave(form, command.current);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={title}
      description={description}
      onClose={close}
      wide={wide}
      className="record-editor"
      footer={
        <>
          <button
            className="button secondary"
            type="button"
            onClick={close}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            type="submit"
            form="op-record-form"
            className="button primary"
            disabled={busy}
          >
            {busy ? (
              <Spinner label="Saving…" />
            ) : (
              <>
                <Check size={16} />
                {submitLabel}
              </>
            )}
          </button>
        </>
      }
    >
      <form id="op-record-form" className="op-form-grid" onSubmit={save}>
        {fields.map((field) => (
          <label
            className={`field ${field.full ? "op-field-full" : ""} ${field.type === "checkbox" ? "op-checkbox" : ""}`}
            key={field.name}
          >
            {field.type === "checkbox" ? (
              <>
                <input
                  type="checkbox"
                  checked={!!form[field.name]}
                  onChange={(event) =>
                    setForm({ ...form, [field.name]: event.target.checked })
                  }
                  disabled={busy}
                />
                {field.label}
              </>
            ) : (
              <>
                {field.label}
                {field.type === "select" ? (
                  <select
                    aria-label={field.label}
                    value={form[field.name] ?? ""}
                    required={field.required}
                    disabled={busy}
                    onChange={(event) =>
                      setForm({ ...form, [field.name]: event.target.value })
                    }
                  >
                    {!field.noPlaceholder && (
                      <option value="">
                        Select {field.label.toLowerCase()}
                      </option>
                    )}
                    {field.options?.map((option) => (
                      <option
                        key={typeof option === "string" ? option : option.value}
                        value={
                          typeof option === "string" ? option : option.value
                        }
                      >
                        {typeof option === "string" ? option : option.label}
                      </option>
                    ))}
                  </select>
                ) : field.type === "textarea" ? (
                  <textarea
                    aria-label={field.label}
                    value={form[field.name] ?? ""}
                    required={field.required}
                    maxLength={field.maxLength || 1000}
                    disabled={busy}
                    rows={3}
                    onChange={(event) =>
                      setForm({ ...form, [field.name]: event.target.value })
                    }
                  />
                ) : (
                  <input
                    aria-label={field.label}
                    type={field.type || "text"}
                    value={form[field.name] ?? ""}
                    required={field.required}
                    min={field.min}
                    max={field.max}
                    minLength={field.minLength}
                    maxLength={field.maxLength || 200}
                    step={field.step}
                    disabled={busy}
                    onChange={(event) =>
                      setForm({ ...form, [field.name]: event.target.value })
                    }
                  />
                )}
                {field.hint && <small>{field.hint}</small>}
              </>
            )}
          </label>
        ))}
        {children?.(form, setForm, busy)}
        <div className="op-field-full">
          <ErrorBox error={error} />
        </div>
      </form>
    </Modal>
  );
}

export function TablesView({ data, api, onRefresh, onNotice, onOpenOrder,onNewTableBill }) {
  const outletId = data.outlet.id;
  const resource = useResource(
    api,
    `/api/tables?outletId=${encodeURIComponent(outletId)}`,
  );
  const writer = useWriter(
    api,
    async () => {
      await resource.reload();
      await onRefresh();
    },
    onNotice,
  );
  const [area, setArea] = useState(""),
    [dialog, setDialog] = useState(null);
  const record = resource.record || { tables: [], reservations: [], areas: [] };
  const write = permitted(data.user, "tables", true);
  const close = useCallback(() => setDialog(null), []);
  const areas = record.areas;
  const selectedArea = areas.includes(area) ? area : "";
  const tables = record.tables.filter(table => !selectedArea || table.area === selectedArea);
  const matchingTables = record.tables.filter(table => table.area === dialog?.name).length;
  const replacementAreas = areas.filter(name => name !== dialog?.name);
  const available = record.tables.filter(
    (table) => table.status === "available" && table.state !== "maintenance",
  ).length;
  const activeOrders = data.orders.filter(
    (order) => order.status === "open" && order.orderType === "dine-in",
  );
  return (
    <Page
      title="Floor & tables"
      subtitle={`Manage seating, reservations and table service at ${data.outlet.name}.`}
      icon={Utensils}
      resource={resource}
      actions={
        write && (
          <>
            <button
              className="button secondary"
              onClick={() => setDialog({ type: "move" })}
            >
              <ArrowLeftRight size={16} />
              Move / merge
            </button>
            <button className="button secondary" onClick={() => setDialog({type: "areas"})}>
              <Layers size={16} /> Manage areas
            </button>
            <button
              className="button primary"
              disabled={!areas.length}
              onClick={() => setDialog({ type: "table" })}
            >
              <Plus size={16} />
              Add table
            </button>
          </>
        )
      }
    >
      <Metrics
        items={[
          [
            "Total tables",
            record.tables.length,
            `${areas.length} floor areas`,
            Layers,
          ],
          ["Available", available, "Ready to seat guests", Utensils],
          [
            "Occupied",
            record.tables.filter((table) => table.status === "occupied").length,
            "Open table orders",
            Users,
          ],
          [
            "Reservations",
            record.reservations.length,
            "Saved table bookings",
            CalendarDays,
          ],
        ]}
      />
      <Tabs
        tabs={[["", "All areas"], ...areas.map((value) => [value, value])]}
        value={selectedArea}
        onChange={setArea}
      />
      <div className="op-floor-grid">
        {tables.map((table) => {
          const bills=data.orders.filter(item=>sameId(item.tableId,table.id)&&item.status==='open');
          const order = data.orders.find(
            (item) => sameId(item.id, table.orderId) && item.status === "open",
          );
          const state = order
            ? "occupied"
            : table.state === "maintenance"
              ? "maintenance"
              : table.status || table.state || "available";
          return (
            <article className={`op-floor-table ${state}`} key={table.id}>
              <header>
                <span>{table.area || "Main floor"}</span>
                <Badge value={state} />
              </header>
              <div className="op-table-art">
                <div className="op-table-label">
                  <Utensils size={28} aria-hidden="true" />
                  <strong>{table.name}</strong>
                  <small>{table.seats} {table.seats === 1 ? "seat" : "seats"}</small>
                </div>
              </div>
              <div className="op-floor-table-meta">
                {order ? (
                  <>
                    <span>{bills.length>1?`${bills.length} separate bills`:order.number}</span>
                    <strong>{money(bills.reduce((sum,bill)=>sum+bill.totalPaise,0))}</strong>
                  </>
                ) : (
                  <span>
                    {state === "maintenance"
                      ? "Temporarily unavailable"
                      : "No active order"}
                  </span>
                )}
              </div>
              <footer>
                {order ? (
                  <button
                    className="button secondary"
                    onClick={() => setDialog({type:'bills',table})}
                  >
                    View bills
                    <ArrowRight size={15} />
                  </button>
                ) : (
                  write && (
                    <button
                      className="button secondary"
                      disabled={state === "maintenance"}
                      onClick={() =>
                        setDialog({ type: "reservation", tableId: table.id })
                      }
                    >
                      Reserve
                    </button>
                  )
                )}
                {write && (
                  <button
                    className="icon-button"
                    aria-label={`Edit ${table.name}`}
                    onClick={() => setDialog({ type: "table", table })}
                  >
                    <Pencil size={16} />
                  </button>
                )}
              </footer>
            </article>
          );
        })}
      </div>
      {dialog?.type==='bills'&&<SharedTableBills table={dialog.table} orders={data.orders.filter(order=>sameId(order.tableId,dialog.table.id)&&order.status==='open')} onOpen={order=>{setDialog(null);onOpenOrder(order);}} onNew={table=>{if(onNewTableBill?.(table)!==false)setDialog(null);}} onClose={close} canCreate={Boolean(onNewTableBill)&&permitted(data.user,'billing',true)}/>}
      {!tables.length && (
        <Empty
          icon={Utensils}
          title="Your floor starts here"
          text="Add tables and organize them by area."
        />
      )}
      <section className="op-section panel">
        <header className="op-section-header">
          <div>
            <h2>Reservations</h2>
            <p>Bookings are checked for overlapping times.</p>
          </div>
          {write && (
            <button
              className="button secondary"
              onClick={() => setDialog({ type: "reservation" })}
            >
              <Plus size={15} />
              New reservation
            </button>
          )}
        </header>
        <Table
          rows={record.reservations}
          columns={[
            {
              label: "Guest",
              render: (row) => <strong>{row.customerName}</strong>,
            },
            {
              label: "Table",
              render: (row) =>
                record.tables.find((table) => sameId(table.id, row.tableId))
                  ?.name ||
                row.tableName ||
                "—",
            },
            { label: "Party size", key: "partySize" },
            { label: "Arrival", render: (row) => dateTime(row.startAt) },
            { label: "Until", render: (row) => dateTime(row.endAt) },
          ]}
          empty={{
            icon: CalendarDays,
            title: "No reservations yet",
            text: "Add a booking to plan your next service.",
          }}
        />
      </section>
      <ErrorBox error={writer.error} />
      {dialog?.type === "areas" && (
        <Modal title="Manage floor areas" onClose={close} footer={
          <button className="button primary" onClick={() => setDialog({type: "rename-area"})}><Plus size={16}/> Add area</button>
        }>
          <div className="floor-area-list">
            {areas.map(name => <div className="floor-area-row" key={name}>
              <div><strong>{name}</strong><small>{record.tables.filter(table => table.area === name).length} tables</small></div>
              <div className="op-inline-actions">
                <button className="button secondary" aria-label={`Rename ${name}`} onClick={() => setDialog({type: "rename-area", name})}>Rename</button>
                <button className="button secondary" aria-label={`Remove ${name}`} onClick={() => setDialog({type: "remove-area", name})}>Remove</button>
              </div>
            </div>)}
            {!areas.length && <p>Add an area to start assigning tables.</p>}
          </div>
        </Modal>
      )}
      {dialog?.type === "rename-area" && (
        <FormModal title={dialog.name ? "Rename floor area" : "Add floor area"}
          submitLabel={dialog.name ? "Save name" : "Add area"} onClose={close}
          initial={{name: dialog.name || ""}}
          fields={[{name: "name", label: "Area name", required: true, maxLength: 100, full: true}]}
          onSave={async form => {
            await writer.run("/api/table-areas", {outletId, name: form.name, currentName: dialog.name},
              dialog.name ? "PATCH" : "POST", "Floor area saved.");
            if (area === dialog.name) setArea(form.name.trim());
          }}/>
      )}
      {dialog?.type === "remove-area" && (
        matchingTables > 0 && !replacementAreas.length
          ? <Modal title={`Remove ${dialog.name}`} onClose={close}
              footer={<button className="button primary" onClick={() => setDialog({type: "rename-area"})}>Add another area</button>}>
              <p>Add another area for this area's tables before removing {dialog.name}.</p>
            </Modal>
          : <FormModal title={`Remove ${dialog.name}`} submitLabel="Remove area" onClose={close}
              description={matchingTables ? "Choose where to move the tables in this area." : "Remove this area from the floor plan."}
              initial={{replacement: ""}}
              fields={matchingTables ? [{name: "replacement", label: "Replacement area", type: "select", options: replacementAreas, required: true, full: true}] : []}
              onSave={async form => {
                await writer.run("/api/table-areas", {outletId, currentName: dialog.name, replacement: form.replacement}, "DELETE", "Floor area removed.");
                if (area === dialog.name) setArea("");
              }}/>
      )}
      {dialog?.type === "table" && (
        <FormModal
          title={dialog.table ? "Edit table" : "Add a table"}
          onClose={close}
          initial={{
            name: "",
            seats: 2,
            area: selectedArea || areas[0] || "",
            state: "available",
            ...dialog.table,
          }}
          fields={[
            { name: "name", label: "Table name", required: true },
            {
              name: "seats",
              label: "Seats",
              type: "number",
              min: 1,
              max: 50,
              required: true,
            },
            { name: "area", label: "Floor area", type: "select", options: areas, required: true },
            {
              name: "state",
              label: "Service state",
              type: "select",
              noPlaceholder: true,
              options: ["available", "reserved", "maintenance"],
            },
          ]}
          onSave={(form) =>
            writer.run(
              dialog.table ? `/api/tables/${dialog.table.id}` : "/api/tables",
              {
                outletId,
                name: form.name.trim(),
                seats: Number(form.seats),
                areaChoice: form.area,
                state: form.state,
              },
              dialog.table ? "PATCH" : "POST",
              "Floor plan updated.",
            )
          }
        />
      )}
      {dialog?.type === "reservation" && (
        <FormModal
          title="Reserve a table"
          onClose={close}
          initial={{
            tableId: dialog.tableId || "",
            customerName: "",
            partySize: 2,
            startAt: datetimeValue(Date.now() + 3600000),
            endAt: datetimeValue(Date.now() + 7200000),
          }}
          fields={[
            {
              name: "tableId",
              label: "Table",
              type: "select",
              required: true,
              options: record.tables
                .filter((table) => table.state !== "maintenance")
                .map((table) => ({
                  value: table.id,
                  label: `${table.name} · ${table.seats} seats`,
                })),
            },
            { name: "customerName", label: "Guest name", required: true },
            {
              name: "partySize",
              label: "Party size",
              type: "number",
              min: 1,
              max: 50,
              required: true,
            },
            {
              name: "startAt",
              label: "Arrival",
              type: "datetime-local",
              required: true,
            },
            {
              name: "endAt",
              label: "Departure",
              type: "datetime-local",
              required: true,
            },
          ]}
          onSave={(form) =>
            writer.run(
              "/api/reservations",
              {
                outletId,
                ...form,
                partySize: Number(form.partySize),
                startAt: new Date(form.startAt).toISOString(),
                endAt: new Date(form.endAt).toISOString(),
              },
              "POST",
              "Reservation saved.",
            )
          }
        />
      )}
      {dialog?.type === "move" && (
        <FormModal
          title="Move or merge an order"
          onClose={close}
          initial={{
            action: "move",
            orderId: "",
            tableId: "",
            sourceOrderId: "",
          }}
          fields={[
            {
              name: "action",
              label: "Action",
              type: "select",
              noPlaceholder: true,
              options: [
                { value: "move", label: "Move to a free table" },
                { value: "merge", label: "Merge two open table orders" },
              ],
            },
            {
              name: "orderId",
              label: "Target order",
              type: "select",
              required: true,
              options: activeOrders.map((order) => ({
                value: order.id,
                label: `${order.tableName} · ${order.number}`,
              })),
            },
            {
              name: "tableId",
              label: "Free destination table (move)",
              type: "select",
              options: record.tables
                .filter(
                  (table) =>
                    table.status === "available" &&
                    table.state !== "maintenance",
                )
                .map((table) => ({ value: table.id, label: table.name })),
            },
            {
              name: "sourceOrderId",
              label: "Source order (merge)",
              type: "select",
              options: activeOrders.map((order) => ({
                value: order.id,
                label: `${order.tableName} · ${order.number}`,
              })),
            },
          ]}
          onSave={(form, commandId) =>
            writer.run(
              `/api/orders/${form.orderId}/${form.action}`,
              {
                outletId,
                commandId,
                ...(form.action === "move"
                  ? { tableId: form.tableId }
                  : { sourceOrderId: form.sourceOrderId }),
              },
              "POST",
              "Table orders updated.",
            )
          }
        />
      )}
    </Page>
  );
}

export function InventoryView(props) {
  return <StockPurchaseWorkspace key={props.data.outlet.id} {...props} workspace="inventory" />;
}

export function PurchasesView(props) {
  return <StockPurchaseWorkspace key={props.data.outlet.id} {...props} workspace="purchases" />;
}

function availableStock(material) {
  return material.availableMilli ?? material.stockMilli;
}

function stockIsLow(material) {
  return availableStock(material) <= material.minimumMilli;
}

const stockTrackingOptions = [
  { value: "automatic", label: "Automatic stock · deduct from recipes" },
  { value: "manual", label: "Manual stock · record usage yourself" },
];

function StockStatus({ material }) {
  const status = availableStock(material) <= 0 ? "out_of_stock" : stockIsLow(material) ? "low_stock" : "in_stock";
  return <Badge value={status} />;
}

function StockList({ columns, rows, empty }) {
  const status = columns.find((column) => column.label === "Status");
  const actions = columns.find((column) => column.label === "Actions");
  const details = columns.slice(1).filter((column) => column !== status && column !== actions);
  const render = (column, row) => column.render ? column.render(row) : (row[column.key] ?? "—");
  if (!rows.length) return <Empty {...empty} />;
  return (
    <div className="stock-data">
      <div className="stock-table"><Table columns={columns} rows={rows} empty={empty} /></div>
      <ul className="stock-cards">
        {rows.map((row) => (
          <li className="stock-card" key={row.id}>
            <div className="stock-card-heading">
              {render(columns[0], row)}
              {status && render(status, row)}
            </div>
            <dl className="stock-card-details">
              {details.map((column) => (
                <div key={column.label}>
                  <dt>{column.label}</dt>
                  <dd>{render(column, row)}</dd>
                </div>
              ))}
            </dl>
            {actions && <div className="stock-card-actions">{render(actions, row)}</div>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function MaterialDetail({ material, movements, onClose, onEdit, onMovement, onUsage }) {
  const recent = movements.filter((row) => row.materialId === material.id).slice(0, 20);
  return (
    <Modal title={material.name} wide onClose={onClose} footer={
      <>
        <button className="button secondary" onClick={onClose}>Close</button>
        {onEdit && <button className="button secondary" onClick={onEdit}><Pencil size={16} />Edit stock settings</button>}
        {onMovement && <button className={`button ${onUsage ? "secondary" : "primary"}`} onClick={onMovement}><ArrowLeftRight size={16} />Record movement</button>}
        {onUsage && <button className="button primary" onClick={onUsage}>Record usage</button>}
      </>
    }>
      <div className="stock-detail-summary">
        <StockStatus material={material} />
        <Metrics items={[
          ["On hand", `${qty(material.stockMilli)} ${material.unit}`],
          ["Tracking", material.trackingMode === "manual" ? "Manual stock" : "Automatic stock"],
          ...(material.trackingMode === "manual" ? [] : [["On open orders", `${qty(material.committedMilli || 0)} ${material.unit}`]]),
          ["Available", `${qty(availableStock(material))} ${material.unit}`],
          ["Minimum quantity", `${qty(material.minimumMilli)} ${material.unit}`],
          ["Cost per unit", money(material.unitCostPaise)],
          ["Stock value", money(material.stockValuePaise)],
        ]} />
      </div>
      <h3 className="stock-detail-title">Recent stock movements</h3>
      <StockList rows={recent} columns={[
        { label: "Date", render: (row) => dateTime(row.createdAt) },
        { label: "Movement", render: (row) => <Badge value={row.type} /> },
        { label: "Quantity", numeric: true, render: (row) => `${qty(row.quantityMilli)} ${material.unit}` },
        { label: "Reference", render: (row) => row.note || "—" },
      ]} empty={{ title: "No movements in the recent ledger", text: "Supplier receipts and stock adjustments appear here." }} />
    </Modal>
  );
}

function PurchaseDetail({ order, onClose, onReceive }) {
  const received = order.status === "received";
  return (
    <Modal title={order.reference || "Purchase details"} wide onClose={onClose} footer={
      <>
        {order.imageUrl && <a className="button secondary" href={order.imageUrl} target="_blank" rel="noreferrer">View original bill</a>}
        <button className="button secondary" onClick={onClose}>Close</button>
        {onReceive && <button className="button primary" onClick={onReceive}><Check size={16} />Receive stock</button>}
      </>
    }>
      <div className="stock-detail-summary">
        <div className="stock-detail-reference">
          <div><strong>{order.supplierName || "Supplier"}</strong><p>Bill date {order.date}{order.receivedAt && ` · Received ${dateTime(order.receivedAt)}`}</p></div>
          <Badge value={order.status} />
        </div>
        <Metrics items={[
          ["Subtotal", money(order.subtotalPaise)],
          ["Tax", money(order.taxPaise)],
          ["Purchase total", money(order.totalPaise)],
          ...(received ? [["Recorded paid", money(order.paidPaise)], ["Outstanding", money(Math.max(0, order.totalPaise - order.paidPaise))]] : []),
        ]} />
        {!!order.roundOffPaise && <p>Round-off {money(order.roundOffPaise)}</p>}
      </div>
      <h3 className="stock-detail-title">Purchase items</h3>
      <StockList rows={order.items || []} columns={[
        { label: "Material", render: (row) => <strong>{row.name}</strong> },
        { label: "Quantity", numeric: true, render: (row) => `${qty(row.quantityMilli)} ${row.unit}` },
        { label: "Unit cost", numeric: true, render: (row) => money(row.unitCostPaise) },
        { label: "Tax", numeric: true, render: (row) => money(row.taxPaise) },
        { label: "Line total", numeric: true, render: (row) => money(row.totalPaise) },
      ]} empty={{ title: "No saved line items" }} />
    </Modal>
  );
}

function StockPriorities({ purchasing, rows, onOpen, onViewAll }) {
  if (!rows.length) return null;
  const title = purchasing ? "Awaiting receipt" : "Stock to check";
  const ready = purchasing ? "Open orders to review deliveries." : "Open a material to review stock or adjust its minimum.";
  return (
    <section className="stock-priorities" aria-label={title}>
      <div className="stock-priorities-head">
        <span className={`stock-priority-icon${rows.length ? " needs-attention" : ""}`}>
          {purchasing ? <Truck size={19} aria-hidden="true" /> : <Boxes size={19} aria-hidden="true" />}
        </span>
        <div><h2>{title}</h2><p>{ready}</p></div>
        {rows.length > 0 && <span className="stock-priorities-count" aria-label={`${rows.length} records`}>{rows.length}</span>}
      </div>
      {rows.length > 0 && <ul className="stock-priorities-list">
        {rows.slice(0, 3).map((row) => (
          <li key={row.id}>
            <button type="button" aria-label={purchasing ? `Review delivery ${row.reference}` : `Review stock for ${row.name}`} onClick={() => onOpen(row.id)}>
              <span>
                <strong>{purchasing ? row.reference : row.name}</strong>
                <small>{purchasing ? row.supplierName : `Minimum ${qty(row.minimumMilli)} ${row.unit}`}</small>
              </span>
              <span className="stock-priority-value">
                {purchasing ? money(row.totalPaise) : `${qty(row.stockMilli)} ${row.unit} left`}
                <ArrowRight size={14} aria-hidden="true" />
              </span>
            </button>
          </li>
        ))}
      </ul>}
      {rows.length > 0 && <button className="text-button stock-priorities-all" type="button" onClick={onViewAll}>
        {purchasing ? "Show incoming orders" : "Show low-stock materials"}<ArrowRight size={15} aria-hidden="true" />
      </button>}
    </section>
  );
}

function StockPurchaseWorkspace({
  data,
  api,
  onRefresh,
  onNotice,
  workspace,
  onOperatingBills,
  initialStockTab = "stock",
  initialRecipeDishId,
}) {
  const purchasing = workspace === "purchases",
    initialTab = purchasing ? "purchases" : initialStockTab,
    outletId = data.outlet.id,
    inventoryRead = permitted(data.user, "inventory"),
    purchaseRead = permitted(data.user, "purchases");
  const resource = useResource(
    api,
    `${purchasing ? "/api/purchases" : "/api/inventory"}?outletId=${encodeURIComponent(outletId)}`,
  );
  const writer = useWriter(
    api,
    async () => {
      await resource.reload();
      await onRefresh();
    },
    onNotice,
  );
  const [tab, setTab] = useState(initialTab),
    [search, setSearch] = useState(""),
    [purchaseSearch, setPurchaseSearch] = useState(""),
    [purchaseStatus, setPurchaseStatus] = useState("all"),
    [stockSort, setStockSort] = useState("name"),
    [dialog, setDialog] = useState(null);
  const [billVersion, setBillVersion] = useState(0);
  const listSection = useRef(null);
  const record = resource.record || {},
    materials = record.materials || [],
    suppliers = record.suppliers || [],
    orders = record.purchaseOrders || [],
    recipes = record.recipes || [],
    movements = record.movements || [],
    recipeMenu = record.recipeMenuItems || data.menu || [];
  const recipeName = (row) =>
    row.menuItemName || recipeMenu.find((item) => sameId(item.id, row.menuItemId))?.name || row.menuItemId;
  const mappedDishIds = new Set(recipes.map(recipe => String(recipe.menuItemId)));
  const unmappedDishes = recipeMenu.filter(dish => !mappedDishIds.has(String(dish.id)));
  const stockWrite = permitted(data.user, "inventory", true),
    purchaseWrite = permitted(data.user, "purchases", true);
  const close = useCallback(() => setDialog(null), []);
  const openedRecipe = useRef(false);
  useEffect(() => {
    if (!initialRecipeDishId || !resource.record || !stockWrite || openedRecipe.current) return;
    openedRecipe.current = true;
    const recipe = resource.record.recipes?.find(item => sameId(item.menuItemId, initialRecipeDishId));
    setDialog({type:"recipe", recipe, menuItemId:initialRecipeDishId});
  }, [initialRecipeDishId, resource.record, stockWrite]);
  const filtered = materials.filter((material) =>
    `${material.name} ${material.unit}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  if (stockSort === "attention") {
    filtered.sort((a, b) => Number(stockIsLow(b)) - Number(stockIsLow(a)) || a.name.localeCompare(b.name));
  }
  const manualCount = materials.filter(material => material.trackingMode === "manual").length;
  const lowStock = materials.filter(stockIsLow),
    incoming = orders.filter((order) => order.status === "ordered"),
    received = orders.filter(order => order.status === "received"),
    receivedTotal = received.reduce((sum, order) => sum + Number(order.totalPaise || 0), 0),
    paidTotal = received.reduce((sum, order) => sum + Number(order.paidPaise || 0), 0),
    outstandingTotal = received.reduce((sum, order) => sum + Math.max(0, Number(order.totalPaise || 0) - Number(order.paidPaise || 0)), 0);
  const tabs = [
    ...(!purchasing && inventoryRead
      ? [
          ["stock", "Stock overview", materials.length - manualCount],
          ["manual-stock", "Manual stock", manualCount],
          ["low-stock", "Low stock", lowStock.length],
          ["closing", "Closing stock"],
          ["recipes", "Recipes", recipes.length],
          ["movements", "Stock ledger", movements.length],
        ]
      : []),
    ...(purchasing && purchaseRead
      ? [
          ["purchases", "Purchase orders", orders.length],
          ["history", "Purchase history", received.length],
          ["suppliers", "Suppliers", suppliers.length],
          ["bills", "Bill images"],
          ["balances", "Payments & balances"],
        ]
      : []),
  ];
  useEffect(() => setTab(initialTab), [initialTab, outletId]);
  const actualTab = tabs.some((value) => value[0] === tab) ? tab : tabs[0]?.[0];
  const stockListTab = ["stock", "manual-stock", "low-stock"].includes(actualTab);
  const visibleMaterials = actualTab === "low-stock"
    ? filtered.filter(stockIsLow)
    : filtered.filter(material => (material.trackingMode === "manual") === (actualTab === "manual-stock"));
  const visibleOrders = (actualTab === "history" ? received : orders).filter((order) =>
    (actualTab === "history" || purchaseStatus === "all" || order.status === purchaseStatus) &&
    `${order.reference || ""} ${order.supplierName || ""} ${order.items?.map((item) => item.name).join(" ") || ""}`
      .toLowerCase().includes(purchaseSearch.trim().toLowerCase()),
  );
  const selectedMaterial = materials.find((material) => material.id === dialog?.materialId);
  const selectedPurchase = orders.find((order) => order.id === dialog?.orderId);
  const materialName = (id) =>
    materials.find((material) => sameId(material.id, id))?.name || id;
  const priorities = purchasing
    ? [...incoming].sort((a, b) => (a.dueDate || a.date || "").localeCompare(b.dueDate || b.date || ""))
    : [...lowStock].sort((a, b) => availableStock(a) - availableStock(b) || a.name.localeCompare(b.name));
  const quickActions = purchasing ? (purchaseWrite ? [
    { label: "Scan bill image", icon: ScanLine, onClick: () => setDialog({ type: "bill-image" }) },
    { label: "Create purchase order", icon: Truck, onClick: () => setDialog({ type: "po" }) },
    { label: "Import purchase CSV", icon: Upload, onClick: () => setDialog({ type: "po", importCSV: true }) },
  ] : []) : (stockWrite ? [
    { label: "Add material", icon: Plus, onClick: () => setDialog({ type: "material" }) },
    { label: "Record movement", icon: ArrowLeftRight, onClick: () => setDialog({ type: "movement" }) },
    { label: "Import materials CSV", icon: Upload, onClick: () => setDialog({ type: "import" }) },
  ] : []);

  function viewPriorities() {
    if (purchasing) {
      setPurchaseStatus("ordered");
      setPurchaseSearch("");
      setTab("purchases");
    } else {
      setSearch("");
      setStockSort("attention");
      setTab("low-stock");
    }
    requestAnimationFrame(() => {
      listSection.current?.scrollIntoView({ block: "start" });
      listSection.current?.focus({ preventScroll: true });
    });
  }

  return (
    <Page
      className="stock-workspace"
      title={purchasing ? "Purchases & suppliers" : "Inventory"}
      subtitle={purchasing ? "Supplier orders, delivery receipts and outstanding payments." : "Ingredient quantities, costs and stock movements."}
      icon={purchasing ? Truck : Package}
      resource={resource}
      actions={<>
        {quickActions.map(({ label, icon: Icon, onClick }, index) => (
        <button
          className={`button ${index === 0 ? 'primary' : 'secondary'}`}
          type="button"
          key={label}
          aria-label={label}
          onClick={onClick}
        >
          <Icon size={17} aria-hidden="true" />{label}
        </button>
      ))}
        {purchasing && onOperatingBills && permitted(data.user,"expenses") &&
          <button className="button secondary" onClick={onOperatingBills}>Operating bills</button>}
      </>}
    >
      <div className="stock-workbench-overview">
      <Metrics
        items={purchasing ? [
          ["Received purchases", money(receivedTotal), `${received.length} received bills`, Truck],
          ["Recorded payments", money(paidTotal), "Amounts recorded when receiving bills", CheckCircle2],
          ["Outstanding balance", money(outstandingTotal), "Received supplier bills awaiting payment", ClipboardList],
          ["Open orders", incoming.length, "Stock is added only after receipt", Package],
        ] : [
          [
            "Stock value",
            money(
              materials.reduce(
                (sum, material) => sum + Number(material.stockValuePaise || 0),
                0,
              ),
            ),
            "At recorded ingredient costs",
            Boxes,
          ],
          [
            "Materials",
            materials.length,
            `${lowStock.length} at or below minimum`,
            Package,
          ],
          [
            "Low stock",
            lowStock.length,
            "At or below minimum quantity",
            AlertCircle,
          ],
          [
            "Recipes mapped",
            recipes.length,
            "Ingredients linked to menu items",
            ClipboardList,
          ],
        ]}
      />
      <StockPriorities purchasing={purchasing} rows={priorities} onViewAll={viewPriorities}
        onOpen={(id) => setDialog(purchasing ? { type: "purchase-detail", orderId: id } : { type: "material-detail", materialId: id })} />
      </div>
      <Tabs tabs={tabs} value={actualTab} onChange={setTab} />
      {actualTab !== "bills" && (
        <section className="op-section panel" ref={listSection} tabIndex={-1} aria-label={tabs.find(([id]) => id === actualTab)?.[1]}>
          <header className="op-section-header">
            <div>
              <h2>{tabs.find((value) => value[0] === actualTab)?.[1]}</h2>
              <p>
                {actualTab === "manual-stock"
                  ? "Received purchases add stock here. Record the quantity used when you open a pack or use a material."
                  : actualTab === "stock"
                  ? "Automatic stock uses menu recipes to track ingredients as orders are placed and settled."
                  : actualTab === "low-stock"
                  ? "Includes automatic and manual items at or below their minimum quantity."
                  : actualTab === "recipes"
                    ? (unmappedDishes.length ? "Map unmapped dishes or edit an existing recipe below." : "Edit an existing recipe below. New dishes appear here once added to the menu.")
                    : actualTab === "purchases" || actualTab === "history"
                      ? "Receiving a purchase order adds stock exactly once."
                      : actualTab === "movements"
                        ? "Purchases, consumption, adjustments and wastage remain traceable."
                        : actualTab === "balances" ? "Recorded payments and remaining supplier dues for received purchases."
                        : "Keep supplier contact and tax references together."}
              </p>
            </div>
            <div className="op-inline-actions">
              {actualTab === "manual-stock" && stockWrite && (
                <button className="button primary" onClick={() => setDialog({ type: "material", trackingMode: "manual" })}>
                  <Plus size={15} />Add manual item
                </button>
              )}
              {stockListTab && <>
                <label className="op-search search-control">
                  <Search size={16} />
                  <input
                    aria-label="Search materials"
                    placeholder="Find a material"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </label>
                <select className="stock-filter" aria-label="Sort materials" value={stockSort} onChange={(event) => setStockSort(event.target.value)}>
                  <option value="name">Name</option>
                  <option value="attention">Low stock first</option>
                </select>
              </>}
              {(actualTab === "purchases" || actualTab === "history") && <>
                <label className="op-search search-control">
                  <Search size={16} />
                  <input aria-label="Search purchases" placeholder="Supplier, reference or material" value={purchaseSearch}
                    onChange={(event) => setPurchaseSearch(event.target.value)} />
                </label>
                {actualTab === "purchases" && <select className="stock-filter" aria-label="Purchase status" value={purchaseStatus}
                  onChange={(event) => setPurchaseStatus(event.target.value)}>
                  <option value="all">All statuses</option>
                  <option value="ordered">Awaiting receipt</option>
                  <option value="received">Received</option>
                </select>}
              </>}
              {actualTab === "recipes" && stockWrite && (
                <button
                  className="button primary"
                  disabled={!resource.record || unmappedDishes.length === 0}
                  onClick={() => setDialog({ type: "recipe" })}
                >
                  <Plus size={15} />
                  Map recipe
                </button>
              )}
              {actualTab === "suppliers" && purchaseWrite && (
                <button
                  className="button primary"
                  onClick={() => setDialog({ type: "supplier" })}
                >
                  <Plus size={15} />
                  Add supplier
                </button>
              )}
              {actualTab === "closing" && (
                <button
                  className="button secondary"
                  onClick={() =>
                    downloadCSV("plateora-closing-stock.csv", [
                      [
                        "Snapshot time",
                        "Material",
                        "Unit",
                        "Quantity",
                        "Unit cost INR",
                        "Value INR",
                      ],
                      ...materials.map((row) => [
                        new Date().toISOString(),
                        row.name,
                        row.unit,
                        Number(row.stockMilli) / 1000,
                        Number(row.unitCostPaise) / 100,
                        Number(row.stockValuePaise) / 100,
                      ]),
                    ])
                  }
                >
                  <Download size={15} />
                  Export closing snapshot
                </button>
              )}
              {actualTab === "movements" && (
                <button
                  className="button secondary"
                  onClick={() =>
                    downloadCSV("plateora-stock-ledger.csv", [
                      ["Date", "Material", "Type", "Quantity", "Note"],
                      ...movements.map((row) => [
                        row.createdAt,
                        materialName(row.materialId),
                        row.type,
                        Number(row.quantityMilli || 0) / 1000,
                        row.note,
                      ]),
                    ])
                  }
                >
                  <Download size={15} />
                  Export CSV
                </button>
              )}
              {actualTab === "balances" && (
                <button className="button secondary" onClick={() => downloadCSV("plateora-supplier-balances.csv", [
                  ["Reference", "Supplier", "Bill date", "Total INR", "Paid INR", "Outstanding INR"],
                  ...received.map(row => [row.reference, row.supplierName, row.date, row.totalPaise / 100, Number(row.paidPaise || 0) / 100, Math.max(0, row.totalPaise - Number(row.paidPaise || 0)) / 100]),
                ])}><Download size={15} />Export balances</button>
              )}
            </div>
          </header>
          {stockListTab && (
            <StockList
              rows={visibleMaterials}
              columns={[
                {
                  label: "Material",
                  render: (row) => (
                    <div className="op-cell-title">
                      <button className="stock-record-link" onClick={() => setDialog({ type: "material-detail", materialId: row.id })}>
                        {row.name}<ArrowRight size={14} aria-hidden="true" />
                      </button>
                      <small>{row.unit}{actualTab === "low-stock" && (row.trackingMode === "manual" ? " · Manual" : " · Automatic")}</small>
                    </div>
                  ),
                },
                {
                  label: "Available",
                  numeric: true,
                  render: (row) => (
                    <strong
                      className={
                        stockIsLow(row)
                          ? "op-warning-text"
                          : ""
                      }
                    >
                      {qty(availableStock(row))} {row.unit}
                      {row.committedMilli > 0 && <small> · {qty(row.committedMilli)} on open orders</small>}
                    </strong>
                  ),
                },
                {
                  label: "Minimum",
                  numeric: true,
                  render: (row) => `${qty(row.minimumMilli)} ${row.unit}`,
                },
                {
                  label: "Unit cost",
                  numeric: true,
                  render: (row) => <>{money(row.unitCostPaise)} <small className="stock-unit">/ {row.unit}</small></>,
                },
                {
                  label: "Stock value",
                  numeric: true,
                  render: (row) => money(row.stockValuePaise),
                },
                {
                  label: "Status",
                  render: (row) => <StockStatus material={row} />,
                },
                ...(actualTab === "manual-stock" && stockWrite ? [{
                  label: "Actions",
                  render: row => <button className="button secondary"
                    aria-label={`Record usage for ${row.name}`}
                    onClick={() => setDialog({ type: "manual-usage", materialId: row.id })}>
                    Record usage
                  </button>,
                }] : []),
              ]}
              empty={{
                title: search.trim() ? "No matching materials" : actualTab === "low-stock" ? "No low-stock materials" : actualTab === "manual-stock" ? "No manual stock items yet" : "No automatic stock items yet",
                text: search.trim() ? "Try a different material name or unit." : actualTab === "low-stock" ? "Materials at or below their minimum quantity will appear here." : actualTab === "manual-stock" ? "Add a manual item or change the tracking mode of an existing material in Stock settings." : "Add ingredients with opening quantities and units.",
              }}
            />
          )}
          {actualTab === "closing" && (
            <>
              <div className="op-module-note">
                <strong>Latest closing-balance snapshot</strong>
                <p>
                  Quantities reflect the complete stock ledger at the most
                  recent refresh. This is a current snapshot, not a historical
                  daily-close report.
                </p>
              </div>
              <Table
                rows={materials}
                columns={[
                  {
                    label: "Material",
                    render: (row) => <strong>{row.name}</strong>,
                  },
                  { label: "Unit", key: "unit" },
                  {
                    label: "Closing quantity",
                    numeric: true,
                    render: (row) => qty(row.stockMilli),
                  },
                  {
                    label: "Unit cost",
                    numeric: true,
                    render: (row) => money(row.unitCostPaise),
                  },
                  {
                    label: "Closing stock value",
                    numeric: true,
                    render: (row) => money(row.stockValuePaise),
                  },
                  ...(stockWrite ? [{ label: 'Action', render: row => <button className="button secondary" onClick={() => setDialog({type:'count',material:row})}>Record physical count</button> }] : []),
                ]}
                empty={{
                  title: "No closing stock yet",
                  text: "Add materials and record opening stock or purchases.",
                }}
              />
            </>
          )}
          {actualTab === "recipes" && (
            <Table
              rows={recipes}
              columns={[
                {
                  label: "Menu item",
                  render: (row) => (
                    <strong>
                      {recipeName(row)}
                    </strong>
                  ),
                },
                {
                  label: "Ingredients per item",
                  render: (row) => (
                    <div className="op-recipe-list">
                      {row.ingredients.map((ingredient) => (
                        <span key={ingredient.materialId}>
                          {materialName(ingredient.materialId)}{" "}
                          <b>{qty(ingredient.quantityMilli)}</b>
                        </span>
                      ))}
                    </div>
                  ),
                },
                {
                  label: "Actions",
                  render: (row) =>
                    stockWrite && (
                      <RowActionMenu
                        label={"Recipe actions for " + recipeName(row)}
                        actions={[
                          {
                            label: "Edit recipe",
                            icon: Pencil,
                            onClick: () => setDialog({ type: "recipe", recipe: row }),
                          },
                          {
                            label: "Delete recipe",
                            icon: Trash2,
                            destructive: true,
                            onClick: () => setDialog({ type: "delete-recipe", recipe: row }),
                          },
                        ]}
                      />
                    ),
                },
              ]}
              empty={{
                icon: ClipboardList,
                title: "Connect your first recipe",
                text: "Map a menu item to its ingredients to track consumption.",
              }}
            />
          )}
          {actualTab === "movements" && (
            <Table
              rows={movements}
              columns={[
                {
                  label: "Date",
                  render: (row) => dateTime(row.createdAt || row.date),
                },
                {
                  label: "Material",
                  render: (row) =>
                    row.materialName || materialName(row.materialId),
                },
                {
                  label: "Movement",
                  render: (row) => <Badge value={row.type} />,
                },
                {
                  label: "Quantity",
                  numeric: true,
                  render: (row) => qty(row.quantityMilli),
                },
                {
                  label: "Reference / note",
                  render: (row) => row.note || row.reference || "—",
                },
              ]}
              empty={{
                title: "No stock movements yet",
                text: "Opening quantities and business movements will appear here.",
              }}
            />
          )}
          {actualTab === "suppliers" && (
            <Table
              rows={suppliers}
              columns={[
                {
                  label: "Supplier",
                  render: (row) => <strong>{row.name}</strong>,
                },
                { label: "Phone", key: "phone" },
                { label: "GSTIN", key: "gstin" },
              ]}
              empty={{
                icon: Truck,
                title: "No suppliers yet",
                text: "Add a supplier before creating a purchase order.",
              }}
            />
          )}
          {actualTab === "balances" && (
            <Table rows={received} columns={[
              {label: "Reference", render: row => <strong>{row.reference || row.id}</strong>},
              {label: "Supplier", key: "supplierName"},
              {label: "Bill date", render: row => row.date || "—"},
              {label: "Total", numeric: true, render: row => money(row.totalPaise)},
              {label: "Recorded paid", numeric: true, render: row => money(row.paidPaise || 0)},
              {label: "Outstanding", numeric: true, render: row => money(Math.max(0, row.totalPaise - Number(row.paidPaise || 0)))},
              {label: "Payment status", render: row => <Badge value={row.totalPaise <= Number(row.paidPaise || 0) ? "paid" : Number(row.paidPaise || 0) > 0 ? "part_paid" : "unpaid"} />},
            ]} empty={{title: "No received supplier bills", text: "Receive a purchase to track its recorded payment and outstanding balance here."}} />
          )}
          {(actualTab === "purchases" || actualTab === "history") && (
            <StockList
              rows={visibleOrders}
              columns={[
                {
                  label: "Reference",
                  render: (row) => (
                    <div className="op-cell-title">
                      <button className="stock-record-link" onClick={() => setDialog({ type: "purchase-detail", orderId: row.id })}>
                        {row.reference || row.number || `PO-${row.id}`}
                        <ArrowRight size={14} aria-hidden="true" />
                      </button>
                      <small>{row.items?.length || 0} materials</small>
                    </div>
                  ),
                },
                {
                  label: "Supplier",
                  render: (row) =>
                    row.supplierName ||
                    suppliers.find((supplier) =>
                      sameId(supplier.id, row.supplierId),
                    )?.name ||
                    "—",
                },
                actualTab === "history"
                  ? { label: "Received", render: (row) => dateTime(row.receivedAt) }
                  : { label: "Due", render: (row) => row.dueDate || "—" },
                {
                  label: "Total",
                  numeric: true,
                  render: (row) => money(row.totalPaise),
                },
                {
                  label: "Status",
                  render: (row) => <Badge value={row.status || "ordered"} />,
                },
                {
                  label: "Actions",
                  render: (row) =>
                    purchaseWrite && row.status !== "received" ? (
                      <button
                        className="button secondary"
                        disabled={writer.busy}
                        onClick={() =>
                          setDialog({ type: "receive", order: row })
                        }
                      >
                        <Check size={15} />
                        Receive stock
                      </button>
                    ) : (
                      <button className="button ghost" onClick={() => setDialog({ type: "purchase-detail", orderId: row.id })}>View purchase</button>
                    ),
                },
              ]}
              empty={{
                icon: Truck,
                title: (purchaseSearch.trim() || (actualTab === "purchases" && purchaseStatus !== "all")) ? "No matching purchases" : actualTab === "history" ? "No received purchases yet" : "No purchase orders yet",
                text: (purchaseSearch.trim() || (actualTab === "purchases" && purchaseStatus !== "all")) ? "Try a different search or status." : actualTab === "history" ? "Received supplier orders and scanned purchases appear here." : "Create an order to track incoming ingredients and supplier dues.",
              }}
            />
          )}
        </section>
      )}
      <ErrorBox error={writer.error} />
      {dialog?.type === "bill-image" && (
        <PurchaseBillImport
          key={dialog.draftId || "new"}
          initialDraftId={dialog.draftId}
          data={data}
          api={api}
          onClose={close}
          onSaved={async () => {
            await resource.reload();
            await onRefresh();
            setBillVersion((v) => v + 1);
            onNotice("Purchase bill saved.");
          }}
        />
      )}
      {actualTab === "bills" && (
        <PurchaseBillHistory
          refreshVersion={billVersion}
          data={data}
          api={api}
          onOpenDraft={(id) => setDialog({ type: "bill-image", draftId: id })}
        />
      )}
      {dialog?.type === "material-detail" && selectedMaterial && (
        <MaterialDetail material={selectedMaterial} movements={movements} onClose={close}
          onEdit={stockWrite ? () => setDialog({ type: "material-settings", material: selectedMaterial }) : undefined}
          onMovement={stockWrite ? () => setDialog({ type: "movement", materialId: selectedMaterial.id }) : undefined}
          onUsage={stockWrite && selectedMaterial.trackingMode === "manual"
            ? () => setDialog({ type: "manual-usage", materialId: selectedMaterial.id }) : undefined} />
      )}
      {dialog?.type === "material-settings" && stockWrite && (
        <FormModal title={`Stock settings · ${dialog.material.name}`} submitLabel="Save stock settings" onClose={close}
          initial={{ minimum: dialog.material.minimumMilli / 1000, unitCost: dialog.material.unitCostPaise / 100, trackingMode: dialog.material.trackingMode || "automatic" }}
          fields={[
            { name: "trackingMode", label: "Tracking mode", type: "select", noPlaceholder: true, full: true, options: stockTrackingOptions },
            { name: "minimum", label: `Minimum quantity (${dialog.material.unit})`, type: "number", min: 0, step: ".001", required: true },
            { name: "unitCost", label: "Cost per unit (₹)", type: "number", min: 0, step: ".01", required: true },
          ]}
          onSave={(form, commandId) => writer.run(`/api/inventory/materials/${dialog.material.id}`, {
            outletId, commandId, minimumMilli: milli(form.minimum), unitCostPaise: paise(form.unitCost),
            expectedMinimumMilli: dialog.material.minimumMilli, expectedUnitCostPaise: dialog.material.unitCostPaise,
            trackingMode: form.trackingMode, expectedTrackingMode: dialog.material.trackingMode,
          }, "PATCH", "Stock settings saved.")} />
      )}
      {dialog?.type === "manual-usage" && stockWrite && selectedMaterial && (
        <FormModal
          title={`Record usage · ${selectedMaterial.name}`}
          description={`On hand: ${qty(selectedMaterial.stockMilli)} ${selectedMaterial.unit}`}
          submitLabel="Record usage"
          onClose={close}
          initial={{ quantity: "", note: "" }}
          fields={[
            { name: "quantity", label: `Quantity used (${selectedMaterial.unit})`, type: "number", min: ".001", step: ".001", required: true, full: true },
            { name: "note", label: "Note (optional)", full: true },
          ]}
          onSave={(form, commandId) => writer.run("/api/inventory/movements", {
            outletId, commandId, materialId: selectedMaterial.id, type: "manual_usage",
            quantityMilli: milli(form.quantity), note: form.note.trim(),
          }, "POST", "Stock usage recorded.")}
        />
      )}
      {dialog?.type === 'count' && stockWrite && <FormModal title={`Count stock · ${dialog.material.name}`}
        description={`The ledger shows ${qty(dialog.material.stockMilli)} ${dialog.material.unit}. Enter the actual quantity on hand.`}
        onClose={close} submitLabel="Save count" initial={{counted:'',note:'Closing stock count'}} fields={[
          {name:'counted',label:`Counted quantity (${dialog.material.unit})`,type:'number',min:0,step:'.001',required:true,full:true},
          {name:'note',label:'Count reason',required:true,full:true},
        ]} onSave={(form,commandId)=>writer.run('/api/inventory/counts',{
          outletId,commandId,materialId:dialog.material.id,expectedMilli:dialog.material.stockMilli,countedMilli:milli(form.counted),note:form.note.trim(),
        },'POST','Physical count recorded.')} />}
      {dialog?.type === "purchase-detail" && selectedPurchase && (
        <PurchaseDetail order={selectedPurchase} onClose={close}
          onReceive={purchaseWrite && selectedPurchase.status === "ordered"
            ? () => setDialog({ type: "receive", order: selectedPurchase }) : undefined} />
      )}
      {dialog?.type === "import" && (
        <MaterialImportModal
          outletId={outletId}
          api={api}
          onClose={close}
          onDone={async (count) => {
            await resource.reload();
            onNotice(`${count} material rows imported.`);
          }}
        />
      )}
      {dialog?.type === "material" && (
        <FormModal
          title="Add raw material"
          description="Use the same unit for purchasing, recording usage and counting stock."
          submitLabel="Save material"
          onClose={close}
          initial={{
            name: "",
            unit: "kg",
            minimum: "0",
            unitCost: "0",
            opening: "0",
            trackingMode: dialog.trackingMode || "automatic",
          }}
          fields={[
            { name: "name", label: "Material name", full: true, required: true },
            { name: "trackingMode", label: "Tracking mode", type: "select", noPlaceholder: true, full: true, options: stockTrackingOptions },
            {
              name: "unit",
              label: "Unit",
              type: "select",
              noPlaceholder: true,
              options: ["kg", "g", "litre", "ml", "piece", "pack"],
            },
            {
              name: "opening",
              label: "Opening quantity",
              type: "number",
              min: 0,
              step: "0.001",
              required: true,
            },
            {
              name: "minimum",
              label: "Minimum quantity",
              type: "number",
              min: 0,
              step: "0.001",
              required: true,
            },
            {
              name: "unitCost",
              label: "Cost per unit (₹)",
              type: "number",
              min: 0,
              step: ".01",
              required: true,
            },
          ]}
          onSave={(form, commandId) =>
            writer.run(
              "/api/inventory/materials",
              {
                outletId,
                commandId,
                name: form.name.trim(),
                unit: form.unit,
                trackingMode: form.trackingMode,
                openingMilli: milli(form.opening),
                minimumMilli: milli(form.minimum),
                unitCostPaise: paise(form.unitCost),
              },
              "POST",
              "Raw material added.",
            )
          }
        />
      )}
      {dialog?.type === "movement" && (
        <FormModal
          title="Record a stock movement"
          onClose={close}
          initial={{
            materialId: dialog.materialId || "",
            type: "wastage",
            quantity: "",
            cost: "0",
            note: "",
          }}
          fields={[
            {
              name: "materialId",
              label: "Material",
              type: "select",
              required: true,
              options: materials.map((material) => ({
                value: material.id,
                label: `${material.name} (${material.unit})`,
              })),
            },
            {
              name: "type",
              label: "Movement",
              type: "select",
              noPlaceholder: true,
              options: ["wastage", "adjustment"],
            },
            {
              name: "quantity",
              label: "Quantity in material unit",
              type: "number",
              step: ".001",
              required: true,
              hint: "Use a negative adjustment to reduce stock. Wastage uses a positive amount. Receive supplier purchases in Purchases.",
            },
            {
              name: "cost",
              label: "Unit cost (₹)",
              type: "number",
              min: 0,
              step: ".01",
            },
            {
              name: "note",
              label: "Reason / reference",
              required: true,
              full: true,
            },
          ]}
          onSave={(form, commandId) =>
            writer.run(
              "/api/inventory/movements",
              {
                outletId,
                commandId,
                materialId: form.materialId,
                type: form.type,
                quantityMilli: milli(form.quantity),
                costPaise: Math.round(
                  (Math.abs(milli(form.quantity)) * paise(form.cost)) / 1000,
                ),
                note: form.note.trim(),
              },
              "POST",
              "Stock movement recorded.",
            )
          }
        />
      )}
      {dialog?.type === "supplier" && (
        <FormModal
          title="Add supplier"
          onClose={close}
          initial={{ name: "", phone: "", gstin: "" }}
          fields={[
            {
              name: "name",
              label: "Supplier name",
              required: true,
              full: true,
            },
            { name: "phone", label: "Phone", type: "tel" },
            { name: "gstin", label: "GSTIN", maxLength: 15 },
          ]}
          onSave={(form) =>
            writer.run(
              "/api/suppliers",
              { outletId, ...form },
              "POST",
              "Supplier added.",
            )
          }
        />
      )}
      {dialog?.type === "receive" && (
        <FormModal
          title="Receive purchase order"
          onClose={close}
          initial={{ paid: "0" }}
          fields={[
            {
              name: "paid",
              label: "Amount paid now (₹)",
              type: "number",
              min: 0,
              step: ".01",
              required: true,
              hint: `Order total: ${money(dialog.order.totalPaise)}. Unpaid balance stays payable.`,
            },
          ]}
          onSave={(form, commandId) =>
            writer.run(
              `/api/purchase-orders/${dialog.order.id}/receive`,
              { outletId, commandId, paidPaise: paise(form.paid) },
              "POST",
              "Purchase received and stock updated.",
            )
          }
        />
      )}
      {dialog?.type === "recipe" && (
        <RecipeModal
          dishes={dialog.recipe
            ? [{
                id:dialog.recipe.menuItemId,
                name:dialog.recipe.menuItemName || recipeMenu.find(dish=>sameId(dish.id,dialog.recipe.menuItemId))?.name || dialog.recipe.menuItemId,
              }]
            : dialog.menuItemId
              ? recipeMenu.filter(dish => sameId(dish.id, dialog.menuItemId))
              : unmappedDishes}
          materials={materials}
          recipe={dialog.recipe}
          menuItemId={dialog.menuItemId}
          onClose={close}
          onSave={(body) =>
            writer.run(
              "/api/inventory/recipes",
              { outletId, ...body },
              "POST",
              dialog.recipe ? "Recipe updated." : "Recipe mapped.",
            )
          }
        />
      )}
      {dialog?.type === "delete-recipe" && (
        <FormModal
          title="Delete recipe"
          description={"Remove the ingredient mapping for " + (dialog.recipe.menuItemName || recipeMenu.find(dish=>sameId(dish.id,dialog.recipe.menuItemId))?.name || "this menu item") + "?"}
          fields={[]}
          submitLabel="Delete recipe"
          onClose={close}
          onSave={(_, commandId) => writer.run("/api/inventory/recipes", {
            outletId,
            commandId,
            menuItemId:dialog.recipe.menuItemId,
            expectedIngredients:dialog.recipe.ingredients,
            ingredients:[],
          }, "POST", "Recipe deleted.")}
        />
      )}
      {dialog?.type === "po" && (
        <PurchaseModal
          importCSV={dialog.importCSV === true}
          materials={materials}
          suppliers={suppliers}
          onClose={close}
          onSave={(body) =>
            writer.run(
              "/api/purchase-orders",
              { outletId, ...body },
              "POST",
              "Purchase order created.",
            )
          }
        />
      )}
    </Page>
  );
}

const metricRecipeScales = {kg:1000, g:1, litre:1000, ml:1};
function recipeUnits(stockUnit) {
  const unit = canonicalUnit(stockUnit);
  const alternate = {kg:"g", g:"kg", litre:"ml", ml:"litre"}[unit];
  return alternate ? [stockUnit, alternate] : [stockUnit];
}

function recipeQuantity(quantity, unit, stockUnit) {
  const stockScale = metricRecipeScales[canonicalUnit(stockUnit)] ?? 1;
  const selectedScale = metricRecipeScales[canonicalUnit(unit || stockUnit)] ?? 1;
  const exact = Number(quantity) * 1000 * selectedScale / stockScale;
  const rounded = Math.round(exact);
  if (!Number.isSafeInteger(rounded) || rounded <= 0 || Math.abs(exact - rounded) > 0.000001)
    throw new Error(`Enter an ingredient amount that converts to at least 0.001 ${stockUnit} with up to three decimal places in stock units.`);
  return rounded;
}

function RecipeModal({ dishes, materials, recipe, menuItemId, onSave, onClose }) {
  const [itemId, setItemId] = useState(recipe?.menuItemId || menuItemId || ""),
    [lines, setLines] = useState(
      recipe?.ingredients.map((line) => ({
        materialId: line.materialId,
        quantity: Number(line.quantityMilli) / 1000,
      })) || [{ materialId: "", quantity: "" }],
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const close = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onSave({
        menuItemId: itemId,
        createOnly: !recipe,
        ...(recipe ? {expectedIngredients:recipe.ingredients} : {}),
        ingredients: lines.map(line => {
          const material = materials.find(item => sameId(item.id, line.materialId));
          if (!material) throw new Error("Select an inventory ingredient for each row.");
          return {
            materialId: line.materialId,
            quantityMilli: recipeQuantity(line.quantity, line.unit, material.unit),
          };
        }),
      });
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={recipe ? "Edit recipe" : "Map recipe"}
      wide
      onClose={close}
      footer={
        <>
          <button className="button secondary" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            className="button primary"
            type="submit"
            form="recipe-form"
            disabled={busy || !dishes.some(dish => sameId(dish.id, itemId))}
          >
            {busy ? <Spinner label="Saving…" /> : "Save recipe"}
          </button>
        </>
      }
    >
      <form id="recipe-form" className="recipe-form" onSubmit={save}>
        <label className="field">
          Menu item
          <select
            aria-label="Menu item"
            required
            value={itemId}
            disabled={busy || Boolean(recipe || menuItemId)}
            onChange={(event) => setItemId(event.target.value)}
          >
            <option value="">Select a menu item</option>
            {dishes.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <p className="recipe-form-help">
          Enter the amount used for one serving, such as 250 g of chicken per plate.
          Open orders reserve automatic stock. Payment records the deduction. Manual stock usage is recorded in Inventory.
        </p>
        <div className="recipe-ingredients">
          {lines.map((line, index) => {
            const stockUnit = materials.find(item => sameId(item.id, line.materialId))?.unit;
            const units = stockUnit ? recipeUnits(stockUnit) : [];
            return (
              <div className="recipe-ingredient" key={index}>
                <label className="field recipe-ingredient-material">
                  Ingredient
                  <select
                    aria-label="Ingredient"
                    required
                    value={line.materialId}
                    disabled={busy}
                    onChange={(event) =>
                      setLines(previous => previous.map((row, at) =>
                        at === index ? { ...row, materialId: event.target.value, unit: "" } : row,
                      ))
                    }
                  >
                    <option value="">Choose material</option>
                    {materials.map((material) => (
                      <option key={material.id} value={material.id}>
                        {material.name} ({material.unit}){material.trackingMode === "manual" && " · Manual"}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Quantity per serving
                  <input
                    type="number"
                    min=".001"
                    step=".001"
                    required
                    value={line.quantity}
                    disabled={busy}
                    onChange={(event) =>
                      setLines(previous => previous.map((row, at) =>
                        at === index ? { ...row, quantity: event.target.value } : row,
                      ))
                    }
                  />
                </label>
                <label className="field">
                  Unit
                  <select
                    aria-label={`Unit for ingredient ${index + 1}`}
                    disabled={busy || !stockUnit}
                    value={line.unit || stockUnit || ""}
                    onChange={(event) =>
                      setLines(previous => previous.map((row, at) =>
                        at === index ? { ...row, unit: event.target.value } : row,
                      ))
                    }
                  >
                    {!stockUnit && <option value="">—</option>}
                    {units.map(unit => <option key={unit} value={unit}>{unit}</option>)}
                  </select>
                </label>
                <button
                  className="icon-button recipe-ingredient-remove"
                  type="button"
                  disabled={busy || lines.length === 1}
                  aria-label={`Remove ingredient ${index + 1}`}
                  onClick={() => setLines(previous => previous.filter((_, at) => at !== index))}
                >
                  <X size={17} />
                </button>
              </div>
            );
          })}
        </div>
        <button
          className="button ghost"
          type="button"
          disabled={busy}
          onClick={() => setLines([...lines, { materialId: "", quantity: "" }])}
        >
          <Plus size={16} />
          Add ingredient
        </button>
        <ErrorBox error={error} />
      </form>
    </Modal>
  );
}
function newPurchaseLine() {
  return { id: requestId(), materialId: "", quantity: "", unitCost: "", tax: "0" };
}

function purchaseLineAmounts(row) {
  const quantity = milli(row.quantity);
  const rate = paise(row.unitCost);
  const taxBps = Math.round(Number(row.tax || 0) * 100);
  const subtotal = Number.isFinite(quantity * rate) ? Math.round((quantity * rate) / 1000) : 0;
  const tax = Number.isFinite(subtotal * taxBps) ? Math.round((subtotal * taxBps) / 10000) : 0;
  return { subtotal, tax };
}

function newPurchaseDetails() {
  return {supplierId:"", supplierName:"", reference:"", billDate:today(), dueDate:today()};
}

function PurchaseModal({ materials, suppliers, onSave, onClose, importCSV = false }) {
  const [form, setForm] = useState(newPurchaseDetails),
    [lines, setLines] = useState(() => [newPurchaseLine()]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [loadingCSV, setLoadingCSV] = useState(false),
    [csvFileName, setCSVFileName] = useState("");
  const command = useRef(requestId());
  const pending = busy || loadingCSV;
  const selectedSupplier=suppliers.find(supplier=>sameId(supplier.id,form.supplierId));
  const newSupplier=form.supplierId==="__new__";
  const close = useCallback(() => {
    if (!pending) onClose();
  }, [pending, onClose]);
  const change = (index, patch) =>
    setLines((current) => current.map((row, at) => at === index ? { ...row, ...patch } : row));
  const amounts = lines.map(purchaseLineAmounts);
  const subtotal = amounts.reduce((sum, amount) => sum + amount.subtotal, 0);
  const tax = amounts.reduce((sum, amount) => sum + amount.tax, 0);
  async function loadCSV(file) {
    if (!file) return;
    setLoadingCSV(true);
    setError("");
    setCSVFileName("");
    try {
      if (file.size > 1024 * 1024) throw new Error("Choose a CSV smaller than 1 MB.");
      const imported = parsePurchaseCSV(await file.text(), materials, suppliers);
      setLines(imported.lines.map((line) => ({ ...line, id: requestId() })));
      setForm({ ...newPurchaseDetails(), ...imported.form });
      setCSVFileName(file.name);
      command.current = requestId();
    } catch (err) {
      setError(err.message);
      setLines([newPurchaseLine()]);
    } finally {
      setLoadingCSV(false);
    }
  }
  async function save(event) {
    event.preventDefault();
    if (pending || (importCSV && !csvFileName)) return;
    setBusy(true);
    setError("");
    try {
      await onSave({
        ...form,
        commandId: command.current,
        ...(newSupplier ? {supplierId:undefined,supplierName:form.supplierName.trim()} : {}),
        items: buildPurchaseOrderItems(lines, materials),
      });
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={importCSV ? "Import purchase CSV" : "Create purchase order"}
      wide
      className="purchase-editor-modal"
      onClose={close}
      footer={
        <>
          <dl className="stock-purchase-totals" aria-label="Running purchase totals">
            <div><dt>Subtotal</dt><dd>{money(subtotal)}</dd></div>
            <div><dt>Tax</dt><dd>{money(tax)}</dd></div>
            <div className="stock-purchase-grand"><dt>Order total</dt><dd>{money(subtotal + tax)}</dd></div>
          </dl>
          <button className="button secondary" disabled={pending} onClick={close}>
            Cancel
          </button>
          <button
            type="submit"
            form="purchase-form"
            className="button primary"
            disabled={pending || (importCSV && !csvFileName)}
          >
            {busy ? <Spinner label="Creating…" /> : "Create order"}
          </button>
        </>
      }
    >
      <form id="purchase-form" onSubmit={save}>
        {importCSV && (
          <div className="op-import-intro">
            <p>
              Load one supplier’s purchase lines using <strong>material, unit, quantity, unit_cost</strong>.
              Unit costs are in rupees. Optional columns are <strong>tax_percent, supplier, reference, due_date</strong>.
              Use existing material and supplier names, or the <strong>material_id</strong> and <strong>supplier_id</strong> columns.
              Review every line below before creating the order. Receive it separately when stock arrives.
            </p>
            <button
              type="button"
              className="button secondary"
              disabled={pending}
              onClick={() => downloadCSV("plateora-purchase-template.csv", purchaseCSVTemplate(materials, suppliers))}
            >
              <Download size={15} /> Download template
            </button>
            <label className="field">
              Purchase CSV file
              <input
                type="file"
                accept=".csv,text/csv"
                disabled={pending}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  loadCSV(file);
                }}
              />
            </label>
            {loadingCSV && <Spinner label="Reading purchase lines…" />}
            {csvFileName && <p role="status"><strong>{csvFileName}</strong> · {lines.length} purchase lines loaded for review. Quantities use the selected material’s unit.</p>}
          </div>
        )}
        <fieldset className="stock-purchase-fields">
          <legend>Supplier and order details</legend>
          <div className="op-form-grid">
          <label className="field">
            Supplier
            <select
              aria-label="Supplier"
              required
              value={form.supplierId}
              disabled={pending}
              onChange={(event) =>
                setForm({ ...form, supplierId: event.target.value })
              }
            >
              <option value="">Select supplier</option>
              <option value="__new__">Create / use bill supplier name</option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Supplier name
            <input
              required={newSupplier}
              readOnly={!newSupplier}
              disabled={pending}
              maxLength={150}
              value={newSupplier ? form.supplierName : selectedSupplier?.name || ""}
              onChange={event=>setForm({...form,supplierName:event.target.value})}
            />
          </label>
          <label className="field">
            Bill / reference number
            <input
              required
              maxLength={100}
              value={form.reference}
              disabled={pending}
              onChange={(event) =>
                setForm({ ...form, reference: event.target.value })
              }
            />
          </label>
          <label className="field">
            Bill date
            <input type="date" required value={form.billDate} disabled={pending}
              onChange={event=>setForm({...form,billDate:event.target.value})}/>
          </label>
          <label className="field">
            Due date
            <input
              type="date"
              required
              value={form.dueDate}
              disabled={pending}
              onChange={(event) =>
                setForm({ ...form, dueDate: event.target.value })
              }
            />
          </label>
          </div>
        </fieldset>
        <div className="stock-purchase-lines-heading">
          <h3>Purchase items</h3>
          <span>{lines.length} {lines.length === 1 ? "line" : "lines"}</span>
        </div>
        <div className="op-line-editor op-purchase-lines">
          {lines.map((line, index) => (
            <div className="stock-purchase-line" key={line.id}>
              <label className="field">
                Material
                <select
                  aria-label="Material"
                  required
                  value={line.materialId}
                  disabled={pending}
                  onChange={(event) => {
                    const material = materials.find((row) =>
                      sameId(row.id, event.target.value),
                    );
                    const previous = materials.find(row => sameId(row.id, line.materialId));
                    const changedUnit = previous && material && !samePurchaseUnit(previous.unit, material.unit);
                    change(index, {
                      materialId: event.target.value,
                      quantity: changedUnit ? "" : line.quantity,
                      unitCost: csvFileName ? line.unitCost : material ? Number(material.unitCostPaise) / 100 : "",
                      csvUnit: material?.unit || "",
                    });
                  }}
                >
                  <option value="">Choose material</option>
                  {materials.map((material) => (
                    <option key={material.id} value={material.id}>
                      {material.name} ({material.unit})
                    </option>
                  ))}
                </select>
                {line.csvRow && <small>CSV row {line.csvRow}</small>}
              </label>
              <label className="field">
                Quantity{line.materialId ? ` (${materials.find(row => sameId(row.id, line.materialId))?.unit || ""})` : ""}
                <input
                  type="number"
                  min=".001"
                  step=".001"
                  required
                  disabled={pending}
                  value={line.quantity}
                  onChange={(event) =>
                    change(index, { quantity: event.target.value })
                  }
                />
              </label>
              <label className="field">
                Unit cost (₹)
                <input
                  type="number"
                  min="0"
                  step=".01"
                  required
                  disabled={pending}
                  value={line.unitCost}
                  onChange={(event) =>
                    change(index, { unitCost: event.target.value })
                  }
                />
              </label>
              <label className="field">
                Tax %
                <input
                  type="number"
                  min="0"
                  max="100"
                  step=".01"
                  required
                  disabled={pending}
                  value={line.tax}
                  onChange={(event) =>
                    change(index, { tax: event.target.value })
                  }
                />
              </label>
              <button
                type="button"
                className="icon-button"
                aria-label={`Remove purchase line ${index + 1}`}
                disabled={pending || lines.length === 1}
                onClick={() => setLines(lines.filter((_, at) => at !== index))}
              >
                <X size={16} />
              </button>
              <div className="stock-purchase-line-total">
                <span>Line {index + 1} total</span>
                <strong>{money(amounts[index].subtotal + amounts[index].tax)}</strong>
              </div>
            </div>
          ))}
        </div>
        <button
          className="button ghost"
          type="button"
          disabled={pending || lines.length >= 100}
          onClick={() => setLines((current) => [...current, newPurchaseLine()])}
        >
          <Plus size={16} />
          Add material
        </button>
        <ErrorBox error={error} />
      </form>
    </Modal>
  );
}


const leaveTypes={sick:"Sick leave",annual:"Annual leave",other:"Other leave"};
const leavePortions={full:"Full day","first-half":"First half","second-half":"Second half"};
const weekdayNames=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const stepDate=(date,days)=>new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10);
const scheduleOn=(schedules,date)=>schedules.find(schedule=>schedule.effectiveFrom<=date);
const workday=(schedule,date)=>schedule.days.includes(new Date(date).getUTCDay());
const minutesOf=time=>Number(time.slice(0,2))*60+Number(time.slice(3));
const timeOf=minutes=>[Math.floor(minutes/60)%24,minutes%60].map(value=>String(value).padStart(2,"0")).join(":");
const monthDates=(date=today())=> {
  const first=date.slice(0,7)+"-01";
  return [first,stepDate(stepDate(first,32).slice(0,7)+"-01",-1)];
};

function RequestStatusFilter({value,onChange,kind}) {
  return <div className="request-status-filter">
    <StyledSelect label={kind==="Leave" ? "Leave status" : "Request status"} {...{value,onChange}} menuWidth={185}
      prefix={<ListFilter size={15} aria-hidden="true"/>}
      options={[
        {value:"all",label:kind==="Leave" ? "All leaves" : "All requests"},
        {value:"pending",label:"Pending review"},
        {value:"history",label:"Reviewed history"},
      ]}/>
  </div>;
}
const filterRequests=(rows,filter)=>rows.filter(row=>filter==="all" || (filter==="pending" ? row.status==="pending" : row.status!=="pending"));
const dateColumns=[{label:"From",key:"from"},{label:"To",key:"to"}];
const leaveColumns=[
  {label:"Leave type",render:row=>leaveTypes[row.type] || leaveTypes.other},
  ...dateColumns,
  {label:"Duration",render:row=>leavePortions[row.portion || "full"]+" · "+row.units+" "+(row.units===1 ? "day" : "days")},
  {label:"Reason",key:"reason"},
  {label:"Status",render:row=><Badge value={row.status}/>},
];
const correctionColumns=[
  ...dateColumns,
  {label:"Clock in",render:row=>row.clockIn || "Keep recorded"},
  {label:"Clock out",key:"clockOut"},
  {label:"Reason",key:"reason"},
  {label:"Status",render:row=><Badge value={row.status}/>},
];
function PunchTime({name,label,form,update,required,busy}) {
  const hourField=name+"Hour",minuteField=name+"Minute";
  const minuteRequired=required || form[hourField]!=="";
  const twoDigits=value=>String(value).padStart(2,"0");
  return <fieldset className="op-punch-time">
    <legend>{label}</legend>
    <select aria-label={label+" hour"} name={hourField} value={form[hourField]} required={required}
      disabled={busy} onChange={update}>
      <option value="">{required ? "HH" : "Keep recorded"}</option>
      {Array.from({length:24},(_,hour)=><option key={hour} value={twoDigits(hour)}>{twoDigits(hour)}</option>)}
    </select>
    <span aria-hidden="true">:</span>
    <select aria-label={label+" minutes"} name={minuteField} value={form[minuteField]} required={minuteRequired}
      disabled={busy || form[hourField]===""} onChange={update}>
      <option value="">MM</option>
      {Array.from({length:12},(_,index)=>twoDigits(index*5)).map(value=><option key={value}>{value}</option>)}
    </select>
  </fieldset>;
}
function LeaveOrCorrectionModal({correction=false,employees,schedules,holidays=[],onClose,onSave}) {
  const [range,setRange]=useState(()=>presetRange("today")), [preset,setPreset]=useState("today");
  const [form,setForm]=useState({type:"annual",portion:"full",reason:"",employeeId:"",clockInHour:"",clockInMinute:"",clockOutHour:"",clockOutMinute:""});
  const [busy,setBusy]=useState(false), [error,setError]=useState("");
  const attempt=useRef(null);
  const single=!correction && form.portion!=="full";
  const schedule=scheduleOn(schedules,range[0]);
  const update=event=>setForm(current=>({...current,[event.target.name]:event.target.value}));
  const from=range[0],to=single ? from : range[1];
  let duration=null, hours=null;
  if (!correction) {
    const count=(Date.parse(to)-Date.parse(from))/86400000+1;
    duration=Array.from({length:count},(_,index)=>stepDate(from,index)).filter(date=>{
      const daySchedule=scheduleOn(schedules,date);
      return !holidays.some(holiday=>holiday.date===date) && (!daySchedule || workday(daySchedule,date));
    }).length*(single ? 0.5 : 1);
    if (single && schedule && duration) {
      const start=minutesOf(schedule.startTime);
      const end=minutesOf(schedule.endTime)+(schedule.endTime<schedule.startTime ? 1440 : 0);
      const middle=Math.floor((start+end)/2);
      hours=form.portion==="first-half" ? timeOf(start)+"–"+timeOf(middle) : timeOf(middle)+"–"+timeOf(end);
    }
  }
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const clockIn=form.clockInHour ? form.clockInHour+":"+form.clockInMinute : "";
    const clockOut=form.clockOutHour+":"+form.clockOutMinute;
    const body=correction ? {from,to,clockIn,clockOut,reason:form.reason}
      : {from,to,type:form.type,portion:form.portion,reason:form.reason,...(employees ? {employeeId:form.employeeId} : {})};
    const key=JSON.stringify(body);
    if (attempt.current?.key!==key) attempt.current={key,id:requestId()};
    setBusy(true);
    setError("");
    try {
      await onSave({...body,commandId:attempt.current.id});
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const close=()=>{if (!busy) onClose();};
  return <Modal title={correction ? "Request attendance correction" : employees ? "Request leave" : "Request my leave"}
    onClose={close} footer={<>
      <button className="button secondary" type="button" disabled={busy} onClick={close}>Cancel</button>
      <button className="button primary" type="submit" form="attendance-request-form" disabled={busy || duration===0}>Submit request</button>
    </>}>
    <form id="attendance-request-form" className="attendance-request-form" onSubmit={submit}>
      {employees && <label className="field">Employee<select required name="employeeId" value={form.employeeId} onChange={update}>
        <option value="">Choose an employee</option>{employees.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>}
      {correction ? <div className="op-form-grid">
        <PunchTime name="clockIn" label="Clock-in" {...{form,update,busy}}/>
        <PunchTime name="clockOut" label="Clock-out" {...{form,update,busy}} required/>
        <p className="op-workspace-hint">Times apply to every selected date in India time. Choose both times for a missing shift, or keep the recorded clock-in.</p>
      </div> : <div className="op-form-grid">
        <label className="field">Leave type<select name="type" value={form.type} onChange={update}>{Object.entries(leaveTypes).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
        <label className="field">Leave duration<select name="portion" value={form.portion} onChange={event=>{
          update(event);
          if (event.target.value !== "full" && from !== to) {
            setRange([from, from]);
            setPreset("custom");
          }
        }}>{Object.entries(leavePortions).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
      </div>}
      <div className="attendance-date-row">
        <div><strong>{single ? "Leave date" : "Dates"}</strong>{!correction && <div aria-live="polite">{duration} {duration===1 ? "day" : "days"}{hours ? " · "+hours+" India time" : ""}</div>}</div>
        <DateRangePicker range={single ? [from,from] : range} setRange={setRange} preset={preset} setPreset={setPreset}
          maxDays={correction ? 31 : single ? 1 : 366} triggerLabel={correction ? "Choose correction dates" : "Choose leave dates"}
          dialogLabel={correction ? "Select correction dates" : "Select leave dates"}/>
      </div>
      <label className="field">Reason<textarea name="reason" required maxLength={500} value={form.reason} onChange={update}/></label>
      <ErrorBox error={error}/>
    </form>
  </Modal>;
}
function WorkingScheduleModal({schedules,onClose,onSave}) {
  const current=scheduleOn(schedules,today());
  const [days,setDays]=useState(current?.days || [1,2,3,4,5,6]);
  return <FormModal title="Set working hours" onClose={onClose}
    initial={{effectiveFrom:today(),startTime:current?.startTime || "09:00",endTime:current?.endTime || "18:00"}}
    fields={[
      {name:"effectiveFrom",label:"Effective from",type:"date",required:true,full:true},
      {name:"startTime",label:"Work starts",type:"time",required:true},
      {name:"endTime",label:"Work ends",type:"time",required:true},
    ]} onSave={form=>onSave({...form,days})}>
    {(_form,_setForm,busy)=><fieldset className="op-outlet-access op-field-full"><legend>Working days</legend>
      {weekdayNames.map((label,index)=><label key={label}><input type="checkbox" disabled={busy} checked={days.includes(index)}
        onChange={event=>setDays(current=>event.target.checked ? [...current,index] : current.filter(day=>day!==index))}/>{label}</label>)}
    </fieldset>}
  </FormModal>;
}
function AttendanceDays({range,employee,attendance,leaves,schedules}) {
  if (!employee) return null;
  const count=(Date.parse(range[1])-Date.parse(range[0]))/86400000+1;
  if (count>62) return null;
  const history=new Map(attendance.filter(row=>sameId(row.employeeId,employee.id)).map(row=>[row.date,row]));
  const approved=leaves.filter(row=>sameId(row.employeeId,employee.id) && row.status==="approved");
  const current=today();
  const days=Array.from({length:count},(_,index)=>{
    const date=stepDate(range[0],index), daySchedule=scheduleOn(schedules,date), entry=history.get(date);
    const off=daySchedule && !workday(daySchedule,date);
    const approvedLeaves=off ? [] : approved.filter(row=>row.from<=date && row.to>=date);
    const fullLeave=approvedLeaves.some(row=>row.portion==="full") || approvedLeaves.length>1;
    const halfLeave=approvedLeaves.length===1 && !fullLeave;
    const status=entry ? (entry.clockOut ? "Present" : date===current ? "Clocked in" : "Clock-out missing")
      : fullLeave ? "On leave" : halfLeave ? "Half-day leave" : off ? "Day off" : date>current ? "Upcoming"
      : date===current ? "Not clocked in" : daySchedule ? "Absent" : "No record";
    return {id:date,date,entry,daySchedule,off,status,halfLeave,fullLeave};
  });
  return <Table rows={days} columns={[
    {label:"Date",render:row=>row.date+" · "+weekdayNames[new Date(row.date).getUTCDay()]},
    {label:"Working hours",render:row=>row.daySchedule && !row.off ? row.daySchedule.startTime+"–"+row.daySchedule.endTime : "—"},
    {label:"Clock in",render:row=>row.entry ? shortTime(row.entry.clockIn) : "—"},
    {label:"Clock out",render:row=>row.entry?.clockOut ? shortTime(row.entry.clockOut) : "—"},
    {label:"Status",render:row=><><Badge value={row.status} tone={row.status==="Present" ? "approved" : row.status==="Absent" ? "rejected" : undefined}/>{row.entry && row.halfLeave && <small> · Half-day leave</small>}</>},
  ]}/>;
}

const attendanceMonthLabel = new Intl.DateTimeFormat("en-IN",{month:"long",year:"numeric",timeZone:"UTC"});
function AttendanceCalendar({range,employee,record,loading,onMonth}) {
  const first=range[0], last=range[1], now=today();
  const offset=(new Date(first).getUTCDay()+6)%7;
  const length=(Date.parse(last)-Date.parse(first))/86400000+1;
  const cells=Array.from({length:Math.ceil((offset+length)/7)*7},(_,index)=>stepDate(first,index-offset));
  const attendance=new Map((record.attendance || []).map(row=>[row.date,row]));
  const holidays=new Map((record.holidays || []).map(row=>[row.date,row.name]));
  const approved=(record.leaves || []).filter(row=>row.status==="approved");
  const pendingCorrections=(record.corrections || []).filter(row=>row.status==="pending");
  return <section className="attendance-calendar" aria-label="Monthly attendance calendar" aria-busy={loading}>
    <div className="attendance-calendar-toolbar">
      <button type="button" className="button secondary" aria-label="Previous attendance month" onClick={()=>onMonth(monthDates(stepDate(first,-1)))}><ChevronLeft size={18}/></button>
      <h3 aria-live="polite">{attendanceMonthLabel.format(new Date(first))}</h3>
      <button type="button" className="button secondary" aria-label="Next attendance month" onClick={()=>onMonth(monthDates(stepDate(last,1)))}><ChevronRight size={18}/></button>
    </div>
    {employee && <table className="attendance-calendar-grid">
      <thead><tr>{[...weekdayNames.slice(1),weekdayNames[0]].map(name=><th scope="col" key={name}>{name}</th>)}</tr></thead>
      <tbody>{Array.from({length:cells.length/7},(_,week)=><tr key={cells[week*7]}>
        {cells.slice(week*7,week*7+7).map(date=>{
          if (date<first || date>last) return <td key={date} className="attendance-calendar-blank"/>;
          const daySchedule=scheduleOn(record.schedules || [],date);
          const off=daySchedule && !workday(daySchedule,date);
          const holiday=holidays.get(date), entry=attendance.get(date);
          const leave=holiday || off ? [] : approved.filter(row=>row.from<=date && row.to>=date);
          const pending=pendingCorrections.some(row=>row.from<=date && row.to>=date);
          const status=pending ? "Attendance request pending" : entry ? (entry.clockOut ? "Present" : date===now ? "Clocked in" : "Clock-out missing")
            : holiday ? "Holiday" : leave.length ? "" : off ? "Day off" : date>now ? "Upcoming"
            : date===now ? "Not clocked in" : daySchedule ? "Absent" : "No record";
          return <td key={date} aria-label={date} className={date===now ? "attendance-calendar-today" : undefined}>
            <time dateTime={date} aria-current={date===now ? "date" : undefined}>{Number(date.slice(-2))}</time>
            {!loading && <div className="attendance-calendar-statuses">
              {status && <span className="attendance-day-status" data-status={pending ? "Request" : status}>{status}</span>}
              {holiday && <span title={holiday}>{entry ? "Holiday · " : ""}{holiday}</span>}
              {leave.map(row=><span key={row.id} className="attendance-day-status" data-status="Leave">
                {leaveTypes[row.type] || "Leave"}{row.portion && row.portion!=="full" ? " · "+leavePortions[row.portion] : ""}
              </span>)}
              {!pending && !entry && leave.length===1 && leave[0].portion!=="full" && date<now && daySchedule &&
                <span className="attendance-day-status" data-status="Absent">Absent · other half</span>}
              {daySchedule && !off && !holiday && <span className="attendance-calendar-shift">
                <span>Shift</span>{" "}{daySchedule.startTime}–{daySchedule.endTime}
              </span>}
              {entry && <span className="attendance-calendar-punches">
                <span>Actual</span>{" "}{shortTime(entry.clockIn)}{entry.clockOut ? " – "+shortTime(entry.clockOut) : ""}
              </span>}
            </div>}
          </td>;
        })}
      </tr>)}</tbody>
    </table>}
  </section>;
}
function MyAttendanceView({ data, api, onNotice, resource, range, setRange, initialTab }) {
  const [tab, setTab] = useState(initialTab), [leaveDialog, setLeaveDialog] = useState(false), [pendingClock, setPendingClock] = useState(false);
  const writer = useWriter(api, resource.reload, onNotice), clockAttempt = useRef(null);
  const [correctionDialog,setCorrectionDialog]=useState(false), [leaveFilter,setLeaveFilter]=useState("all"), [correctionFilter,setCorrectionFilter]=useState("all");
  const record = resource.record || {}, self = record.self || {}, employee = self.employee;
  const entry = self.openAttendance || self.todayAttendance;
  const write = permitted(data.user, "attendance", true);
  const [locating,setLocating]=useState(false),[locationError,setLocationError]=useState("");
  const canClock = Boolean(record.capabilities?.clockSelf && employee?.active && !resource.loading && !writer.busy && !pendingClock && !locating);
  const onBreak = Boolean(entry?.breakStartedAt);
  const status = entry?.clockOut ? "completed" : onBreak ? "on_break" : entry?.clockIn ? "present" : "not_clocked_in";
  async function clock(action) {
    if (writer.busy || locating) return;
    if (!clockAttempt.current) {
      setLocating(true);
      setLocationError("");
      try {
        clockAttempt.current=await attendanceClockBody({outletId:data.outlet.id,action,commandId:requestId()},record.capabilities?.locationRequired);
      } catch (error) {
        setLocationError(error.message);
        return;
      } finally {setLocating(false);}
    }
    try {
      await writer.run("/api/team/me/attendance", clockAttempt.current, "POST", "Your attendance was updated.");
      clockAttempt.current = null;
      setPendingClock(false);
    } catch (error) {
      const uncertain = !error.status || error.status >= 500;
      setPendingClock(uncertain);
      if (!uncertain) { clockAttempt.current = null; await resource.reload(); }
    }
  }
  return <Page title="My attendance" subtitle={`Your clock-in, breaks and clock-out at ${data.outlet.name}.`} icon={Clock3} resource={resource}>
    <Tabs tabs={[["attendance", "My attendance"], ["leaves", "My leave", (record.leaves || []).length],
      ["corrections","Attendance requests",(record.corrections || []).length]]} value={tab} onChange={setTab} />
    {!employee && <div className="op-self-notice" role="status">
      <strong>Your login needs an employee link</strong>
      <p>Ask the owner to open Team & attendance → Employees, add or edit your employee record, and select your name in Login account. You can then mark your own attendance here.</p>
    </div>}
    {employee && !employee.active && <div className="op-self-notice" role="status">Your employee record is inactive. Ask the owner or manager to reactivate it before clocking in or out.</div>}
    {!write && <p className="op-workspace-hint">You have view-only attendance access. Ask the owner for attendance write access if you need to mark your time.</p>}
    {pendingClock && <div className="op-self-notice" role="status"><p>Your last attendance change is not confirmed. Retry the same change before marking another action.</p><button className="button secondary" disabled={writer.busy} onClick={() => clock(clockAttempt.current?.action)}>Confirm attendance update</button></div>}
    {locationError && <ErrorBox error={locationError}/>}
    {tab === "attendance" ? <>
      <section className="op-section panel">
        <header className="op-section-header"><div><h2>Today’s attendance</h2><p>{employee?.name || data.user.name} · {employee?.department || data.user.role}</p></div><Badge value={status} /></header>
        <div className="op-self-content">
          <Metrics items={[
            ["Clock in", entry?.clockIn ? shortTime(entry.clockIn) : "—", entry?.date || today(), LogIn],
            ["Clock out", entry?.clockOut ? shortTime(entry.clockOut) : "—", "Recorded when your shift ends", LogOut],
            ["Break time", `${entry?.breakMinutes || 0} min`, onBreak ? "Break in progress" : "Completed breaks", Coffee],
          ]} />
          {self.openAttendance && self.openAttendance.date !== today() && <p className="op-workspace-hint">Your current shift started on {self.openAttendance.date}. End any active break and clock out before starting another shift.</p>}
          {record.capabilities?.locationRequired && <p className="op-workspace-hint">{locating ? "Checking your location…" : "Clock-in and clock-out require your location at this outlet."}</p>}
          <div className="op-self-actions">
            {!entry?.clockIn ? <button className="button primary" disabled={!canClock} onClick={() => clock("in")}><LogIn size={16} />Clock in</button>
              : !entry.clockOut ? <>
                <button className="button secondary" disabled={!canClock} onClick={() => clock(onBreak ? "break-end" : "break-start")}>
                  {onBreak ? <Play size={16} /> : <Pause size={16} />}{onBreak ? "End break" : "Start break"}
                </button>
                <button className="button primary" disabled={!canClock || onBreak} onClick={() => clock("out")}><LogOut size={16} />Clock out</button>
              </> : <p className="op-workspace-hint">Your shift is completed for today.</p>}
          </div>
        </div>
      </section>
      <section className="op-section panel">
        <header className="op-section-header"><div><h2>My attendance</h2><p>{record.schedules?.length ? "Scheduled shifts and actual clock times in India time." : "Scheduled shifts appear after your manager sets the outlet’s working hours."}</p></div>
        </header>
        <AttendanceCalendar range={range} employee={employee} record={record} loading={resource.loading}
          onMonth={setRange}/>
      </section>
    </> : tab==="leaves" ? <section className="op-section panel">
      <header className="op-section-header"><div><h2>My leave requests</h2><p>Your requests are reviewed by the owner or manager.</p></div>
        <div className="op-inline-actions">
          <RequestStatusFilter value={leaveFilter} onChange={setLeaveFilter} kind="Leave"/>
          {write && <button className="button primary" disabled={!employee?.active || writer.busy} onClick={() => setLeaveDialog(true)}><Plus size={16} />Request leave</button>}
        </div>
      </header>
      <Table rows={filterRequests(record.leaves || [],leaveFilter)} columns={leaveColumns}
        empty={{title:"No matching leave requests",text:"Submitted leave requests and decisions appear here."}}/>
    </section> : <section className="op-section panel">
      <header className="op-section-header"><h2>My attendance requests</h2>
        <div className="op-inline-actions">
          <RequestStatusFilter value={correctionFilter} onChange={setCorrectionFilter} kind="Requests"/>
          {write && <button className="button primary" disabled={!employee?.active || writer.busy} onClick={()=>setCorrectionDialog(true)}>Request missed punches</button>}
        </div>
      </header>
      <Table rows={filterRequests(record.corrections || [],correctionFilter)} columns={correctionColumns}
        empty={{title:"No matching attendance requests",text:"Missed punch requests and decisions appear here."}}/>
    </section>}
    <ErrorBox error={writer.error} />
    {leaveDialog && <LeaveOrCorrectionModal schedules={record.schedules || []} holidays={record.holidays || []} onClose={()=>setLeaveDialog(false)}
      onSave={form=>writer.run("/api/team/leaves",{outletId:data.outlet.id,employeeId:employee.id,...form},"POST","Your leave request was submitted.")}/>}
    {correctionDialog && <LeaveOrCorrectionModal correction schedules={record.schedules || []} onClose={()=>setCorrectionDialog(false)}
      onSave={form=>writer.run("/api/team/me/corrections",{outletId:data.outlet.id,...form},"POST","Your attendance request was submitted.")}/>}
  </Page>;
}

export function TeamView({ data, api, onNotice, selfOnly = false, initialTab = "attendance" }) {
  const outletId = data.outlet.id;
  const [range, setRange] = useState(() => selfOnly ? monthDates() : presetRange("today")),
    [preset, setPreset] = useState(selfOnly ? "month" : "today"),
    [requestFilter,setRequestFilter]=useState("all"),
    [employeeId, setEmployeeId] = useState(""),
    [tab, setTab] = useState(initialTab),
    [dialog, setDialog] = useState(null),
    [filter, setFilter] = useState(""),
    [department, setDepartment] = useState("");
  const [date, endDate] = range;
  const multipleDays = date !== endDate;
  const resource = useResource(
      api,
      `/api/team?outletId=${encodeURIComponent(outletId)}&date=${date}${selfOnly ? "&self=1" : ""}${multipleDays ? "&to=" + endDate : ""}`,
    ),
    writer = useWriter(api, resource.reload, onNotice);
  const record = resource.record || {},
    employees = record.employees || [],
    attendance = record.attendance || [],
    shifts = record.shifts || [],
    leaves = record.leaves || [],
    holidays = record.holidays || [],
    corrections = record.corrections || [],
    schedules = record.schedules || [];
  const currentSchedule=scheduleOn(schedules,today());
  const viewTeam = record.capabilities?.viewTeam ?? ["owner", "manager"].includes(data.user.role),
    linkLogins = record.capabilities?.linkLogins ?? data.user.role === "owner";
  const write = viewTeam && permitted(data.user, "attendance", true),
    close = useCallback(() => setDialog(null), []);
  const commandIds = useRef(new Map());
  async function clock(employee, action) {
    const key = `${employee.id}:${action}:${date}:${attendance.find((row) => sameId(row.employeeId, employee.id))?.breakMinutes || 0}`;
    if (!commandIds.current.has(key)) commandIds.current.set(key, requestId());
    try {
      await writer.run(
        "/api/team/attendance",
        {
          outletId,
          employeeId: employee.id,
          action,
          commandId: commandIds.current.get(key),
        },
        "POST",
        "Attendance updated.",
      );
      commandIds.current.delete(key);
    } catch {}
  }
  const departments = [...new Set(employees.map(employee => employee.department).filter(Boolean))].sort();
  const rows = employees.filter((employee) => (!department || department === employee.department) &&
    `${employee.name} ${employee.department} ${employee.jobTitle}`
      .toLowerCase()
      .includes(filter.toLowerCase()),
  );
  if (!viewTeam || selfOnly) return <MyAttendanceView data={data} api={api} onNotice={onNotice} resource={resource} range={range} setRange={setRange} initialTab={initialTab} />;
  const selectedEmployee = employees.some(employee => sameId(employee.id, employeeId)) ? employeeId : "";
  const visibleEmployees = rows.filter(employee => !selectedEmployee || sameId(employee.id, selectedEmployee));
  const employeeById = new Map(visibleEmployees.map(employee => [String(employee.id), employee]));
  const attendanceRows = multipleDays
    ? attendance.flatMap(entry => {
        const employee = employeeById.get(String(entry.employeeId));
        return employee ? [{ ...employee, id: entry.id, entry }] : [];
      })
    : visibleEmployees.map(employee => ({ ...employee, entry: attendance.find(entry => sameId(entry.employeeId, employee.id)) }));
  const employeeColumn={label:"Employee",render:row=>employees.find(employee=>sameId(employee.id,row.employeeId))?.name || "—"};
  const reviewColumn=kind=>({label:"Actions",render:row=>write && row.status==="pending" &&
    <div className="op-row-actions">{["approved","rejected"].map(status=>
      <button key={status} className={status==="approved" ? "button secondary" : "button ghost"} disabled={writer.busy}
        onClick={()=>writer.run("/api/team/"+kind+"/"+row.id,{outletId,status},"PATCH","Request "+status+".").catch(()=>{})}>
        {status==="approved" ? "Approve" : "Reject"}
      </button>)}</div>});
  return (
    <Page
      title="Team & attendance"
      subtitle="Manage employee records, shifts, attendance and leave. Create sign-in accounts in Staff Users."
      icon={Users}
      resource={resource}
      actions={
        write && (
          <button
            className="button primary"
            onClick={() => setDialog({ type: "employee" })}
          >
            <UserPlus size={16} />
            Add employee
          </button>
        )
      }
    >
      <Metrics
        items={[
          [
            "Active employees",
            employees.filter((row) => row.active).length,
            "At this outlet",
            Users,
          ],
          [
            multipleDays ? "Attendance entries" : "Clocked in",
            multipleDays ? attendance.length : attendance.filter(row => row.clockIn && !row.clockOut).length,
            multipleDays ? "Recorded shifts in the selected dates" : `On ${date}`,
            LogIn,
          ],
          [
            "On leave",
            leaves.filter(
              (row) =>
                row.status === "approved" && row.from <= endDate && row.to >= date,
            ).length,
            "Approved leave in the selected dates",
            CalendarDays,
          ],
          [
            "Monthly salary records",
            money(
              employees
                .filter((row) => row.active)
                .reduce(
                  (sum, row) => sum + Number(row.monthlySalaryPaise || 0),
                  0,
                ),
            ),
            "Recorded amounts · not payroll filing",
            Building2,
          ],
        ]}
      />
      <div className="team-sections-toolbar">
      <Tabs
        tabs={[
          ["attendance", "Attendance"],
          ["employees", "Employees", employees.length],
          ["shifts", "Shifts", shifts.length],
          ["leaves", "Leave requests", leaves.length],
          ["corrections", "Attendance requests", corrections.length],
          ["punches","Punch register"],
          ["holidays","Holidays"],
        ]}
        value={tab}
        onChange={value=>{setTab(value);setRequestFilter("all");}}
      />
        {tab === "attendance" && <select className="team-employee-filter" aria-label="Filter by employee" value={selectedEmployee}
          onChange={event => setEmployeeId(event.target.value)}>
          <option value="">All employees</option>
          {employees.map(employee => <option key={employee.id} value={employee.id}>
            {employee.name}{employee.department ? " · " + employee.department : ""}
          </option>)}
        </select>}
      </div>
      <section className="op-section panel">
        <header className={tab === "attendance" ? "op-section-header attendance-section-header" : "op-section-header"}>
          <div>
            <h2>
              {tab === "attendance"
                ? (multipleDays ? "Attendance history" : "Daily attendance")
                : tab === "employees"
                  ? "Employee directory"
                  : tab === "shifts"
                    ? "Shift definitions"
                    : tab==="leaves" ? "Leave requests" : tab==="punches" ? "Punch register" : tab==="holidays" ? "Holidays" : "Attendance requests"}
            </h2>
            <p>Saved staff records for {data.outlet.name}.</p>
          </div>
          <div className={tab === "attendance" ? "attendance-filters" : "op-inline-actions"}>
            {departments.length > 1 && ["attendance","employees"].includes(tab) &&
              <select aria-label="Filter by department" value={department} onChange={event => setDepartment(event.target.value)}>
                <option value="">All departments</option>
                {departments.map(name => <option key={name}>{name}</option>)}
              </select>}
            {["attendance", "employees"].includes(tab) && (
              <label className="op-search search-control">
                <Search size={16} />
                <input
                  placeholder="Find an employee"
                  aria-label="Find employee"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                />
              </label>
            )}
            {tab === "attendance" && (
              <DateRangePicker
                range={range}
                setRange={setRange}
                preset={preset}
                setPreset={setPreset}
                triggerLabel="Choose attendance date range"
                dialogLabel="Select attendance dates"
              />
            )}
            {["leaves","corrections"].includes(tab) && <RequestStatusFilter value={requestFilter} onChange={setRequestFilter} kind={tab==="leaves" ? "Leave" : "Requests"}/>}
            {tab === "holidays" && write && <button className="button secondary" onClick={()=>setDialog({type:"holiday"})}>Add holiday</button>}
            {tab === "shifts" && write && <button className="button secondary" onClick={()=>setDialog({type:"work-schedule"})}>Set working hours</button>}
            {tab === "shifts" && write && (
              <button
                className="button secondary"
                onClick={() => setDialog({ type: "shift" })}
              >
                <Plus size={15} />
                Add shift
              </button>
            )}
            {tab === "leaves" && write && (
              <button
                className="button secondary"
                onClick={() => setDialog({ type: "leave" })}
              >
                <Plus size={15} />
                Request leave
              </button>
            )}
          </div>
        </header>
        {tab==="shifts" && <p className="op-workspace-hint staff-work-schedule">{currentSchedule
          ? "Standard hours "+currentSchedule.startTime+"–"+currentSchedule.endTime+" · "+currentSchedule.days.map(day=>weekdayNames[day]).join(", ")
          : "Set standard working hours and days to distinguish absences from days off."}</p>}
        {tab==="attendance" && selectedEmployee && multipleDays && (Date.parse(endDate)-Date.parse(date))/86400000<62
          ? <AttendanceDays range={range} employee={employeeById.get(String(selectedEmployee))} attendance={attendance} leaves={leaves} schedules={schedules}/>
          : tab === "attendance" && (
          <Table
            rows={attendanceRows}
            columns={[
              {
                label: "Employee",
                render: (row) => (
                  <div className="op-person">
                    <span>
                      {row.name
                        .split(" ")
                        .map((value) => value[0])
                        .slice(0, 2)
                        .join("")}
                    </span>
                    <div>
                      <strong>{row.name}</strong>
                      <small>{row.department}</small>
                    </div>
                  </div>
                ),
              },
              ...(multipleDays ? [{ label: "Date", render: ({ entry }) =>
                <time dateTime={entry.date}>{entry.date.split("-").reverse().join("/")}</time> }] : []),
              { label: "Clock in", render: ({ entry }) => entry?.clockIn ? shortTime(entry.clockIn) : "—" },
              { label: "Clock out", render: ({ entry }) => entry?.clockOut ? shortTime(entry.clockOut) : "—" },
              { label: "Break", render: ({ entry }) => `${entry?.breakMinutes || 0} min` },
              { label: "Status", render: ({ entry }) => <Badge value={entry?.status || "not_clocked_in"} /> },
              ...(!multipleDays ? [{
                label: "Actions",
                render: (row) => {
                  const { entry } = row;
                  const onBreak = !!(
                      entry?.breakStartedAt ||
                      entry?.breakStart ||
                      ["on_break", "break"].includes(entry?.status)
                    );
                  return (
                    write && (
                      <div className="op-row-actions">
                        {!entry?.clockIn ? (
                          <button
                            className="button secondary"
                            disabled={
                              writer.busy || !row.active || date !== today()
                            }
                            onClick={() => clock(row, "in")}
                          >
                            <LogIn size={14} />
                            Clock in
                          </button>
                        ) : (
                          !entry.clockOut && (
                            <>
                              <button
                                className="button ghost"
                                disabled={writer.busy || date !== today()}
                                onClick={() =>
                                  clock(
                                    row,
                                    onBreak ? "break-end" : "break-start",
                                  )
                                }
                              >
                                {onBreak ? (
                                  <Play size={14} />
                                ) : (
                                  <Pause size={14} />
                                )}
                                {onBreak ? "End break" : "Break"}
                              </button>
                              <button
                                className="button secondary"
                                disabled={
                                  writer.busy || onBreak || date !== today()
                                }
                                onClick={() => clock(row, "out")}
                              >
                                <LogOut size={14} />
                                Clock out
                              </button>
                            </>
                          )
                        )}
                      </div>
                    )
                  );
                },
              }] : []),
            ]}
            empty={{
              icon: Users,
              title: employees.length ? "No matching attendance" : "Add your team",
              text: employees.length ? "Try different dates or an employee filter." : "Employee attendance will appear here.",
            }}
          />
        )}
        {tab === "employees" && (
          <Table
            rows={rows}
            columns={[
              { label: "Name", render: (row) => <strong>{row.name}</strong> },
              { label: "Department", key: "department" },
              { label: "Job title", key: "jobTitle" },
              {label: "Login account", render: row => row.userId ? (record.loginAccounts || []).find(account => sameId(account.id, row.userId))?.name || "Linked login" : "No login · managed manually"},
              {
                label: "Monthly salary",
                numeric: true,
                render: (row) => money(row.monthlySalaryPaise),
              },
              {
                label: "Status",
                render: (row) => (
                  <Badge value={row.active ? "active" : "inactive"} />
                ),
              },
              {
                label: "Actions",
                render: (row) =>
                  write && (
                    <button
                      className="button ghost"
                      onClick={() =>
                        setDialog({ type: "employee", employee: row })
                      }
                    >
                      <Pencil size={15} />
                      Edit
                    </button>
                  ),
              },
            ]}
            empty={{
              icon: Users,
              title: "No employees yet",
              text: "Create a staff directory for this outlet.",
            }}
          />
        )}
        {tab === "shifts" && (
          <Table
            rows={shifts}
            columns={[
              { label: "Shift", render: (row) => <strong>{row.name}</strong> },
              { label: "Start", key: "startTime" },
              { label: "End", key: "endTime" },
            ]}
            empty={{
              icon: Clock3,
              title: "Define your shifts",
              text: "Save the service windows used by your team.",
            }}
          />
        )}
        {tab==="holidays" && <Table rows={holidays} columns={[
          {label:"Date",key:"date"},{label:"Holiday",key:"name"},
          ...(write ? [{label:"Actions",render:row=><div className="op-row-actions">
            <button className="button secondary" onClick={()=>setDialog({type:"holiday",row})}>Edit</button>
          </div>}] : []),
        ]} empty={{title:"No holidays scheduled",text:"Add outlet holidays to display them on staff calendars."}}/>}
        {tab==="punches" && <AttendancePunchRegister {...{api,outletId,employees,onNotice}} canWrite={write}/>}
        {tab==="leaves" && <Table rows={filterRequests(leaves,requestFilter)}
          columns={[employeeColumn,...leaveColumns,reviewColumn("leaves")]}
          empty={{title:"No matching leave requests",text:"New leave requests and decisions appear here."}}/>}
        {tab==="corrections" && <Table rows={filterRequests(corrections,requestFilter)}
          columns={[employeeColumn,...correctionColumns,reviewColumn("corrections")]}
          empty={{title:"No matching attendance requests",text:"Missed punch requests and decisions appear here."}}/>}
      </section>
      <p className="op-footnote">
        Attendance is recorded manually. Biometric devices and statutory payroll
        filing are not connected.
      </p>
      <ErrorBox error={writer.error} />
      {dialog?.type === "employee" && (
        <FormModal
          title={dialog.employee ? "Edit employee" : "Add employee"}
          onClose={close}
          initial={{
            name: "",
            department: "",
            jobTitle: "",
            salary: "0",
            active: true,
            ...dialog.employee,
            userId: dialog.employee?.userId || "",
            salary: Number(dialog.employee?.monthlySalaryPaise || 0) / 100,
          }}
          fields={[
            { name: "name", label: "Employee name", required: true },
            { name: "department", label: "Department", required: true },
            { name: "jobTitle", label: "Job title", required: true },
            ...(linkLogins ? [{name: "userId", label: "Login account", type: "select", noPlaceholder: true, full: true,
              hint: "Link the employee to their app account to enable their own clock-in and clock-out. No login leaves attendance managed by a supervisor.",
              options: [{value: "", label: "No login — managed manually"}, ...(record.loginAccounts || []).filter(account => !account.employeeId || sameId(account.employeeId, dialog.employee?.id)).map(account => ({value: account.id, label: `${account.name} · ${account.username||account.email||"Account"} (${account.role})`}))],
            }] : []),
            {
              name: "salary",
              label: "Monthly salary (₹)",
              type: "number",
              min: 0,
              step: ".01",
              required: true,
            },
            { name: "active", label: "Active employee", type: "checkbox" },
          ]}
          onSave={(form) =>
            writer.run(
              dialog.employee
                ? `/api/team/employees/${dialog.employee.id}`
                : "/api/team/employees",
              {
                outletId,
                name: form.name,
                department: form.department,
                jobTitle: form.jobTitle,
                monthlySalaryPaise: paise(form.salary),
                active: form.active,
                ...(linkLogins ? {userId: form.userId || null} : {}),
              },
              dialog.employee ? "PATCH" : "POST",
              "Employee record saved.",
            )
          }
        />
      )}
      {dialog?.type === "shift" && (
        <FormModal
          title="Add shift"
          onClose={close}
          initial={{ name: "", startTime: "09:00", endTime: "18:00" }}
          fields={[
            { name: "name", label: "Shift name", required: true, full: true },
            {
              name: "startTime",
              label: "Start time",
              type: "time",
              required: true,
            },
            {
              name: "endTime",
              label: "End time",
              type: "time",
              required: true,
            },
          ]}
          onSave={(form) =>
            writer.run(
              "/api/team/shifts",
              { outletId, ...form },
              "POST",
              "Shift created.",
            )
          }
        />
      )}
      {dialog?.type==="holiday" && <FormModal title={dialog.row ? "Edit holiday" : "Add holiday"} onClose={close}
        initial={dialog.row || {date:today(),name:""}} fields={[
          {name:"date",label:"Date",type:"date",required:true},
          {name:"name",label:"Holiday name",required:true,maxLength:100},
        ]} onSave={form=>writer.run("/api/team/holidays",{outletId,...form},"POST","Holiday saved.")}/>}
      {dialog?.type==="leave" && <LeaveOrCorrectionModal employees={employees.filter(row=>row.active)} {...{schedules,holidays}}
        onClose={close} onSave={form=>writer.run("/api/team/leaves",{outletId,...form},"POST","Leave request submitted.")}/>}
      {dialog?.type==="work-schedule" && <WorkingScheduleModal schedules={schedules} onClose={close}
        onSave={form=>writer.run("/api/team/schedule",{outletId,...form},"POST","Working hours saved.")}/>}
    </Page>
  );
}

export function TasksView({ data, api, onNotice }) {
  const outletId = data.outlet.id,
    resource = useResource(
      api,
      `/api/tasks?outletId=${encodeURIComponent(outletId)}`,
    ),
    writer = useWriter(api, resource.reload, onNotice);
  const [tab, setTab] = useState("board"),
    [dialog, setDialog] = useState(null),
    [filter, setFilter] = useState("all");
  const record = resource.record || {},
    tasks = record.tasks || [],
    employees = record.employees || [],
    departments = record.departments || [
      ...new Set(tasks.map((row) => row.department)),
    ];
  const verify = ["owner", "manager"].includes(data.user.role),
    write = permitted(data.user, "tasks", true) && (verify || record.capabilities?.workOwnTasks === true),
    close = useCallback(() => setDialog(null), []);
  const visible = tasks.filter(
      (task) => filter === "all" || task.department === filter,
    ),
    complete = tasks.filter((task) =>
      ["done", "verified"].includes(task.status),
    ).length;
  const progress = (rows) =>
    rows.length
      ? Math.round(
          (rows.filter((row) => ["done", "verified"].includes(row.status))
            .length /
            rows.length) *
            100,
        )
      : 0;
  const action = async (task, status) => {
    try {
      await writer.run(
        `/api/tasks/${task.id}`,
        { outletId, status },
        "PATCH",
        "Task progress updated.",
      );
    } catch {}
  };
  return (
    <Page
      title="Tasks & issues"
      subtitle="Assign work, follow progress and verify the details that keep service running."
      icon={ListChecks}
      resource={resource}
      actions={
        write && verify && (
          <button className="button primary" onClick={() => setDialog({})}>
            <Plus size={16} />
            Create task
          </button>
        )
      }
    >
      <Metrics
        items={[
          [
            "Total assignments",
            tasks.length,
            `${tasks.filter((row) => row.kind === "issue").length} recorded issues`,
            ClipboardList,
          ],
          [
            "In progress",
            tasks.filter((row) => row.status === "in_progress").length,
            "Work currently underway",
            Clock3,
          ],
          [
            "Completed",
            complete,
            `${tasks.filter((row) => row.status === "verified").length} supervisor verified`,
            CheckCircle2,
          ],
          [
            "Completion",
            `${progress(tasks)}%`,
            "Completed and verified assignments",
            ListChecks,
          ],
        ]}
      />
      <div className="op-control-row">
        <Tabs
          tabs={[
            ["board", "Task board"],
            ["employees", "Employee progress"],
            ["departments", "Department progress"],
          ]}
          value={tab}
          onChange={setTab}
        />
        <label className="op-select-inline">
          Department
          <select
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          >
            <option value="all">All departments</option>
            {departments.map((value) => (
              <option
                key={typeof value === "string" ? value : value.name}
                value={typeof value === "string" ? value : value.name}
              >
                {typeof value === "string" ? value : value.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {tab === "board" && (
        <div className="op-task-board">
          {[
            ["assigned", "Assigned"],
            ["in_progress", "In progress"],
            ["done", "Completed"],
            ["verified", "Verified"],
          ].map(([status, label]) => (
            <section className={`op-task-column ${status}`} key={status}>
              <header>
                <h2>{label}</h2>
                <span>
                  {visible.filter((task) => task.status === status).length}
                </span>
              </header>
              {visible
                .filter((task) => task.status === status)
                .map((task) => (
                  <article className="op-task-card" key={task.id}>
                    <div className="op-task-card-tags">
                      <Badge value={task.kind} />
                      <span>{task.department}</span>
                      {write && verify && (
                        <button
                          className="icon-button"
                          aria-label={`Edit ${task.title}`}
                          onClick={() => setDialog(task)}
                        >
                          <Pencil size={14} />
                        </button>
                      )}
                    </div>
                    <h3>{task.title}</h3>
                    <p>{task.description || "No additional notes."}</p>
                    <div className="op-task-assignee">
                      <span>
                        {task.assigneeName ||
                          employees.find((employee) =>
                            sameId(employee.id, task.assigneeId),
                          )?.name ||
                          "Unassigned"}
                      </span>
                      <small
                        className={
                          task.dueAt &&
                          new Date(task.dueAt) < new Date() &&
                          !["done", "verified"].includes(task.status)
                            ? "op-warning-text"
                            : ""
                        }
                      >
                        {task.dueAt ? dateTime(task.dueAt) : "No due date"}
                      </small>
                    </div>
                    {write && status !== "verified" && (
                      <button
                        className="button secondary"
                        disabled={writer.busy || (status === "done" && !verify)}
                        onClick={() =>
                          action(
                            task,
                            status === "assigned"
                              ? "in_progress"
                              : status === "in_progress"
                                ? "done"
                                : "verified",
                          )
                        }
                      >
                        {status === "assigned"
                          ? "Start task"
                          : status === "in_progress"
                            ? "Mark complete"
                            : verify
                              ? "Verify completion"
                              : "Awaiting supervisor"}
                        <ArrowRight size={14} />
                      </button>
                    )}
                  </article>
                ))}
              {!visible.some((task) => task.status === status) && (
                <div className="op-task-empty">
                  No {label.toLowerCase()} tasks
                </div>
              )}
            </section>
          ))}
        </div>
      )}
      {tab === "employees" && (
        <section className="panel">
          <Table
            rows={employees}
            columns={[
              {
                label: "Employee",
                render: (row) => <strong>{row.name}</strong>,
              },
              {
                label: "Assigned",
                render: (row) =>
                  visible.filter((task) => sameId(task.assigneeId, row.id))
                    .length,
              },
              {
                label: "Completed",
                render: (row) =>
                  visible.filter(
                    (task) =>
                      sameId(task.assigneeId, row.id) &&
                      ["done", "verified"].includes(task.status),
                  ).length,
              },
              {
                label: "Progress",
                render: (row) => {
                  const value = progress(
                    visible.filter((task) => sameId(task.assigneeId, row.id)),
                  );
                  return (
                    <div className="op-progress">
                      <span>
                        <i style={{ width: `${value}%` }} />
                      </span>
                      <b>{value}%</b>
                    </div>
                  );
                },
              },
            ]}
            empty={{
              icon: Users,
              title: "No employees to report",
              text: "Add employees in Team before assigning work.",
            }}
          />
        </section>
      )}
      {tab === "departments" && (
        <section className="panel">
          <Table
            rows={[...new Set(visible.map((task) => task.department))].map(
              (name) => ({ id: name, name }),
            )}
            columns={[
              {
                label: "Department",
                render: (row) => <strong>{row.name}</strong>,
              },
              {
                label: "Assignments",
                render: (row) =>
                  visible.filter((task) => task.department === row.name).length,
              },
              {
                label: "Open issues",
                render: (row) =>
                  visible.filter(
                    (task) =>
                      task.department === row.name &&
                      task.kind === "issue" &&
                      !["done", "verified"].includes(task.status),
                  ).length,
              },
              {
                label: "Progress",
                render: (row) => {
                  const value = progress(
                    visible.filter((task) => task.department === row.name),
                  );
                  return (
                    <div className="op-progress">
                      <span>
                        <i style={{ width: `${value}%` }} />
                      </span>
                      <b>{value}%</b>
                    </div>
                  );
                },
              },
            ]}
            empty={{
              icon: Building2,
              title: "No departmental work yet",
              text: "Create assignments with a department to see progress.",
            }}
          />
        </section>
      )}
      <ErrorBox error={writer.error} />
      {dialog && (
        <FormModal
          title={dialog.id ? "Edit assignment" : "Create task or issue"}
          onClose={close}
          initial={{
            title: "",
            description: "",
            kind: "task",
            department: "",
            assigneeId: "",
            dueAt: datetimeValue(Date.now() + 86400000),
            ...dialog,
            dueAt: dialog.dueAt
              ? datetimeValue(dialog.dueAt)
              : datetimeValue(Date.now() + 86400000),
          }}
          fields={[
            { name: "title", label: "Title", required: true, full: true },
            {
              name: "kind",
              label: "Type",
              type: "select",
              noPlaceholder: true,
              options: ["task", "issue"],
            },
            { name: "department", label: "Department", required: true },
            {
              name: "assigneeId",
              label: "Assign employee",
              type: "select",
              options: employees.map((employee) => ({
                value: employee.id,
                label: employee.name,
              })),
            },
            { name: "dueAt", label: "Due date & time", type: "datetime-local" },
            {
              name: "description",
              label: "Instructions / issue details",
              type: "textarea",
              full: true,
            },
          ]}
          onSave={(form) =>
            writer.run(
              dialog.id ? `/api/tasks/${dialog.id}` : "/api/tasks",
              {
                outletId,
                ...form,
                assigneeId: form.assigneeId || null,
                dueAt: form.dueAt ? new Date(form.dueAt).toISOString() : null,
              },
              dialog.id ? "PATCH" : "POST",
              "Assignment saved.",
            )
          }
        />
      )}
    </Page>
  );
}

const DEFAULT_MODULES = [
  "billing",
  "order_delete",
  "kitchen",
  "tables",
  "menu",
  "inventory",
  "purchases",
  "discounts",
  "reports",
  "expenses",
  "staff",
  "attendance",
  "tasks",
  "head_office",
  "integrations",
  "settings",
];
const modulePages = {
  billing:'Point of sale, Orders and Operations console', inventory:'Inventory, recipes and Cooking',
  reports:'Dashboard, Reports & tax', tasks:'Tickets, projects and daily routines',
  attendance:'My attendance and team attendance', staff:'Staff Users and employee logins',
  expenses:'Finance, invoices and expenses', settings:'Restaurant settings',
};
function parseMaterialCSV(text) {
  const rows = [];
  let row = [],
    value = "",
    quoted = false;
  for (let index = 0; index <= text.length; index++) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        value += '"';
        index++;
      } else quoted = !quoted;
    } else if (
      (char === "," || char === "\n" || char === undefined) &&
      !quoted
    ) {
      row.push(value.trim());
      value = "";
      if (char !== ",") {
        if (row.some((cell) => cell.length)) rows.push(row);
        row = [];
      }
    } else if (char !== "\r" || quoted) value += char || "";
  }
  if (quoted) throw new Error("CSV contains an unclosed quoted field.");
  if (rows.length < 2)
    throw new Error("Include a header and at least one material row.");
  const headers = rows.shift().map((cell) =>
    cell
      .replace(/^\uFEFF/, "")
      .toLowerCase()
      .replaceAll(" ", "_"),
  );
  if (!headers.includes("name") || !headers.includes("unit"))
    throw new Error(
      "CSV needs name and unit columns. Use the downloadable template.",
    );
  if (rows.length > 200)
    throw new Error("Import a maximum of 200 materials per file.");
  return rows.map((cells, index) => {
    const record = Object.fromEntries(
      headers.map((header, at) => [header, cells[at] || ""]),
    );
    const name = record.name,
      unit = record.unit,
      opening = Number(record.opening || 0),
      minimum = Number(record.minimum || 0),
      unitCost = Number(record.unit_cost || 0);
    if (
      !name ||
      !unit ||
      [opening, minimum, unitCost].some(
        (number) => !Number.isFinite(number) || number < 0,
      )
    )
      throw new Error(
        `Row ${index + 2}: provide name/unit and nonnegative numeric quantities and costs.`,
      );
    return {
      commandId: requestId(),
      name,
      unit,
      openingMilli: milli(opening),
      minimumMilli: milli(minimum),
      unitCostPaise: paise(unitCost),
      state: "ready",
      error: "",
    };
  });
}
function MaterialImportModal({ outletId, api, onClose, onDone }) {
  const [rows, setRows] = useState([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const close = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);
  async function load(file) {
    if (!file) return;
    setError("");
    try {
      if (file.size > 1024 * 1024)
        throw new Error("Choose a CSV smaller than 1 MB.");
      setRows(parseMaterialCSV(await file.text()));
    } catch (err) {
      setRows([]);
      setError(err.message);
    }
  }
  async function save() {
    setBusy(true);
    setError("");
    let succeeded = 0;
    const updated = rows.map((row) => ({ ...row }));
    for (let index = 0; index < updated.length; index++) {
      if (updated[index].state === "imported") continue;
      const { state, error: rowError, ...body } = updated[index];
      try {
        await api("/api/inventory/materials", {
          method: "POST",
          body: { outletId, ...body },
        });
        updated[index] = { ...updated[index], state: "imported", error: "" };
        succeeded++;
      } catch (err) {
        updated[index] = {
          ...updated[index],
          state: "failed",
          error: err.message,
        };
      }
      setRows(updated.map((row) => ({ ...row })));
    }
    await onDone(succeeded);
    setBusy(false);
    if (updated.some((row) => row.state === "failed"))
      setError(
        "Some rows were not imported. Review their messages and retry failed rows after resolving the cause.",
      );
  }
  const remaining = rows.filter((row) => row.state !== "imported").length;
  return (
    <Modal
      title="Import material CSV"
      wide
      onClose={close}
      footer={
        <>
          <span className="op-subtle">
            {rows.filter((row) => row.state === "imported").length} imported ·{" "}
            {remaining} remaining
          </span>
          <button className="button secondary" disabled={busy} onClick={close}>
            Close
          </button>
          <button
            className="button primary"
            disabled={busy || !remaining}
            onClick={save}
          >
            {busy ? <Spinner label="Importing…" /> : "Import remaining rows"}
          </button>
        </>
      }
    >
      <div className="op-import-intro">
        <p>
          Import material opening balances using columns{" "}
          <strong>name, unit, opening, minimum, unit_cost</strong>. Quantities
          use the material’s unit; costs are in rupees. Existing records are
          preserved.
        </p>
        <button
          className="button secondary"
          onClick={() =>
            downloadCSV("plateora-material-template.csv", [
              ["name", "unit", "opening", "minimum", "unit_cost"],
              ["Rice", "kg", "25", "5", "65"],
            ])
          }
        >
          <Download size={15} />
          Download template
        </button>
        <label className="field">
          Choose CSV file
          <input
            type="file"
            accept=".csv,text/csv"
            disabled={busy}
            onChange={(event) => load(event.target.files?.[0])}
          />
        </label>
      </div>
      <ErrorBox error={error} />
      {rows.length > 0 && (
        <Table
          rows={rows.map((row, index) => ({ id: index, ...row }))}
          columns={[
            { label: "Material", render: (row) => <strong>{row.name}</strong> },
            { label: "Unit", key: "unit" },
            {
              label: "Opening",
              numeric: true,
              render: (row) => qty(row.openingMilli),
            },
            {
              label: "Unit cost",
              numeric: true,
              render: (row) => money(row.unitCostPaise),
            },
            {
              label: "Result",
              render: (row) => (
                <div className="op-cell-title">
                  <Badge value={row.state} />
                  {row.error && <small>{row.error}</small>}
                </div>
              ),
            },
          ]}
        />
      )}
    </Modal>
  );
}
export function StaffView({ data, api, onNotice }) {
  const outletId = data.outlet.id,
    resource = useResource(
      api,
      `/api/staff?outletId=${encodeURIComponent(outletId)}`,
    ),
    writer = useWriter(api, resource.reload, onNotice);
  const [editing, setEditing] = useState(null),
    [search, setSearch] = useState("");
  const users = resource.record?.users || [],
    modules =
      resource.record?.modules ||
      DEFAULT_MODULES.map((id) => ({ id, label: id === 'order_delete' ? 'Delete orders' : id.replaceAll("_", " ") })),
    owner = data.user.role === "owner" || data.user.role === "manager" && permitted(data.user,"staff",true);
  const canSetUpAttendance = permitted(data.user, "attendance", true);
  const close = useCallback(() => setEditing(null), []);
  return (
    <Page
      title="Staff Users"
      subtitle="Create staff sign-ins and manage roles, outlet access and permissions. Use Team & attendance for employee records."
      icon={ShieldCheck}
      resource={resource}
      actions={
        owner && <>
          {canSetUpAttendance && <button className="button secondary"
            onClick={() => setEditing({role:"staff",attendanceOnly:true})}>Create attendance login</button>}
          <button className="button primary" onClick={() => setEditing({})}>
            <UserPlus size={16} /> Create user
          </button>
        </>
      }
    >
      <Metrics
        items={[
          [
            "Login accounts",
            users.length,
            "Restaurant application users",
            Users,
          ],
          [
            "Active",
            users.filter((user) => user.active !== false).length,
            "Accounts enabled for access",
            CheckCircle2,
          ],
          [
            "Roles",
            new Set(users.map((user) => user.role)).size,
            "Owner, manager and service roles",
            ShieldCheck,
          ],
          [
            "Permission modules",
            modules.length,
            "Read and write controlled separately",
            Layers,
          ],
        ]}
      />
      <section className="op-section panel">
        <header className="op-section-header">
          <div>
            <h2>Staff access</h2>
            <p>Owner accounts retain full administration rights.</p>
          </div>
          <label className="op-search search-control">
            <Search size={16} />
            <input
              aria-label="Search users"
              placeholder="Search name, username or email"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </header>
        <Table
          rows={users.filter((user) =>
            `${user.name} ${user.username} ${user.email} ${user.role}`
              .toLowerCase()
              .includes(search.toLowerCase()),
          )}
          columns={[
            {
              label: "User",
              render: (row) => (
                <div className="op-person">
                  <span>
                    {row.name
                      .split(" ")
                      .map((word) => word[0])
                      .slice(0, 2)
                      .join("")}
                  </span>
                  <div>
                    <strong>{row.name}</strong>
                    <small>{row.username}</small>{row.email&&<small>{row.email}</small>}
                  </div>
                </div>
              ),
            },
            { label: "Role", render: (row) => <Badge value={row.role} /> },
            {label: "Attendance profiles", render: row => row.employeeLinks?.length ? `${row.employeeLinks.length} linked` : "Not linked"},
            {
              label: "Outlet access",
              render: (row) =>
                (row.outletIds || [])
                  .map(
                    (id) =>
                      data.outlets.find((outlet) => sameId(outlet.id, id))
                        ?.name || id,
                  )
                  .join(", ") || "All authorized outlets",
            },
            {
              label: "Modules",
              render: (row) =>
                row.role === "owner"
                  ? "All modules"
                  : `${Object.values(row.permissions || {}).filter((permission) => permission.read).length} readable`,
            },
            {
              label: "Status",
              render: (row) => (
                <Badge value={row.active === false ? "inactive" : "active"} />
              ),
            },
            {
              label: "Actions",
              render: (row) =>
                owner && (
                  <div className="op-row-actions"><button
                    className="button ghost"
                    onClick={() => setEditing(row)}
                  >
                    <Pencil size={15} />
                    Edit rights
                  </button>
                  {canSetUpAttendance && (!row.employeeLinks?.length || (row.outletIds || []).some(id => !row.employeeLinks.some(link => sameId(link.outletId,id)))) && <button className="button secondary" disabled={row.active === false} onClick={() => setEditing({...row, setupAttendance: true})}>Set up attendance</button>}</div>
                ),
            },
          ]}
          empty={{
            icon: Users,
            title: "No matching users",
            text: "Create a login account or try another search.",
          }}
        />
      </section>
      <ErrorBox error={writer.error} />
      {editing && (
        <StaffModal
          user={editing}
          data={data}
          modules={modules}
          onClose={close}
          onSave={(body) =>
            writer.run(
              editing.id ? `/api/staff/${editing.id}` : "/api/staff",
              { outletId, ...body },
              editing.id ? "PATCH" : "POST",
              editing.attendanceOnly ? "Attendance login created." : "User access saved.",
            )
          }
        />
      )}
    </Page>
  );
}
function staffRolePermissions(role, modules) {
  const grants = ["owner", "manager"].includes(role) ? modules.map(module => module.id).filter(id => role === 'owner' || id !== 'order_delete')
    : role === "cashier" ? ["billing", "tables", "menu", "kitchen", "attendance", "tasks"]
    : role === "waiter" ? ["billing", "tables", "menu", "kitchen", "tasks", "attendance"]
    : role === "chef" ? ["kitchen", "menu", "tasks", "attendance"] : ["attendance"];
  return Object.fromEntries(modules.map(module => [module.id, {read: grants.includes(module.id), write: grants.includes(module.id) && (!["menu", "reports"].includes(module.id) || ["owner", "manager"].includes(role))}]));
}
function managedRolePermissions(role, modules, actor) {
  const defaults=staffRolePermissions(role,modules);
  if(actor.role!=="manager")return defaults;
  return Object.fromEntries(modules.map(module=>[module.id,{read:!!defaults[module.id]?.read&&!!actor.permissions?.[module.id]?.read,write:!!defaults[module.id]?.write&&!!actor.permissions?.[module.id]?.write}]));
}
const staffDepartment = role => role === "chef" ? "Kitchen" : ["cashier", "waiter"].includes(role) ? "Service" : ["owner", "manager"].includes(role) ? "Management" : "General";
function StaffModal({ user, data, modules, onSave, onClose }) {
  const attendanceOnly = !user.id && user.attendanceOnly === true;
  const canSetUpAttendance = permitted(data.user, "attendance", true);
  const [form, setForm] = useState({
      name: user.name || "",
      username: user.username || "",
      email: user.email || "",
      password: "",
      role: user.role || "cashier",
      active: user.active !== false,
      outletIds: user.outletIds || [data.outlet.id],
      setupAttendance: canSetUpAttendance && (!user.id || user.setupAttendance === true),
      employeeDepartment: staffDepartment(user.role || "cashier"),
      employeeJobTitle: user.role || "cashier",
      permissions: structuredClone(
        user.permissions || (attendanceOnly
          ? Object.fromEntries(modules.map(({id}) => [id,{read:id === "attendance",write:id === "attendance"}]))
          : managedRolePermissions(user.role || "cashier", modules, data.user)),
      ),
    }),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const close = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);
  const permission = (module, right, enabled) => {
    const current = form.permissions[module] || { read: false, write: false };
    setForm({
      ...form,
      permissions: {
        ...form.permissions,
        [module]: {
          ...current,
          [right]: enabled,
          ...(right === "write" && enabled ? { read: true } : {}),
          ...(right === "read" && !enabled ? { write: false } : {}),
        },
      },
    });
  };
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const {setupAttendance, employeeDepartment, employeeJobTitle, ...body} = form;
      if (setupAttendance) body.employeeSetup = {mode: "new", department: employeeDepartment, jobTitle: employeeJobTitle};
      if (!body.password) delete body.password;
      await onSave(body);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={attendanceOnly ? "Create attendance login" : user.id ? "Edit user rights" : "Create staff login"}
      description={attendanceOnly ? "Give a staff member access to their own attendance. An employee profile is created for each selected outlet." : undefined}
      wide
      onClose={close}
      footer={
        <>
          <button className="button secondary" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            className="button primary"
            form="staff-form"
            type="submit"
            disabled={busy}
          >
            {busy ? <Spinner label="Saving…" /> : attendanceOnly ? "Create attendance login" : "Save user rights"}
          </button>
        </>
      }
    >
      <form id="staff-form" onSubmit={save}>
        <div className="op-form-grid">
          <label className="field">
            Full name
            <input
              required
              maxLength={100}
              disabled={busy}
              value={form.name}
              onChange={(event) =>
                setForm({ ...form, name: event.target.value })
              }
            />
          </label>
          <label className="field">
            Username
            <input
              required
              aria-label="Username"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              minLength={3}
              maxLength={64}
              disabled={busy}
              value={form.username}
              onChange={event=>setForm({...form,username:event.target.value})}
            />
            <small>Unique login name, for example shop.cashier1.</small>
          </label>
          <label className="field">
            Email address (optional)
            <input
              aria-label="Email address"
              type="email"
              disabled={busy}
              value={form.email}
              onChange={(event) =>
                setForm({ ...form, email: event.target.value })
              }
            />
          </label>
          <label className="field">
            {user.id ? "New password (optional)" : "Password"}
            <input
              type="password"
              autoComplete="new-password"
              required={!user.id}
              minLength={8}
              disabled={busy}
              value={form.password}
              onChange={(event) =>
                setForm({ ...form, password: event.target.value })
              }
            />
          </label>
          {!attendanceOnly && <label className="field">
            Role
            <select
              value={form.role}
              disabled={busy || sameId(user.id, data.user.id)}
              onChange={(event) =>
                setForm({ ...form, role: event.target.value, ...(!user.id ? {permissions: managedRolePermissions(event.target.value, modules, data.user), employeeDepartment: staffDepartment(event.target.value), employeeJobTitle: event.target.value} : {}) })
              }
            >
              {[...(data.user.role === "owner" ? ["owner", "manager"] : []), "cashier", "waiter", "chef", "staff"].map((role) => (
                <option key={role}>{role}</option>
              ))}
            </select>
          </label>}
        </div>
        {canSetUpAttendance && <div className="op-self-notice">
          {!attendanceOnly && <>
            <label className="op-checkbox"><input aria-label="Create attendance profiles" type="checkbox" checked={form.setupAttendance} disabled={busy || !form.active} onChange={event => setForm({...form, setupAttendance: event.target.checked})} />Create attendance profiles</label>
            <p>Creates a profile linked to this login in each missing assigned outlet. Existing links and attendance history stay intact. To reuse an existing employee record, link it in Team & attendance instead.</p>
          </>}
          {form.setupAttendance && <div className="op-form-grid">
            <label className="field">Employee department<input aria-label="Employee department" value={form.employeeDepartment} required maxLength={100} disabled={busy} onChange={event => setForm({...form,employeeDepartment:event.target.value})} /></label>
            <label className="field">Employee job title<input aria-label="Employee job title" value={form.employeeJobTitle} required maxLength={100} disabled={busy} onChange={event => setForm({...form,employeeJobTitle:event.target.value})} /></label>
          </div>}
        </div>}
        <fieldset className="op-outlet-access">
          <legend>Outlet access</legend>
          {data.outlets.map((outlet) => (
            <label key={outlet.id}>
              <input
                type="checkbox"
                disabled={busy}
                checked={form.outletIds.some((id) => sameId(id, outlet.id))}
                onChange={(event) =>
                  setForm({
                    ...form,
                    outletIds: event.target.checked
                      ? [...form.outletIds, outlet.id]
                      : form.outletIds.filter((id) => !sameId(id, outlet.id)),
                  })
                }
              />
              {outlet.name}
            </label>
          ))}
        </fieldset>
        {!attendanceOnly && <>
          <label className="op-checkbox op-active-checkbox">
            <input
              type="checkbox"
              checked={form.active}
              disabled={busy || sameId(user.id, data.user.id)}
              onChange={(event) =>
                setForm({ ...form, active: event.target.checked, ...(!event.target.checked ? {setupAttendance: false} : {}) })
              }
            />
            Account is active
          </label>
          <p className="op-workspace-hint">Team & attendance gives chefs, waiters and cashiers access to their own linked attendance only. Employee and team management requires an owner or manager. The owner links login accounts in the employee directory.</p>
          <div className="op-permissions">
            <div className="op-permission-heading">
              <h3>Module permissions</h3>
              <span>Read</span>
              <span>Write</span>
            </div>
            {modules.filter(module => ['owner','manager'].includes(form.role) || !BUSINESS_ONLY_MODULES.includes(module.id)).map((module) => (
              <div className="op-permission-row" key={module.id}>
                <label>{module.label}{modulePages[module.id] && <small> · {modulePages[module.id]}</small>}{!hasPlanFeature(data.user,module.id) && <small> · Standard licence required</small>}</label>
                <label>
                  <input
                    aria-label={`${module.label} read permission`}
                    type="checkbox"
                    checked={
                      hasPlanFeature(data.user,module.id) && (form.role === "owner" || !!form.permissions[module.id]?.read)
                    }
                    disabled={busy || !hasPlanFeature(data.user,module.id) || form.role === "owner" || data.user.role === "manager" && !data.user.permissions?.[module.id]?.read}
                    onChange={(event) =>
                      permission(module.id, "read", event.target.checked)
                    }
                  />
                </label>
                <label>
                  <input
                    aria-label={`${module.label} write permission`}
                    type="checkbox"
                    checked={
                      hasPlanFeature(data.user,module.id) && (form.role === "owner" ||
                      !!form.permissions[module.id]?.write)
                    }
                    disabled={busy || !hasPlanFeature(data.user,module.id) || form.role === "owner" || data.user.role === "manager" && !data.user.permissions?.[module.id]?.write}
                    onChange={(event) =>
                      permission(module.id, "write", event.target.checked)
                    }
                  />
                </label>
              </div>
            ))}
          </div>
        </>}
        <ErrorBox error={error} />
      </form>
    </Modal>
  );
}
