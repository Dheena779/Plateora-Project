import RefreshButton from "./RefreshButton.jsx";
import React, { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpRight,
  ChartNoAxesCombined,
  Receipt,
  Wallet,
  MessageSquareText,
  Send,
  SlidersHorizontal,
  TrendingUp,
  Package,
  Utensils,
  CreditCard,
} from "lucide-react";
import { money, downloadCsv } from "./business-data.js";
import { Modal } from "./ui.jsx";
import StyledSelect from "./StyledSelect.jsx";
import { hasPlanFeature } from "../server/plan-features.mjs";
import { QUESTION_EXAMPLES } from "../server/business-questions.mjs";
import {
  useWorkspace,
  WorkspaceState,
  dateRange,
  RangeControls,
  Metric,
  Panel,
  Bars,
  Empty,
  SalesChart,
} from "./WorkspaceKit.jsx";
import { DashboardHeading, DashboardSummary } from "./DashboardFront.jsx";

function Answer({ answer }) {
  return (
    <article className="wx-answer">
      <span className="wx-eyebrow">Plateora Assist · Local insights</span>
      <h3>{answer.title || "Let’s refine your question"}</h3>
      {answer.period && (
        <small>
          {answer.period.from} — {answer.period.to} · Asia/Kolkata
        </small>
      )}
      <p>{answer.text}</p>
      {answer.sections?.map((section, i) => (
        <Answer key={i} answer={section} />
      ))}
      {!!answer.metrics?.length && (
        <div className="wx-answer-metrics">
          {answer.metrics.map((m, i) => (
            <Metric
              key={i}
              label={m.label}
              value={m.format === "money" ? money(m.value) : m.value}
            />
          ))}
        </div>
      )}
      {!!answer.rows?.length && (
        <div className="wx-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Item / method</th>
                <th>Quantity / receipts</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              {answer.rows.map((r, i) => (
                <tr key={i}>
                  <td>{r.name}</td>
                  <td>{r.quantity}</td>
                  <td>{money(r.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!!answer.daily?.length && <SalesChart rows={answer.daily} />}
      {answer.comparison && (
        <p className="wx-insight-note">
          Change: {money(answer.comparison.changePaise)} ·{" "}
          {answer.comparison.changePercent === null
            ? "Percentage unavailable"
            : `${answer.comparison.changePercent}%`}{" "}
          compared with {answer.comparison.from} — {answer.comparison.to}.
        </p>
      )}
      {answer.notes?.map((note, i) => (
        <small className="wx-footnote" key={i}>
          {note}
        </small>
      ))}
    </article>
  );
}
function Assistant({ api, scope, range, onClose }) {
  const [question, setQuestion] = useState(""),
    [messages, setMessages] = useState([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const end = useRef(null),
    pending = useRef(new Set());
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [messages, busy]);
  useEffect(
    () => () => {
      for (const controller of pending.current) controller.abort();
    },
    [],
  );
  async function ask(value) {
    const text = value.trim();
    if (!text || busy) return;
    setBusy(true);
    setError("");
    setQuestion("");
    setMessages((m) => [...m, { question: text }]);
    const controller = new AbortController();
    pending.current.add(controller);
    try {
      const result = await api(
        "/api/business-insights?" +
          new URLSearchParams({
            outletId: scope,
            from: range[0],
            to: range[1],
            question: text,
          }),
        { signal: controller.signal },
      );
      setMessages((m) => [...m, { answer: result }]);
    } catch (e) {
      if (e.name !== "AbortError") setError(e.message);
    } finally {
      pending.current.delete(controller);
      setBusy(false);
    }
  }
  return (
    <Modal title="Plateora Assist" onClose={onClose} wide>
      <div className="wx-assistant">
        <div className="wx-assistant-intro">
          <span className="wx-local-badge">Private · On your Plateora server</span>
          <h2>Your business, clearly explained.</h2>
          <p>
            Ask about sales, recorded costs, tax or your menu. Answers use the
            selected outlet and saved records. No external AI service is
            connected.
          </p>
        </div>
        <div className="wx-chat" aria-live="polite">
          {messages.length === 0 && (
            <div className="wx-suggestions">
              {QUESTION_EXAMPLES.map((q) => (
                <button key={q} onClick={() => ask(q)}>
                  {q}
                  <ArrowUpRight size={14} />
                </button>
              ))}
            </div>
          )}
          {messages.map((m, i) =>
            m.question ? (
              <p className="wx-question" key={i}>
                {m.question}
              </p>
            ) : (
              <Answer key={i} answer={m.answer} />
            ),
          )}
          {busy && <p role="status">Checking your saved records…</p>}
          {error && (
            <p className="wx-error" role="alert">
              {error}{" "}
              <button
                className="text-button"
                onClick={() =>
                  ask(messages.filter((m) => m.question).at(-1)?.question || "")
                }
              >
                Retry
              </button>
            </p>
          )}
          <div ref={end} />
        </div>
        <form
          className="wx-ask-form"
          onSubmit={(e) => {
            e.preventDefault();
            ask(question);
          }}
        >
          <label className="sr-only" htmlFor="business-question">
            Ask about your business
          </label>
          <input
            id="business-question"
            placeholder="Ask about sales, profit, tax or items…"
            maxLength={500}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <button
            className="button primary"
            disabled={busy || !question.trim()}
            aria-label="Send business question"
          >
            <Send size={18} />
          </button>
        </form>
        <small className="wx-footnote">
          Dates mentioned in your question override the selected period. Profit
          uses recorded costs and may be incomplete.
        </small>
      </div>
    </Modal>
  );
}
const WIDGETS = {
  sales: "Sales trend",
  payments: "Payment mix",
  channels: "Order channels",
  items: "Menu performance",
  costs: "Costs & recorded result",
  outlets: "Outlet statistics",
  tax: "Taxes & discounts",
};
export default function RestaurantDashboard({ data, api, onNavigate, now }) {
  const [range, setRange] = useState(() => dateRange("today")),
    [preset, setPreset] = useState("today"),
    [scope, setScope] = useState(data.outlet.id),
    [service, setService] = useState("all"),
    [assistant, setAssistant] = useState(false),
    [customize, setCustomize] = useState(false);
  const prefKey = `plateora.dashboard.${data.user.id}.${data.outlet.id}`,
    [widgets, setWidgets] = useState(() => {
      try {
        return {
          ...Object.fromEntries(Object.keys(WIDGETS).map((k) => [k, true])),
          ...JSON.parse(localStorage.getItem(prefKey) || "{}"),
        };
      } catch {
        return Object.fromEntries(Object.keys(WIDGETS).map((k) => [k, true]));
      }
    });
  useEffect(() => {
    try {
      localStorage.setItem(prefKey, JSON.stringify(widgets));
    } catch {}
  }, [prefKey, widgets]);
  const all = hasPlanFeature(data.user, "consolidated_reports");
  useEffect(() => {
    if (scope === "all" && !all) setScope(data.outlet.id);
  }, [all, scope, data.outlet.id]);
  const remote = useWorkspace(
      api,
      "/api/analytics?" +
        new URLSearchParams({ outletId: scope, from: range[0], to: range[1] }),
    ),
    r = remote.value,
    s = r?.summary;
  function exportReport() {
    downloadCsv(
      "Plateora-dashboard.csv",
      [
        "Date",
        "Net billed INR",
        "Paid orders",
        "Dine-in INR before credits",
        "Takeaway INR before credits",
        "Delivery INR before credits",
        "Discount INR",
        "Expenses INR",
        "Purchases INR",
      ],
      r.daily.map((d) => [
        d.date,
        d.salesPaise / 100,
        d.orders,
        d.dineInPaise / 100,
        d.takeawayPaise / 100,
        d.deliveryPaise / 100,
        d.discountPaise / 100,
        d.expensesPaise / 100,
        d.purchasesPaise / 100,
      ]),
    );
  }
  return (
    <section className="wx-page wx-dashboard dash-report">
      <DashboardHeading data={data} now={now} title="Business overview" description="Sales, costs and service activity in one place.">
          {data.user.role==='owner'&&<button className="button secondary" onClick={()=>onNavigate('features')}>Features & licence</button>}
          <button
            className="button secondary"
            onClick={() => setCustomize(true)}
          >
            <SlidersHorizontal size={16} />
            Customize
          </button>
          <button
            className="button wx-assist-launch"
            onClick={() => setAssistant(true)}
          >
            <MessageSquareText size={17} />
            Ask Plateora
          </button>
      </DashboardHeading>
      <div className="wx-toolbar dash-toolbar">
        <div className="wx-actions">
          <StyledSelect
            label="Outlet scope"
            value={scope}
            options={[
              ...(all ? [{ value: "all", label: "All my outlets" }] : []),
              ...data.outlets.map((o) => ({ value: o.id, label: o.name })),
            ]}
            onChange={setScope}
          />
          <span className="wx-timezone">Asia/Kolkata</span>
        </div>
        <div className="dash-toolbar-period">
          <RefreshButton label="Refresh dashboard" onClick={remote.refresh} />
          <RangeControls {...{ range, setRange, preset, setPreset }} />
        </div>
      </div>
      <WorkspaceState remote={remote} />
      {r && (
        <>
          <div className="wx-update">
            <span>
              <i />
              Saved data · Updated{" "}
              {new Date(r.generatedAt).toLocaleTimeString("en-IN", {
                hour: "2-digit",
                minute: "2-digit",
                timeZone: "Asia/Kolkata",
              })}
              {remote.loading ? " · Refreshing…" : ""}
            </span>
            <button className="text-button" onClick={exportReport}>
              <ArrowDownToLine size={15} />
              Export data
            </button>
          </div>
          {r.scope.includesSimulation && (
            <p className="wx-insight-note">
              This period includes demonstration orders. Use the dedicated tax
              report for filing review.
            </p>
          )}
          <DashboardSummary data={data} onNavigate={onNavigate} amount={s.netBilledPaise}
            breakdown={[["Paid orders", s.orders], ["Average paid bill", money(s.avgBillPaise)]]}
            tiles={[
              { metric: "tax", label: "Net recorded tax", value: money(s.netTaxPaise), detail: "Tax less credited tax", Icon: Receipt },
              { metric: "expenses", label: "Expenses", value: money(s.expensesPaise), detail: "Recorded expenses", Icon: Wallet },
              { metric: "purchases", label: "Inventory purchases", value: money(s.purchasesPaise), detail: "Received stock bills", Icon: Package },
            ]} />
          <div className="wx-dashboard-grid">
            {widgets.sales && (
              <Panel
                title="Sales performance"
                subtitle="Net billed totals; service tabs show original paid bills."
                className="wx-wide"
                action={<ChartNoAxesCombined size={19} />}
              >
                <div
                  className="wx-tabs"
                  role="group"
                  aria-label="Sales service type"
                >
                  {[
                    ["all", "All sales"],
                    ["dine-in", "Dine-in"],
                    ["takeaway", "Takeaway"],
                    ["delivery", "Delivery"],
                  ].map(([v, label]) => (
                    <button
                      className={service === v ? "active" : ""}
                      aria-pressed={service === v}
                      key={v}
                      onClick={() => setService(v)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="wx-sales-total">
                  <strong>
                    {money(
                      service === "all"
                        ? s.netBilledPaise
                        : r.services.find((x) => x.type === service)
                            ?.salesPaise || 0,
                    )}
                  </strong>
                  <span>
                    {service === "all"
                      ? s.orders
                      : r.services.find((x) => x.type === service)?.orders ||
                        0}{" "}
                    paid orders
                  </span>
                </div>
                <SalesChart rows={r.daily} service={service} />
              </Panel>
            )}
            {widgets.payments && (
              <Panel
                title="Payment mix"
                subtitle="Original receipts · credits do not confirm refunds"
                action={<CreditCard size={18} />}
              >
                <Bars
                  rows={r.byPayment.map((p) => ({
                    name: p.method.toUpperCase(),
                    value: p.totalPaise,
                    orders: p.count,
                  }))}
                />
                <p className="wx-footnote">
                  Only recorded payment methods appear. Unpaid bills are
                  available in Operations.
                </p>
              </Panel>
            )}
            {widgets.channels && (
              <Panel
                title="Sales by channel"
                subtitle="Net billed values after local credits"
                action={<Utensils size={18} />}
              >
                <Bars
                  rows={r.channels.map((c) => ({
                    name: c.channel,
                    value: c.salesPaise,
                    orders: c.orders,
                  }))}
                />
                <button
                  className="wx-panel-link"
                  onClick={() => onNavigate("delivery")}
                >
                  Open online orders
                  <ArrowUpRight size={16} />
                </button>
              </Panel>
            )}
            {widgets.items && (
              <Panel
                title="Menu performance"
                subtitle="Leading items by net recorded revenue"
              >
                <Bars
                  rows={r.topItems
                    .slice(0, 5)
                    .map((i) => ({ name: i.name, value: i.revenuePaise }))}
                />
                {!r.topItems.length && (
                  <small className="wx-footnote">
                    Paid item sales will appear here.
                  </small>
                )}
              </Panel>
            )}
            {widgets.costs && (
              <Panel
                title="Costs & recorded result"
                subtitle="An estimate based on the costs you have entered"
                className="wx-wide"
                action={hasPlanFeature(data.user, "expenses") && (data.user.role === "owner" || data.user.permissions?.expenses?.read) ? (
                  <button className="button secondary" onClick={() => onNavigate("finance")}>Open Finance <ArrowUpRight size={15} /></button>
                ) : null}
              >
                <div className="wx-result">
                  <div>
                    <span>Recorded operating result</span>
                    <strong>{money(s.operatingProfitPaise)}</strong>
                    <small>Net sales less recorded food costs and operating expenses, with bill round-off.</small>
                  </div>
                  <TrendingUp size={32} />
                </div>
                <div className="wx-cost-grid">
                  {[
                    ["Net sales", s.netSalesPaise],
                    ["Food costs", s.cogsPaise],
                    ["Expenses", s.expensesPaise],
                  ].map(([l, v]) => (
                    <div key={l}>
                      <span>{l}</span>
                      <strong>{money(v)}</strong>
                    </div>
                  ))}
                </div>
                <p className="wx-footnote">{r.costBasis.note}</p>
              </Panel>
            )}
            {widgets.tax && (
              <Panel
                title="Taxes & discounts"
                subtitle="Local-credit adjustments included in tax"
              >
                <Bars
                  rows={[
                    { name: "Net CGST", value: r.taxComponents.netCgstPaise },
                    { name: "Net SGST", value: r.taxComponents.netSgstPaise },
                    {
                      name: "Unallocated tax",
                      value: r.taxComponents.netUnallocatedTaxPaise,
                    },
                    { name: "Original discounts", value: s.discountPaise },
                  ]}
                />
                <button
                  className="wx-panel-link"
                  onClick={() => onNavigate("reports")}
                >
                  Detailed tax reports
                  <ArrowUpRight size={16} />
                </button>
              </Panel>
            )}
            {widgets.outlets && (
              <Panel
                title="Outlet statistics"
                subtitle="Only outlets your account and licence allow"
                className="wx-full"
              >
                <div className="wx-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Outlet</th>
                        <th>Paid orders</th>
                        <th>Net billed sales</th>
                        <th>Net tax</th>
                        <th>Discounts</th>
                        <th>Expenses</th>
                        <th>Credited bills</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.outlets.map((o) => (
                        <tr key={o.id}>
                          <td>
                            <strong>{o.name}</strong>
                          </td>
                          <td>{o.orders}</td>
                          <td>{money(o.salesPaise)}</td>
                          <td>{money(o.netTaxPaise)}</td>
                          <td>{money(o.discountPaise)}</td>
                          <td>{money(o.expensesPaise)}</td>
                          <td>{o.billsCredited}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="wx-footnote">
                  Bill print counts are not tracked, so they are not shown as
                  zero. Customer names cannot establish unique customers.
                </p>
              </Panel>
            )}
          </div>
        </>
      )}
      {assistant && (
        <Assistant
          key={scope}
          {...{ api, scope, range }}
          onClose={() => setAssistant(false)}
        />
      )}
      {customize && (
        <Modal
          title="Customize your dashboard"
          onClose={() => setCustomize(false)}
        >
          <p>
            Choose the panels you want to see. Your choice is saved on this
            device.
          </p>
          <div className="wx-widget-options">
            {Object.entries(WIDGETS).map(([key, label]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={widgets[key]}
                  onChange={(e) =>
                    setWidgets((w) => ({ ...w, [key]: e.target.checked }))
                  }
                />
                {label}
              </label>
            ))}
          </div>
        </Modal>
      )}
    </section>
  );
}
