import AdaptiveActions from "./AdaptiveActions.jsx";
import React, { useRef, useState } from "react";
import {
  ShoppingBag,
  Truck,
  ChefHat,
  LayoutGrid,
  Radio,
  Printer,
  Utensils,
  Wallet,
  ListChecks,
  BookOpen,
  ToggleRight,
  Receipt,
  Users,
  ArrowUpRight,
  Plus,
  ArrowDownToLine,
} from "lucide-react";
import { Modal } from "./ui.jsx";
import { money, downloadCsv } from "./business-data.js";
import { hasPlanFeature } from "../server/plan-features.mjs";
import {
  useWorkspace,
  WorkspaceState,
  Panel,
  Metric,
  Empty,
} from "./WorkspaceKit.jsx";
const paise = (v) => Math.round(Number(v) * 100);
export default function OperationsConsole({
  data,
  api,
  onNavigate,
  onOpenOrder,
  onPrint,
  onNotice,
}) {
  const remote = useWorkspace(
      api,
      `/api/operations?outletId=${encodeURIComponent(data.outlet.id)}`,
    ),
    [tab, setTab] = useState("live"),
    [dialog, setDialog] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    ids = useRef(new Map()),
    record = remote.value,
    session = record?.session;
  const open = data.orders.filter((o) => o.status === "open"),
    due = open.filter((o) => o.paymentStatus !== "paid"),
    held = open.filter((o) =>
      record?.details.some((d) => d.id === o.id && d.held),
    );
  const allowed = (module) =>
      data.user.permissions?.[module]?.read &&
      hasPlanFeature(data.user, module),
    write = data.user.permissions?.billing?.write;
  async function save(path, body) {
    if (busy) return;
    setBusy(true);
    setError("");
    const payload = { outletId: data.outlet.id, ...body },
      key = path + JSON.stringify(payload);
    if (!ids.current.has(key)) ids.current.set(key, crypto.randomUUID());
    try {
      const result = await api(path, {
        method: "POST",
        body: { ...payload, commandId: ids.current.get(key) },
      });
      ids.current.delete(key);
      remote.refresh();
      return result;
    } catch (e) {
      setError(e.message);
      throw e;
    } finally {
      setBusy(false);
    }
  }
  const shortcuts = [
    ["Orders", ShoppingBag, "orders", "billing"],
    ["Online orders", Truck, "delivery", "integrations"],
    ["Kitchen tickets", ChefHat, "kitchen", "kitchen"],
    ["Billing screen", LayoutGrid, "pos", "billing"],
    ["Floor & tables", Utensils, "tables", "tables"],
    ["Menu & item availability", ToggleRight, "menu", "menu"],
    ["Finance & expenses", Wallet, "finance", "expenses"],
    ["Reports & taxes", Receipt, "reports", "reports"],
    ["Team & delivery staff", Users, "team", "attendance"],
    ["Tasks & checklists", ListChecks, "tasks", "tasks"],
  ];
  return (
    <section className="wx-page wx-operations">
      <div className="wx-page-heading">
        <div>
          <span className="wx-eyebrow">A WELL-RUN SERVICE</span>
          <h1>Operations console</h1>
          <p>
            One place to open the counter, follow orders and close your day.
          </p>
        </div>
        <span className="wx-tag">{data.outlet.name}</span>
      </div>
      <WorkspaceState remote={remote} />
      {record && (
        <>
          <div className="wx-metrics">
            <Metric
              label="Live orders"
              value={open.length}
              detail="Open bills on this outlet"
              icon={Radio}
            />
            <Metric
              label="Unpaid bills"
              value={due.length}
              detail={
                money(due.reduce((s, o) => s + o.totalPaise, 0)) +
                " billed · not settled"
              }
              icon={Wallet}
              tone="amber"
            />
            <Metric
              label="Held at counter"
              value={held.length}
              detail="A counter hold does not cancel kitchen work"
              icon={ShoppingBag}
              tone="green"
            />
          </div>
          <Panel
            title="Orders & restaurant tools"
            subtitle="Shortcuts follow your role permissions and licence"
          >
            <div className="wx-launch-grid">
              {shortcuts
                .filter(([, , , module]) => allowed(module))
                .map(([label, Icon, view]) => (
                  <button
                    className="wx-launch-tile"
                    key={label}
                    onClick={() => onNavigate(view)}
                  >
                    <Icon size={23} />
                    <span>{label}</span>
                    <ArrowUpRight size={15} />
                  </button>
                ))}
              <button className="wx-launch-tile" onClick={() => setTab("due")}>
                <Wallet size={23} />
                <span>Due payments</span>
                <ArrowUpRight size={15} />
              </button>
              <button
                className="wx-launch-tile"
                onClick={() => setTab("print")}
              >
                <Printer size={23} />
                <span>Bill / KOT print</span>
                <ArrowUpRight size={15} />
              </button>
              <button className="wx-launch-tile" onClick={() => setTab("live")}>
                <Radio size={23} />
                <span>Live view & service labels</span>
                <ArrowUpRight size={15} />
              </button>
            </div>
          </Panel>
          <AdaptiveActions className="adaptive-nav wx-tabs" role="group" aria-label="Operations view" moreLabel="More operations views">
            {[
              ["live", "Live view"],
              ["due", "Due payments"],
              ["held", "Held bills"],
              ["print", "Print bills & KOTs"],
              ["cash", "Cash flow & day end"],
              ["history", "Day-end history"],
              ["currency", "Currency calculator"],
            ]
              .filter(
                ([v]) => !["cash", "history"].includes(v) || record.cashAllowed,
              )
              .map(([v, l]) => (
                <button
                  key={v}
                  className={tab === v ? "active" : ""}
                  aria-pressed={tab === v}
                  onClick={() => setTab(v)}
                >
                  {l}
                </button>
              ))}
          </AdaptiveActions>
          {["live", "due", "held", "print"].includes(tab) && (
            <Panel
              title={
                {
                  live: "Live orders",
                  due: "Due payments",
                  held: "Held bills",
                  print: "Bill & kitchen print",
                }[tab]
              }
              subtitle={
                tab === "live"
                  ? "Custom service labels supplement the kitchen and payment states."
                  : ""
              }
              action={
                ["owner", "manager"].includes(data.user.role) &&
                write && (
                  <button
                    className="text-button"
                    onClick={() => setDialog({ type: "label" })}
                  >
                    <Plus size={13} />
                    Service label
                  </button>
                )
              }
            >
              <div className="wx-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Order</th>
                      <th>Service</th>
                      <th>Kitchen</th>
                      <th>Payment</th>
                      <th>Amount</th>
                      <th>Service label</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(tab === "due"
                      ? due
                      : tab === "held"
                        ? held
                        : tab === "print"
                          ? data.orders
                          : open
                    )
                      .filter((o) => o.status !== "cancelled")
                      .map((order) => {
                        const details = record.details.find(
                          (d) => d.id === order.id,
                        );
                        return (
                          <tr key={order.id}>
                            <td>
                              <strong>{order.number}</strong>
                              <br />
                              {order.tableName ||
                                order.customerName ||
                                "Counter"}
                            </td>
                            <td>{order.orderType}</td>
                            <td>{order.kitchenStatus}</td>
                            <td>{order.paymentStatus}</td>
                            <td>{money(order.totalPaise)}</td>
                            <td>
                              {order.status === "open" && write ? (
                                <select
                                  aria-label={`Service label for ${order.number}`}
                                  disabled={busy}
                                  value={details?.label_id || ""}
                                  onChange={async (e) => {
                                    try {
                                      await save("/api/operations/order", {
                                        orderId: order.id,
                                        labelId: e.target.value,
                                        held: !!details?.held,
                                      });
                                    } catch {}
                                  }}
                                >
                                  <option value="">No custom label</option>
                                  {record.labels
                                    .filter(
                                      (l) =>
                                        l.active || l.id === details?.label_id,
                                    )
                                    .map((l) => (
                                      <option key={l.id} value={l.id}>
                                        {l.name}
                                      </option>
                                    ))}
                                </select>
                              ) : (
                                record.labels.find(
                                  (l) => l.id === details?.label_id,
                                )?.name || "—"
                              )}
                            </td>
                            <td>
                              <div className="wx-actions">
                                {order.status === "open" && write && (
                                  <>
                                    <button
                                      className="text-button"
                                      onClick={() => onOpenOrder(order.id)}
                                    >
                                      Open bill
                                    </button>
                                    <button
                                      className="text-button"
                                      disabled={busy}
                                      onClick={async () => {
                                        try {
                                          await save("/api/operations/order", {
                                            orderId: order.id,
                                            labelId: details?.label_id,
                                            held: !details?.held,
                                          });
                                        } catch {}
                                      }}
                                    >
                                      {details?.held ? "Resume" : "Hold"}
                                    </button>
                                  </>
                                )}
                                <button
                                  className="text-button"
                                  onClick={() => onPrint("receipt", order)}
                                >
                                  {order.paymentStatus === "paid"
                                    ? "Receipt"
                                    : "Bill preview"}
                                </button>
                                {allowed("kitchen") && (
                                  <button
                                    className="text-button"
                                    onClick={() => onPrint("kot", order)}
                                  >
                                    KOT
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
              {!(
                tab === "due"
                  ? due
                  : tab === "held"
                    ? held
                    : tab === "print"
                      ? data.orders
                      : open
              ).length && <Empty>No orders to show.</Empty>}
            </Panel>
          )}
          {tab === "cash" && record.cashAllowed && (
            <Panel
              title="Cash drawer"
              subtitle={
                session
                  ? `Opened by ${session.opened_by} · ${new Date(session.opened_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}`
                  : "Open a session with the cash physically in your drawer."
              }
            >
              <div className="wx-cash-body">
                {session ? (
                  <>
                    <span>Expected drawer balance</span>
                    <strong>{money(session.expectedPaise)}</strong>
                    <div className="wx-cash-metrics">
                      {[
                        ["Opening", session.opening_paise],
                        ["Cash receipts", session.receiptsPaise],
                        ["Top-ups", session.topupsPaise],
                        ["Withdrawals", session.withdrawalsPaise],
                      ].map(([l, v]) => (
                        <div key={l}>
                          {l}
                          <strong>{money(v)}</strong>
                        </div>
                      ))}
                    </div>
                    {write && (
                      <div className="wx-actions">
                        <button
                          className="button secondary"
                          onClick={() => setDialog({ type: "topup" })}
                        >
                          Cash top-up
                        </button>
                        <button
                          className="button secondary"
                          onClick={() => setDialog({ type: "withdrawal" })}
                        >
                          Withdraw cash
                        </button>
                        <button
                          className="button primary"
                          onClick={() => setDialog({ type: "close" })}
                        >
                          Close day / session
                        </button>
                      </div>
                    )}
                    <div className="wx-table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Movement</th>
                            <th>Amount</th>
                            <th>Reason</th>
                            <th>Recorded by</th>
                          </tr>
                        </thead>
                        <tbody>
                          {session.movements.map((m) => (
                            <tr key={m.id}>
                              <td>{m.kind}</td>
                              <td>{money(m.amount_paise)}</td>
                              <td>{m.reason}</td>
                              <td>{m.actor_name}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : write ? (
                  <button
                    className="button primary"
                    onClick={() => setDialog({ type: "open" })}
                  >
                    Open cash drawer
                  </button>
                ) : (
                  <Empty>No active cash session.</Empty>
                )}
                <p className="wx-insight-note">{record.basis}</p>
              </div>
            </Panel>
          )}
          {tab === "history" && record.cashAllowed && (
            <Panel
              title="Day-end history"
              subtitle="Latest 60 closed sessions"
              action={
                <button
                  className="text-button"
                  onClick={() =>
                    downloadCsv(
                      "Plateora-day-end.csv",
                      [
                        "Opened UTC",
                        "Closed UTC",
                        "Opened by",
                        "Closed by",
                        "Opening INR",
                        "Expected INR",
                        "Counted INR",
                        "Variance INR",
                        "Notes",
                      ],
                      record.history.map((s) => [
                        s.opened_at,
                        s.closed_at,
                        s.opened_by,
                        s.closed_by,
                        s.opening_paise / 100,
                        s.expected_paise / 100,
                        s.counted_paise / 100,
                        (s.counted_paise - s.expected_paise) / 100,
                        s.note,
                      ]),
                    )
                  }
                >
                  <ArrowDownToLine size={14} />
                  Export
                </button>
              }
            >
              <div className="wx-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Closed · India time</th>
                      <th>Closed by</th>
                      <th>Expected</th>
                      <th>Counted</th>
                      <th>Variance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {record.history.map((s) => (
                      <tr key={s.id}>
                        <td>
                          {new Date(s.closed_at).toLocaleString("en-IN", {
                            timeZone: "Asia/Kolkata",
                          })}
                        </td>
                        <td>{s.closed_by}</td>
                        <td>{money(s.expected_paise)}</td>
                        <td>{money(s.counted_paise)}</td>
                        <td>{money(s.counted_paise - s.expected_paise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!record.history.length && (
                <Empty>No cash sessions closed yet.</Empty>
              )}
            </Panel>
          )}
          {tab === "currency" && <CurrencyCalculator />}
          {error && (
            <p role="alert" className="wx-form-error">
              {error}
            </p>
          )}
        </>
      )}
      {dialog && (
        <ConsoleDialog
          key={dialog.type}
          type={dialog.type}
          {...{ save, busy, error, session }}
          onClose={() => setDialog(null)}
          onNotice={onNotice}
        />
      )}
    </section>
  );
}
function CurrencyCalculator() {
  const [amount, setAmount] = useState(""),
    [rate, setRate] = useState(""),
    [code, setCode] = useState("USD"),
    valid =
      Number(amount) >= 0 &&
      Number(rate) > 0 &&
      Number.isFinite(Number(amount) * Number(rate));
  return (
    <Panel
      title="Currency calculator"
      subtitle="Manual reference conversion. This does not change invoice currency or record a payment."
    >
      <div className="wx-cash-body wx-form">
        <div className="wx-form-inline">
          <label>
            Foreign currency code
            <input
              value={code}
              maxLength={3}
              onChange={(e) =>
                setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))
              }
            />
          </label>
          <label>
            Amount in {code || "foreign currency"}
            <input
              type="number"
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label>
            INR per 1 {code || "unit"} · enter your rate
            <input
              type="number"
              min="0.000001"
              step="any"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
          </label>
        </div>
        <strong>
          {valid && amount && rate
            ? money(Math.round(Number(amount) * Number(rate) * 100))
            : "Enter an amount and exchange rate"}
        </strong>
        <small>Rates are entered manually and are not live market rates.</small>
      </div>
    </Panel>
  );
}
function ConsoleDialog({
  type,
  save,
  busy,
  error,
  session,
  onClose,
  onNotice,
}) {
  const [value, setValue] = useState(""),
    [reason, setReason] = useState(""),
    [color, setColor] = useState("blue");
  const title = {
    open: "Open cash drawer",
    close: "Close cash session",
    topup: "Cash top-up",
    withdrawal: "Cash withdrawal",
    label: "Create service label",
  }[type];
  async function submit(e) {
    e.preventDefault();
    try {
      if (type === "label")
        await save("/api/operations/labels", { name: value, color });
      else if (type === "open")
        await save("/api/operations/cash/open", {
          openingPaise: paise(value),
          note: reason,
        });
      else if (type === "close") {
        const r = await save("/api/operations/cash/close", {
          sessionId: session.id,
          countedPaise: paise(value),
          expectedPaise: session.expectedPaise,
          receiptIds: session.receiptIds,
          movementCount: session.movements.length,
          note: reason,
        });
        onNotice?.("Cash session closed. Variance: " + money(r.variancePaise));
      } else
        await save("/api/operations/cash/movement", {
          sessionId: session.id,
          kind: type,
          amountPaise: paise(value),
          reason,
        });
      onClose();
    } catch {}
  }
  return (
    <Modal title={title} onClose={onClose}>
      <form className="wx-form" onSubmit={submit}>
        {type === "close" && (
          <p className="wx-insight-note">
            Expected cash: {money(session.expectedPaise)}. Count the physical
            cash in the drawer before closing.
          </p>
        )}
        <label>
          {type === "label"
            ? "Service label"
            : type === "open"
              ? "Opening cash (INR)"
              : type === "close"
                ? "Cash counted (INR)"
                : "Amount (INR)"}
          <input
            required
            type={type === "label" ? "text" : "number"}
            min={["topup", "withdrawal"].includes(type) ? "0.01" : "0"}
            step="0.01"
            maxLength={60}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        {type === "label" ? (
          <label>
            Label colour
            <select value={color} onChange={(e) => setColor(e.target.value)}>
              {["blue", "green", "amber", "purple"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        ) : (
          <label>
            {["topup", "withdrawal"].includes(type) ? "Reason" : "Notes"}
            <textarea
              required={["topup", "withdrawal"].includes(type)}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        )}
        {error && (
          <p className="wx-form-error" role="alert">
            {error}
          </p>
        )}
        <button disabled={busy} className="button primary">
          {busy ? "Saving…" : "Save"}
        </button>
      </form>
    </Modal>
  );
}
