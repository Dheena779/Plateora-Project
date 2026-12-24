import RefreshButton from "./RefreshButton.jsx";
import AdaptiveActions from "./AdaptiveActions.jsx";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowDownToLine,
  Printer,
  Plus,
  X,
  Receipt,
  TrendingUp,
  Wallet,
  CreditCard,
  ShoppingBag,
  Building2,
  Check,
  Send,
  Radio,
  AlertCircle,
  ChevronRight,
  CalendarDays,
  FileText,
  Trash2,
  Pencil,
  CircleCheck,
  CircleDollarSign,
  Search,
} from "lucide-react";
import { Modal, Spinner } from "./ui.jsx";
import {
  money,
  today,
  dateAgo,
  amount,
  command,
  downloadCsv,
  printTable,
} from "./business-data.js";
import "./business.css";
import StaffActivityView from "./StaffActivityView.jsx";
import GstTaxReport from "./GstTaxReport.jsx";
import {hasPlanFeature} from '../server/plan-features.mjs';
import { Bars, Panel as WorkspacePanel, RangeControls, WorkspaceState, dayShift, useWorkspace } from "./WorkspaceKit.jsx";
import { ProductInvestment } from "./FinanceSpending.jsx";
import { FinanceBalance, FinanceSections } from "./FinanceOverview.jsx";
import FinanceDaily from "./FinanceDaily.jsx";

async function writeIntent(api, ids, path, options) {
  const key = JSON.stringify([path, options.method, options.body]);
  if (!ids.has(key)) ids.set(key, command());
  const result = await api(path, {
    ...options,
    body: { ...options.body, commandId: ids.get(key) },
  });
  ids.delete(key);
  return result;
}
const defaultExpenseTags = [
  "Groceries", "Salary", "Rent", "Electricity / EB", "Water", "Gas", "Kitchen equipment",
  "Kitchen supplies", "Packaging", "Maintenance", "Delivery commission", "Other",
];

const cleanExpenseTag = (tag) => tag.trim().replace(/\s+/gu, " ");
const expenseTagKey = (tag) => cleanExpenseTag(tag).toLowerCase();

const useRemote = useWorkspace;
function Notice({ children }) {
  return (
    <p className="business-note">
      <AlertCircle size={15} />
      {children}
    </p>
  );
}
function Failure({ error, retry }) {
  return (
    <div className="business-failure" role="alert">
      <AlertCircle size={22} />
      <h3>We couldn’t load this view</h3>
      <p>{error}</p>
      <button className="button secondary" onClick={retry}>
        Try again
      </button>
    </div>
  );
}
function Empty({
  title = "No records yet",
  text = "Your saved activity will appear here.",
  Icon = FileText,
}) {
  return (
    <div className="business-empty">
      <Icon size={30} strokeWidth={1.4} />
      <strong>{title}</strong>
      <p>{text}</p>
    </div>
  );
}
function Header({ title, description, children }) {
  return (
    <header className="business-heading">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <AdaptiveActions className="business-actions" moreLabel="More page actions">{children}</AdaptiveActions>
    </header>
  );
}
function Metric({ label, value, note, Icon }) {
  return (
    <div className="business-metric">
      <div>
        <span>{label}</span>
        {Icon && <Icon size={17} />}
      </div>
      <strong>{value}</strong>
      {note && <small>{note}</small>}
    </div>
  );
}
function Panel({ title, aside, children, className = "" }) {
  return (
    <section className={`business-panel ${className}`}>
      <header>
        <h2>{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}
function TabBar({ tabs, value, onChange }) {
  return (
    <AdaptiveActions className="adaptive-nav business-tabs" role="group" aria-label="Workspace sections" moreLabel="More sections">
      {tabs.map(([key, label]) => (
        <button
          key={key}
          className={value === key ? "active" : ""}
          aria-pressed={value === key}
          onClick={() => onChange(key)}
        >
          {label}
        </button>
      ))}
    </AdaptiveActions>
  );
}
const trendSeries = [
  ["salesPaise", "Sales", "var(--theme-chart-one, #b34f27)"],
  ["expensesPaise", "Expenses", "var(--theme-chart-two, #5b8a70)"],
  ["purchasesPaise", "Purchases", "var(--theme-chart-three, #8075b9)"],
];
const expenseSeries = [trendSeries[1]];

function TrendChart({ rows, series = trendSeries, title = "Business activity by date" }) {
  if (
    !rows.length ||
    !rows.some((row) => series.some(([key]) => row[key]))
  )
    return (
      <Empty
        title="Your business timeline starts here"
        text="Saved sales, purchases and expenses will build this chart."
        Icon={TrendingUp}
      />
    );
  const width = 760,
    height = 230,
    padX = 46,
    padY = 24,
    maximum = Math.max(
      1,
      ...rows.map((row) =>
        Math.max(...series.map(([key]) => row[key] || 0)),
      ),
    );
  const point = (row, index, key) =>
    `${padX + (index * (width - padX - 16)) / Math.max(1, rows.length - 1)},${height - padY - ((row[key] || 0) / maximum) * (height - padY * 2)}`;
  return (
    <>
      <div className="business-chart-legend">
        {series.map(([key, label, color]) => (
          <span key={key}>
            <i style={{ background: color }} />
            {label}
          </span>
        ))}
      </div>
      <svg
        className="business-trend"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={title}
      >
        <title>{title}</title>
        {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
          <g key={fraction}>
            <line
              x1={padX}
              x2={width - 12}
              y1={height - padY - fraction * (height - padY * 2)}
              y2={height - padY - fraction * (height - padY * 2)}
              stroke="var(--theme-line, #e8eae4)"
              strokeDasharray="3 5"
            />
            <text
              x={padX - 8}
              y={height - padY - fraction * (height - padY * 2) + 3}
              textAnchor="end"
            >
              {Math.round((maximum * fraction) / 100).toLocaleString("en-IN")}
            </text>
          </g>
        ))}
        {series.map(([key, label, color]) => (
          <g key={key}>
            <polyline
              points={rows
                .map((row, index) => point(row, index, key))
                .join(" ")}
              fill="none"
              stroke={color}
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
            {rows.length < 15 &&
              rows.map((row, index) => (
                <circle
                  key={row.date}
                  cx={point(row, index, key).split(",")[0]}
                  cy={point(row, index, key).split(",")[1]}
                  r="3"
                  fill={color}
                >
                  <title>
                    {row.date} {label}: {money(row[key])}
                  </title>
                </circle>
              ))}
          </g>
        ))}
        {rows
          .filter(
            (_, index) =>
              index === 0 ||
              index === rows.length - 1 ||
              index === Math.floor(rows.length / 2),
          )
          .map((row) => (
            <text
              key={row.date}
              x={point(row, rows.indexOf(row), "salesPaise").split(",")[0]}
              y={height - 3}
              textAnchor="middle"
            >
              {row.date.slice(5)}
            </text>
          ))}
      </svg>
    </>
  );
}
function ChannelChart({ rows }) {
  const palette = ["#bd553c", "#e0aa60", "#66a28b", "#8a83bd", "#6688a6"],
    total = rows.reduce((sum, row) => sum + (row.salesPaise || 0), 0);
  let cursor = 0;
  const stops = rows.map((row, index) => {
    const start = cursor;
    cursor += ((row.salesPaise || 0) / Math.max(1, total)) * 100;
    return `${palette[index % palette.length]} ${start}% ${cursor}%`;
  });
  return total ? (
    <div className="business-channel">
      <div
        className="business-donut"
        role="img"
        aria-label="Sales share by order channel"
        style={{ background: `conic-gradient(${stops.join(",")})` }}
      >
        <div>
          <strong>{rows.length}</strong>
          <span>channels</span>
        </div>
      </div>
      <div className="business-channel-legend">
        {rows.map((row, index) => (
          <div key={row.channel}>
            <i style={{ background: palette[index % palette.length] }} />
            <span>
              {row.channel}
              <small>{row.orders} orders</small>
            </span>
            <strong>{money(row.salesPaise)}</strong>
          </div>
        ))}
      </div>
    </div>
  ) : (
    <Empty
      title="No paid channel sales"
      text="Sales will separate by dine-in, takeaway and delivery source."
      Icon={ShoppingBag}
    />
  );
}

export function AnalyticsView({ data, api, onNotice }) {
  const [range, setRange] = useState(() => [dateAgo(6), today()]),
    [preset, setPreset] = useState('custom'),
    [scope, setScope] = useState(data.outlet.id),
    [tab, setTab] = useState("gst");
  const [from, to] = range;
  const staffVisited = useRef(false);
  const canViewStaff = hasPlanFeature(data.user, "staff_activity") &&
    (data.user.role === "owner" || data.user.role === "manager" && !!data.user.permissions?.reports?.read);
  useEffect(()=>{if(tab==="staff"&&!canViewStaff)setTab("gst");},[tab,canViewStaff]);
  function changeTab(next) {
    if (next === 'staff' && (!staffVisited.current || from < dayShift(to, -365))) {
      const day = today();
      setRange([`${day.slice(0, 7)}-01`, day]);
      setPreset('month');
      staffVisited.current = true;
    }
    setTab(next);
  }
  useEffect(() => setScope(data.outlet.id), [data.outlet.id]);
  useEffect(()=>{if(scope==='all'&&!hasPlanFeature(data.user,'consolidated_reports') || scope!=='all'&&!data.outlets.some(outlet=>outlet.id===scope))setScope(data.outlet.id);},[data.user.planAccess, data.outlets, data.outlet.id, scope]);
  const remote = useRemote(
      api,
      `/api/analytics?outletId=${encodeURIComponent(scope)}&from=${from}&to=${to}`,
    ),
    report = remote.value;
  const exportDaily = () =>
    downloadCsv(
      "Plateora-business-timeline.csv",
      ["Date", "Sales INR", "Order count", "Expenses INR", "Purchases INR"],
      (report?.daily || []).map((row) => [
        row.date,
        row.salesPaise / 100,
        row.orders,
        row.expensesPaise / 100,
        row.purchasesPaise / 100,
      ]),
    );
  const taxRows = (report?.tax || []).map((row) => [
    row.month,
    (row.rateBps || 0) / 100 + "%",
    money(row.taxablePaise),
    money(row.taxPaise),
    money(row.salesPaise),
  ]);
  const taxHeaders = [
    "Month",
    "Tax rate",
    "Taxable sales",
    "Tax collected",
    "Sales including tax",
  ];
  return (
    <section className="business-page">
      <Header
        title="Reports & tax"
        description="Review period-based sales, tax records, item payments and staff activity."
      >
        <button
          className="button secondary"
          disabled={!report}
          onClick={exportDaily}
        >
          <ArrowDownToLine size={16} />
          Export timeline
        </button>
      </Header>
      <div className="business-filter-bar">
        <label className="business-select">
          Outlet
          <select
            aria-label="Analytics outlet"
            value={scope}
            onChange={(event) => setScope(event.target.value)}
          >
            {data.user.role === "owner" && hasPlanFeature(data.user,'consolidated_reports') && (
              <option value="all">All authorized outlets</option>
            )}
            {data.outlets.map((outlet) => (
              <option key={outlet.id} value={outlet.id}>
                {outlet.name}
              </option>
            ))}
          </select>
        </label>
        {!["staff", "gst"].includes(tab) && <RefreshButton label="Refresh analytics" onClick={remote.refresh} />}
        <RangeControls {...{ range, setRange, preset, setPreset }} maxDays={tab === "staff" ? 366 : 732} />
      </div>
      <TabBar
        tabs={[
          ["overview", "Sales analysis"],
          ["tax", "Tax summary"],
          ["gst", "GST tracking"],
          ["items", "Items & payments"],
          ...(canViewStaff ? [["staff", "Staff activity"]] : []),
        ]}
        value={tab}
        onChange={changeTab}
      />
      {tab === "staff" && canViewStaff ? <StaffActivityView {...{data, api, from, to}} outletId={scope} /> : tab === "gst" ? <GstTaxReport {...{data,api,from,to}} outletId={scope}/> : remote.error ? (
        <Failure error={remote.error} retry={remote.refresh} />
      ) : !report ? (
        <div className="business-loading">
          <Spinner label="Building reports from saved records…" />
        </div>
      ) : (
        <>
          {tab === "overview" && (
            <>
              <div className="business-metrics">
                <Metric
                  label="Net sales"
                  value={money(report.summary.netSalesPaise)}
                  note="After discounts, excluding sales tax"
                  Icon={TrendingUp}
                />
                <Metric
                  label="Settled orders"
                  value={report.summary.orders || 0}
                  note={`Average bill ${money(report.summary.avgBillPaise)}`}
                  Icon={Receipt}
                />
                <Metric
                  label="Recorded expenses"
                  value={money(report.summary.expensesPaise)}
                  note="Expenses entered in this period"
                  Icon={Wallet}
                />
                <Metric
                  label="Operating result"
                  value={money(report.summary.operatingProfitPaise)}
                  note="Based on recorded costs and consumption"
                  Icon={CircleDollarSign}
                />
              </div>
              <Panel
                title="Business timeline"
                aside={
                  <span>
                    {from} — {to}
                  </span>
                }
              >
                <TrendChart rows={report.daily || []} />
              </Panel>
              <div className="business-two-column">
                <Panel title="Track channel sales">
                  <ChannelChart rows={report.channels || []} />
                </Panel>
                <Panel title="Sales by service time">
                  <div className="business-horizontal-bars">
                    {(report.timeSlots || []).map((row) => (
                      <div key={row.slot}>
                        <div>
                          <span>{row.slot}</span>
                          <strong>{money(row.salesPaise)}</strong>
                        </div>
                        <div className="business-bar-track">
                          <span
                            style={{
                              width: `${Math.max(1, ((row.salesPaise || 0) / Math.max(1, ...report.timeSlots.map((value) => value.salesPaise || 0))) * 100)}%`,
                            }}
                          />
                        </div>
                        <small>{row.orders || 0} orders</small>
                      </div>
                    ))}
                  </div>
                  {!report.timeSlots?.length && <Empty />}
                </Panel>
              </div>
              <div className="business-two-column">
                <Panel title="Outlet sales & order count">
                  <div className="business-table-wrap">
                    <table className="business-table">
                      <thead>
                        <tr>
                          <th>Outlet</th>
                          <th>Orders</th>
                          <th>Sales</th>
                          <th>Average ticket</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(report.outlets || []).map((outlet) => (
                          <tr key={outlet.id}>
                            <td>
                              <strong>{outlet.name}</strong>
                            </td>
                            <td>{outlet.orders}</td>
                            <td>{money(outlet.salesPaise)}</td>
                            <td>{money(outlet.avgBillPaise)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Panel>
                <Panel title="Year-on-year sales">
                  <div className="business-horizontal-bars">
                    {(report.yearly || []).map((row) => (
                      <div key={row.year}>
                        <div>
                          <span>{row.year}</span>
                          <strong>{money(row.salesPaise)}</strong>
                        </div>
                        <div className="business-bar-track purple">
                          <span
                            style={{
                              width: `${Math.max(1, ((row.salesPaise || 0) / Math.max(1, ...report.yearly.map((value) => value.salesPaise || 0))) * 100)}%`,
                            }}
                          />
                        </div>
                        <small>{row.orders} orders</small>
                      </div>
                    ))}
                  </div>
                  {(report.yearly || []).length < 2 && (
                    <Notice>
                      Year-on-year comparison needs sales in more than one year.
                      No historical values have been invented.
                    </Notice>
                  )}
                </Panel>
              </div>
              <Notice>
                Sales, grocery purchases and ingredient consumption are separate
                records. The operating result uses the costs recorded in Plateora;
                incomplete entries produce an incomplete result.
              </Notice>
            </>
          )}
          {tab === "tax" && (
            <>
              <Panel
                title="Consolidated tax report"
                aside={
                  <div className="business-actions">
                    <button
                      className="button secondary"
                      onClick={() =>
                        printTable(
                          "Consolidated tax summary",
                          taxHeaders,
                          taxRows,
                          `${from} to ${to} · working summary`,
                        )
                      }
                    >
                      <Printer size={16} />
                      Print
                    </button>
                    <button
                      className="button primary"
                      onClick={() =>
                        downloadCsv(
                          "Plateora-tax-summary.csv",
                          taxHeaders,
                          taxRows,
                        )
                      }
                    >
                      <ArrowDownToLine size={16} />
                      Download
                    </button>
                  </div>
                }
              >
                <div className="business-table-wrap">
                  <table className="business-table">
                    <thead>
                      <tr>
                        {taxHeaders.map((value) => (
                          <th key={value}>{value}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {taxRows.map((row, index) => (
                        <tr key={index}>
                          {row.map((value, index) => (
                            <td key={index}>{value}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!taxRows.length && (
                  <Empty
                    title="No tax rows for this period"
                    text="Tax summaries use the rates and amounts saved with paid bills."
                  />
                )}
                <div className="business-total-line">
                  <span>
                    Non-taxable sales{" "}
                    <strong>{money(report.nonTaxablePaise)}</strong>
                  </span>
                  <span>
                    Total tax{" "}
                    <strong>
                      {money(
                        (report.tax || []).reduce(
                          (sum, row) => sum + row.taxPaise,
                          0,
                        ),
                      )}
                    </strong>
                  </span>
                </div>
              </Panel>
              <Notice>
                This is a working transaction summary for review. Government
                filing, GST registration checks, supplier GST ratings and
                input-credit eligibility verification are not connected.
              </Notice>
            </>
          )}
          {tab === "items" && (
            <div className="business-two-column">
              <Panel title="Item sales">
                <div className="business-table-wrap">
                  <table className="business-table">
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th>Quantity</th>
                        <th>Sales before tax</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(report.topItems || []).map((item) => (
                        <tr key={item.name}>
                          <td>{item.name}</td>
                          <td>{item.quantity}</td>
                          <td>{money(item.revenuePaise)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!report.topItems?.length && <Empty />}
              </Panel>
              <Panel title="Payment breakdown">
                {(report.byPayment || []).map((payment) => (
                  <div className="business-summary-line" key={payment.method}>
                    <span className="business-capitalize">
                      {payment.method}
                      <small>{payment.count} records</small>
                    </span>
                    <strong>{money(payment.totalPaise)}</strong>
                  </div>
                ))}
                {!report.byPayment?.length && <Empty />}
                <Notice>
                  Recorded methods are not a bank settlement confirmation.
                </Notice>
              </Panel>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function ExpenseBreakdown({ rows, range }) {
  const { categories, timeline } = useMemo(() => {
    const categoryTotals = new Map();
    const dateTotals = new Map();
    for (const expense of rows) {
      if (expense.status === "void") continue;
      const category = expense.category || "Other";
      categoryTotals.set(category, (categoryTotals.get(category) ?? 0) + expense.totalPaise);
      dateTotals.set(expense.date, (dateTotals.get(expense.date) ?? 0) + expense.totalPaise);
    }
    const timeline = [];
    const daysPerBucket = Date.parse(range[1]) - Date.parse(range[0]) > 31 * 86400000 ? 7 : 1;
    for (let date = range[0]; date <= range[1]; date = dayShift(date, daysPerBucket)) {
      let expensesPaise = 0;
      for (let offset = 0; offset < daysPerBucket; offset++) {
        expensesPaise += dateTotals.get(dayShift(date, offset)) ?? 0;
      }
      timeline.push({ date, expensesPaise });
    }
    return {
      categories: [...categoryTotals.entries()]
        .map(([name, value]) => ({ name, value }))
        .sort((left, right) => right.value - left.value || left.name.localeCompare(right.name)),
      timeline,
    };
  }, [rows, range]);

  return (
    <div className="finance-charts">
      <WorkspacePanel title="Expense trend" subtitle="Recorded expenses including tax and bill adjustments">
        {categories.length ? <TrendChart rows={timeline} series={expenseSeries} title="Recorded expenses over time" /> : <Empty title="No expenses in this period" text="Recorded costs will appear here." />}
      </WorkspacePanel>
      <WorkspacePanel title="Expense categories" subtitle="Highest recorded costs by category">
        <Bars rows={categories.slice(0, 8)} />
      </WorkspacePanel>
    </div>
  );
}

export function FinanceView({ data, api, onNotice, onNavigate, initialTab }) {
  const isOwner = data.user.role === 'owner';
  const mayViewDaily = isOwner || data.user.permissions?.reports?.read;
  const mayWrite = isOwner || data.user.permissions?.expenses?.write;
  const mayReadPurchases = isOwner || data.user.permissions?.purchases?.read;
  const intentIds = useRef(new Map());
  const write = (path, options) =>
    writeIntent(api, intentIds.current, path, options);
  const [selectedTab, setTab] = useState(initialTab==='expenses' || !mayViewDaily ? 'expenses' : 'daily'),
    [range, setRange] = useState(() => mayViewDaily ? [today(), today()] : [dateAgo(29), today()]),
    [preset, setPreset] = useState(mayViewDaily ? 'today' : 'custom'),
    [editor, setEditor] = useState(null),
    [payment, setPayment] = useState(null),
    [voidTarget, setVoidTarget] = useState(null),
    [expenseSearch, setExpenseSearch] = useState(""),
    [expenseStatus, setExpenseStatus] = useState("all"),
    [billTypeDraft,setBillTypeDraft] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [from, to] = range;
  const tab = (selectedTab === 'daily' && !mayViewDaily) || (selectedTab === 'purchases' && !mayReadPurchases)
    ? 'expenses' : selectedTab;
  const daily = useRemote(api, tab === 'daily' ? `/api/expenses/closeout?outletId=${data.outlet.id}&from=${from}&to=${to}` : null);
  const expenses = useRemote(
      api,
      `/api/expenses?outletId=${data.outlet.id}&from=${from}&to=${to}`,
    ),
    invoices = useRemote(api, `/api/invoices?outletId=${data.outlet.id}`),
    purchases = useRemote(api, mayReadPurchases ? `/api/purchases?outletId=${data.outlet.id}` : null);
  const expenseEditorOpen = Boolean(editor && editor !== "invoice");
  const expenseTagHistory = useRemote(api, expenseEditorOpen || tab==="expenses"
    ? `/api/expenses?outletId=${encodeURIComponent(data.outlet.id)}&tagsOnly=1`
    : null);
  const expenseTags = useMemo(() => {
    const historical = expenseTagHistory.value?.expenseTags ??
      expenseTagHistory.value?.expenses?.filter((expense) => expense.status !== "void").map((expense) => expense.category) ?? [];
    const tags = new Map();
    for (const tag of [...defaultExpenseTags, ...historical, editor?.category]) {
      if (tag?.trim() && !tags.has(expenseTagKey(tag))) tags.set(expenseTagKey(tag), tag.trim());
    }
    return [...tags.values()].sort((left, right) => left.localeCompare(right));
  }, [expenseTagHistory.value, editor?.category]);
  const emptyExpense = {
    date: today(),
    category: "",
    description: "",
    payee: "",
    amount: "",
    tax: "0",
    paid: "0",
  };
  const emptyInvoice = {
    customerName: "",
    date: today(),
    dueDate: today(),
    items: [{ name: "", quantity: 1, price: "", tax: "5" }],
  };
  const [form, setForm] = useState(emptyExpense),
    [invoiceForm, setInvoiceForm] = useState(emptyInvoice),
    [receipt, setReceipt] = useState({ amount: "", method: "cash" }),
    [voidReason, setVoidReason] = useState("");
  useEffect(() => {
    setEditor(null);
    setPayment(null);
    setVoidTarget(null);
    setBillTypeDraft(null);
    setError("");
  }, [data.outlet.id]);
  const refresh = () => {
    daily.refresh();
    expenses.refresh();
    invoices.refresh();
    purchases.refresh();
  };
  const closeEditor = useCallback(() => {
    if (!busy) setEditor(null);
  }, [busy]);
  const closePayment = useCallback(() => {
    if (!busy) setPayment(null);
  }, [busy]);
  const closeVoid = useCallback(() => {
    if (!busy) setVoidTarget(null);
  }, [busy]);
  function openExpense(expense) {
    setForm(
      expense
        ? {
            ...expense,
            amount: (expense.amountPaise / 100).toFixed(2),
            tax: (expense.taxPaise / 100).toFixed(2),
            paid: (expense.paidPaise / 100).toFixed(2),
          }
        : { ...emptyExpense },
    );
    setError("");
    setEditor(expense || "expense");
  }
  async function saveBillType(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await write("/api/expenses/bill-types",{method:"POST",body:{outletId:data.outlet.id,name:cleanExpenseTag(billTypeDraft)}});
      setBillTypeDraft(null);
      expenseTagHistory.refresh();
      onNotice("Bill type saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function saveExpense(event) {
    event.preventDefault();
    setError("");
    const enteredTag = cleanExpenseTag(form.category);
    if (!enteredTag) {
      setError("Choose a bill type.");
      return;
    }
    const category = enteredTag === cleanExpenseTag(editor.category || "")
      ? editor.category
      : expenseTags.find((tag) => expenseTagKey(tag) === expenseTagKey(enteredTag)) ?? enteredTag;
    setBusy(true);
    try {
      const body = {
        outletId: data.outlet.id,
        date: form.date,
        category,
        description: form.description.trim() || category,
        amountPaise: amount(form.amount),
        ...(editor.id ? {
          payee: form.payee.trim(),
          taxPaise: amount(form.tax),
          paidPaise: amount(form.paid),
        } : {}),
      };
      await write(editor.id ? `/api/expenses/${editor.id}` : "/api/expenses", {
        method: editor.id ? "PATCH" : "POST",
        body,
      });
      setEditor(null);
      refresh();
      onNotice("Expense saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function saveInvoice(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await write("/api/invoices", {
        method: "POST",
        body: {
          outletId: data.outlet.id,
          customerName: invoiceForm.customerName,
          date: invoiceForm.date,
          dueDate: invoiceForm.dueDate,
          items: invoiceForm.items.map((line) => ({
            name: line.name,
            quantity: Number(line.quantity),
            pricePaise: amount(line.price),
            taxBps: Math.round(Number(line.tax) * 100),
          })),
        },
      });
      setEditor(null);
      refresh();
      onNotice("Invoice created.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function recordReceipt(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await write(`/api/invoices/${payment.id}/payment`, {
        method: "POST",
        body: {
          outletId: data.outlet.id,
          amountPaise: amount(receipt.amount),
          method: receipt.method,
        },
      });
      setPayment(null);
      refresh();
      onNotice("Invoice receipt recorded.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function voidExpense(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await write(`/api/expenses/${voidTarget.id}`, {
        method: "DELETE",
        body: { outletId: data.outlet.id, reason: voidReason.trim() },
      });
      setVoidTarget(null);
      refresh();
      onNotice("Expense voided; its audit history is retained.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const list = expenses.value?.expenses || [],
    billList = (invoices.value?.invoices || []).filter((invoice) => invoice.date >= from && invoice.date <= to),
    received = (purchases.value?.purchases || []).filter((purchase) => purchase.status === "received" && purchase.date >= from && purchase.date <= to);
  const purchaseTotal = received.reduce((sum, purchase) => sum + purchase.totalPaise, 0);
  const purchasePaid = received.reduce((sum, purchase) => sum + purchase.paidPaise, 0);
  const activeResource = { daily, expenses, invoices, purchases }[tab];
  const invoiceTotal = billList.reduce((sum, row) => sum + row.totalPaise, 0);
  const invoicePaid = billList.reduce((sum, row) => sum + row.paidPaise, 0);
  const searchTerm = expenseSearch.trim().toLowerCase();
  const expenseRows = list.filter((row) => {
    const matchesStatus = expenseStatus === 'all' ||
      (expenseStatus === 'due' ? ['unpaid', 'partial'].includes(row.status) : row.status === expenseStatus);
    return matchesStatus && [row.description, row.category, row.payee].some((value) => value?.toLowerCase().includes(searchTerm));
  });
  return (
    <section className="business-page finance-workspace">
      <Header
        title="Finance & expenses"
        description="Track what comes in, what goes out, and what is still due."
      >
        {tab==="expenses" && mayWrite && <button className="button secondary" onClick={()=>{setError("");setBillTypeDraft("");}}>
          <Plus size={16}/> Add bill type
        </button>}
        {tab === 'purchases' ? mayReadPurchases && (
          <button className="button primary" onClick={() => onNavigate('purchases')}>
            <ShoppingBag size={17} /> Open purchases
          </button>
        ) : mayWrite && (
          <button className="button primary" onClick={() => {
            if (tab !== 'invoices') return openExpense(null);
            setInvoiceForm({ ...emptyInvoice, items: [...emptyInvoice.items] });
            setEditor('invoice');
            setError('');
          }}>
            <Plus size={17} /> {tab === 'invoices' ? 'Create invoice' : 'Add expense'}
          </button>
        )}
      </Header>
      <FinanceSections tab={tab} onSelect={setTab} mayReadPurchases={mayReadPurchases} mayViewDaily={mayViewDaily} />
      <div className="finance-period">
        <strong>Reporting period</strong>
        <span className="finance-update" role="status">{activeResource.loading && activeResource.value ? "Updating saved data…" : ""}</span>
        <div className="finance-period-actions">
          <RefreshButton label="Refresh finance" onClick={activeResource.refresh} disabled={activeResource.loading} loading={activeResource.loading} />
          <RangeControls {...{ range, setRange, preset, setPreset }} />
        </div>
      </div>
      {activeResource.error && activeResource.value && <WorkspaceState remote={activeResource} />}
      {tab === 'daily' && (daily.value ? <FinanceDaily report={daily.value} /> : <WorkspaceState remote={daily} />)}
      {tab === "expenses" && (
        <>
          {expenses.value && <FinanceBalance title="Recorded costs" total={expenses.value.summary.totalPaise}
            paid={expenses.value.summary.paidPaise} due={expenses.value.summary.duePaise}
            paidLabel="Paid expenses" dueLabel="Still due"
            countLabel={list.filter((row) => row.status !== 'void').length + ' expenses including tax and adjustments'} />}
          {expenses.error && !expenses.value ? (
            <Failure error={expenses.error} retry={expenses.refresh} />
          ) : expenses.loading && !expenses.value ? (
            <Spinner />
          ) : (
            <>
            <ExpenseBreakdown rows={list} range={range} />
            <Panel title="Expense register" aside={
              <button className="button secondary" disabled={!expenseRows.length} onClick={() => downloadCsv(
                "Plateora-expenses.csv",
                ["Date", "Category", "Description", "Payee", "Amount INR", "Tax INR", "Total INR", "Paid INR", "Status"],
                expenseRows.map((row) => [row.date, row.category, row.description, row.payee, row.amountPaise / 100,
                  row.taxPaise / 100, row.totalPaise / 100, row.paidPaise / 100, row.status]),
              )}><ArrowDownToLine size={16} /> Export expenses</button>
            }>
              <div className="finance-register-filters">
                <label className="finance-register-search search-control"><Search size={17} />
                  <input aria-label="Search expenses" placeholder="Search expense, payee or category"
                    value={expenseSearch} onChange={(event) => setExpenseSearch(event.target.value)} />
                </label>
                <select aria-label="Expense payment status" value={expenseStatus} onChange={(event) => setExpenseStatus(event.target.value)}>
                  <option value="all">All statuses</option><option value="due">Outstanding</option>
                  <option value="paid">Paid</option><option value="void">Voided</option>
                </select>
                <span>{expenseRows.length} of {list.length} expenses</span>
              </div>
              <div className="business-table-wrap">
                <table className="business-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Expense</th>
                      <th>Payee</th>
                      <th>Total with tax</th>
                      <th>Paid</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expenseRows.map((row) => (
                      <tr key={row.id}>
                        <td>{row.date}</td>
                        <td>
                          <strong>{row.description}</strong>
                          <small>{row.category}</small>
                        </td>
                        <td>{row.payee || "—"}</td>
                        <td>{money(row.totalPaise)}</td>
                        <td>{money(row.paidPaise)}</td>
                        <td>
                          <span
                            className={`business-badge ${row.status === "paid" ? "green" : ""}`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td>
                          <div className="business-actions">
                            <button
                              className="business-icon"
                              disabled={!mayWrite || row.status === "void"}
                              aria-label={`Edit expense ${row.description}`}
                              onClick={() => openExpense(row)}
                            >
                              <Pencil size={15} />
                            </button>
                            <button
                              className="business-icon danger"
                              disabled={!mayWrite || row.status === "void"}
                              aria-label={`Void expense ${row.description}`}
                              onClick={() => {
                                setVoidTarget(row);
                                setVoidReason("");
                                setError("");
                              }}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!list.length && (
                <Empty
                  title="Keep every business cost in view"
                  text="Add salary, rent, electricity, gas, maintenance or your own categories."
                  Icon={Wallet}
                />
              )}
              {list.length > 0 && !expenseRows.length && <Empty title="No matching expenses" text="Try another search or payment status." />}
              <Notice>
                Receive stock ingredients through Purchases. Entering
                the same purchase again as an expense would count its cost
                twice.
              </Notice>
            </Panel>
            </>
          )}
        </>
      )}
      {tab === "invoices" && (
        <>
          {invoices.value && <FinanceBalance title="Invoice value" total={invoiceTotal} paid={invoicePaid}
            due={invoiceTotal - invoicePaid} paidLabel="Receipts recorded" dueLabel="Receivables"
            countLabel={billList.length + ' invoices in this period'} />}
          {invoices.error && !invoices.value ? (
            <Failure error={invoices.error} retry={invoices.refresh} />
          ) : invoices.loading && !invoices.value ? (
            <Spinner />
          ) : (
            <Panel title="Customer invoices">
              <div className="business-table-wrap">
                <table className="business-table">
                  <thead>
                    <tr>
                      <th>Invoice</th>
                      <th>Customer</th>
                      <th>Due date</th>
                      <th>Value</th>
                      <th>Balance</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {billList.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <strong>{row.number}</strong>
                          <small>{row.date}</small>
                        </td>
                        <td>{row.customerName}</td>
                        <td>{row.dueDate}</td>
                        <td>{money(row.totalPaise)}</td>
                        <td>{money(row.totalPaise - row.paidPaise)}</td>
                        <td>
                          <div className="business-actions">
                            <button
                              className="business-icon"
                              aria-label={`Print invoice ${row.number}`}
                              onClick={() =>
                                printTable(
                                  `Invoice ${row.number}`,
                                  [
                                    "Description",
                                    "Quantity",
                                    "Unit price",
                                    "Tax %",
                                  ],
                                  row.items.map((item) => [
                                    item.name,
                                    item.quantity,
                                    money(item.pricePaise),
                                    item.taxBps / 100,
                                  ]),
                                  `${row.customerName} · Total ${money(row.totalPaise)} · Paid ${money(row.paidPaise)}`,
                                )
                              }
                            >
                              <Printer size={16} />
                            </button>
                            {mayWrite && row.paidPaise < row.totalPaise && (
                              <button
                                className="button secondary small"
                                onClick={() => {
                                  setPayment(row);
                                  setReceipt({
                                    amount: (
                                      (row.totalPaise - row.paidPaise) /
                                      100
                                    ).toFixed(2),
                                    method: "cash",
                                  });
                                  setError("");
                                }}
                              >
                                Record receipt
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!billList.length && (
                <Empty
                  title="No customer invoices"
                  text="Create an invoice to track outstanding customer balances."
                />
              )}
              <Notice>
                Invoices and receipts are local records. E-invoicing, banking
                and government filing are not connected.
              </Notice>
            </Panel>
          )}
        </>
      )}
      {tab === "purchases" &&
        (purchases.error && !purchases.value ? (
          <Failure error={purchases.error} retry={purchases.refresh} />
        ) : purchases.loading && !purchases.value ? (
          <Spinner />
        ) : (
          <>
          <FinanceBalance title="Received purchase value" total={purchaseTotal} paid={purchasePaid}
            due={purchaseTotal - purchasePaid} paidLabel="Paid to suppliers" dueLabel="Supplier balance"
            countLabel={received.length + ' received purchases in this period'} />
          <ProductInvestment records={received} />
          <Panel title="Received purchases & supplier balances">
            <div className="business-table-wrap">
              <table className="business-table">
                <thead>
                  <tr>
                    <th>Reference</th>
                    <th>Supplier</th>
                    <th>Date</th>
                    <th>Total</th>
                    <th>Paid</th>
                    <th>Payable</th>
                  </tr>
                </thead>
                <tbody>
                  {received.map((row) => (
                    <tr key={row.id}>
                      <td>{row.number || row.reference || row.id}</td>
                      <td>{row.supplierName || "—"}</td>
                      <td>{row.date || row.receivedAt?.slice(0, 10) || "—"}</td>
                      <td>{money(row.totalPaise)}</td>
                      <td>{money(row.paidPaise)}</td>
                      <td>
                        {money(
                          Math.max(0, row.totalPaise - (row.paidPaise || 0)),
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!received.length && (
              <Empty
                title="No received purchases"
                text="Create and receive a purchase order in Purchases to record stock and supplier dues."
                Icon={ShoppingBag}
              />
            )}
          </Panel>
          </>
        ))}
      {billTypeDraft!==null && <Modal title="Add bill type" onClose={()=>{if (!busy) setBillTypeDraft(null);}}>
        <form className="business-form" onSubmit={saveBillType}>
          <label>Bill type name<input required maxLength={100} value={billTypeDraft} onChange={event=>setBillTypeDraft(event.target.value)}
            placeholder="e.g. Shop rent, electricity or water"/></label>
          {error && <p className="error-message" role="alert">{error}</p>}
          <div className="business-form-footer">
            <button type="button" className="button secondary" disabled={busy} onClick={()=>setBillTypeDraft(null)}>Cancel</button>
            <button className="button primary" type="submit" disabled={busy || !billTypeDraft.trim()}>Save bill type</button>
          </div>
        </form>
      </Modal>}
      {editor && (
        <Modal
          title={
            editor === "invoice"
              ? "Create customer invoice"
              : editor.id
                ? "Edit expense"
                : "Add business expense"
          }
          onClose={closeEditor}
          wide={editor === "invoice"}
        >
          <form
            className="business-form"
            onSubmit={editor === "invoice" ? saveInvoice : saveExpense}
          >
            {editor === "invoice" ? (
              <>
                <div className="business-form-grid">
                  <label>
                    Customer name
                    <input
                      required
                      maxLength={120}
                      value={invoiceForm.customerName}
                      onChange={(event) =>
                        setInvoiceForm({
                          ...invoiceForm,
                          customerName: event.target.value,
                        })
                      }
                    />
                  </label>
                  <label>
                    Invoice date
                    <input
                      type="date"
                      required
                      value={invoiceForm.date}
                      onChange={(event) =>
                        setInvoiceForm({
                          ...invoiceForm,
                          date: event.target.value,
                        })
                      }
                    />
                  </label>
                  <label>
                    Due date
                    <input
                      type="date"
                      required
                      min={invoiceForm.date}
                      value={invoiceForm.dueDate}
                      onChange={(event) =>
                        setInvoiceForm({
                          ...invoiceForm,
                          dueDate: event.target.value,
                        })
                      }
                    />
                  </label>
                </div>
                {invoiceForm.items.map((line, index) => (
                  <div className="business-invoice-line" key={index}>
                    <label>
                      Description
                      <input
                        required
                        aria-label={`Invoice item ${index + 1}`}
                        value={line.name}
                        onChange={(event) =>
                          setInvoiceForm({
                            ...invoiceForm,
                            items: invoiceForm.items.map((item, i) =>
                              i === index
                                ? { ...item, name: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </label>
                    <label>
                      Quantity
                      <input
                        type="number"
                        min="1"
                        step="1"
                        required
                        value={line.quantity}
                        onChange={(event) =>
                          setInvoiceForm({
                            ...invoiceForm,
                            items: invoiceForm.items.map((item, i) =>
                              i === index
                                ? { ...item, quantity: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </label>
                    <label>
                      Unit price (₹)
                      <input
                        type="number"
                        min="0"
                        step=".01"
                        required
                        value={line.price}
                        onChange={(event) =>
                          setInvoiceForm({
                            ...invoiceForm,
                            items: invoiceForm.items.map((item, i) =>
                              i === index
                                ? { ...item, price: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </label>
                    <label>
                      Tax (%)
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step=".01"
                        required
                        value={line.tax}
                        onChange={(event) =>
                          setInvoiceForm({
                            ...invoiceForm,
                            items: invoiceForm.items.map((item, i) =>
                              i === index
                                ? { ...item, tax: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className="business-icon"
                      disabled={invoiceForm.items.length === 1}
                      aria-label={`Remove invoice line ${index + 1}`}
                      onClick={() =>
                        setInvoiceForm({
                          ...invoiceForm,
                          items: invoiceForm.items.filter(
                            (_, i) => i !== index,
                          ),
                        })
                      }
                    >
                      <X size={16} />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="button secondary"
                  onClick={() =>
                    setInvoiceForm({
                      ...invoiceForm,
                      items: [
                        ...invoiceForm.items,
                        { name: "", quantity: 1, price: "", tax: "5" },
                      ],
                    })
                  }
                >
                  <Plus size={16} />
                  Add line
                </button>
              </>
            ) : (
              <>
                <div className="business-form-grid">
                  <label>
                    Date
                    <input
                      required
                      type="date"
                      value={form.date}
                      onChange={(event) =>
                        setForm({ ...form, date: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    Bill type
                    <select
                      required
                      disabled={busy}
                      value={expenseTags.find((tag) => expenseTagKey(tag) === expenseTagKey(form.category)) || ""}
                      onChange={(event) => setForm({ ...form, category: event.target.value })}
                    >
                      <option value="">Choose a bill type</option>
                      {expenseTags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}
                    </select>
                  </label>
                </div>
                {expenseTagHistory.loading && (
                  <p className="inline-note" role="status">Loading bill types…</p>
                )}
                <label>
                  Description (optional)
                  <textarea
                    maxLength={240}
                    rows={2}
                    placeholder="e.g. December rent or two-burner gas stove for the kitchen"
                    value={form.description}
                    onChange={(event) => setForm({ ...form, description: event.target.value })}
                  />
                </label>
                {editor.id && <label>
                  Supplier / payee
                  <input
                    maxLength={120}
                    value={form.payee}
                    onChange={(event) =>
                      setForm({ ...form, payee: event.target.value })
                    }
                  />
                </label>}
                <div className={editor.id ? "business-form-grid three" : undefined}>
                  <label>
                    {editor.id ? "Amount before tax (₹)" : "Amount (₹)"}
                    <input
                      required
                      type="number"
                      min=".01"
                      step=".01"
                      value={form.amount}
                      onChange={(event) =>
                        setForm({ ...form, amount: event.target.value })
                      }
                    />
                  </label>
                  {editor.id && <><label>
                    Tax amount (₹)
                    <input
                      required
                      type="number"
                      min="0"
                      step=".01"
                      value={form.tax}
                      onChange={(event) =>
                        setForm({ ...form, tax: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    Paid (₹)
                    <input
                      required
                      type="number"
                      min="0"
                      step=".01"
                      value={form.paid}
                      onChange={(event) =>
                        setForm({ ...form, paid: event.target.value })
                      }
                    />
                  </label></>}
                </div>
              </>
            )}
            {error && (
              <div className="error-message" role="alert">
                {error}
              </div>
            )}
            <div className="business-form-footer">
              <button
                type="button"
                className="button secondary"
                onClick={closeEditor}
                disabled={busy}
              >
                Cancel
              </button>
              <button className="button primary" disabled={busy}>
                {busy ? (
                  <Spinner label="Saving…" />
                ) : (
                  <>
                    <Check size={16} />
                    Save {editor === "invoice" ? "invoice" : "expense"}
                  </>
                )}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {payment && (
        <Modal
          title={`Record receipt · ${payment.number}`}
          onClose={closePayment}
        >
          <form className="business-form" onSubmit={recordReceipt}>
            <p className="business-outstanding">
              Outstanding{" "}
              <strong>{money(payment.totalPaise - payment.paidPaise)}</strong>
            </p>
            <label>
              Receipt amount (₹)
              <input
                required
                type="number"
                min=".01"
                max={(payment.totalPaise - payment.paidPaise) / 100}
                step=".01"
                value={receipt.amount}
                onChange={(event) =>
                  setReceipt({ ...receipt, amount: event.target.value })
                }
              />
            </label>
            <label>
              Method
              <select
                value={receipt.method}
                onChange={(event) =>
                  setReceipt({ ...receipt, method: event.target.value })
                }
              >
                <option value="cash">Cash</option>
                <option value="upi">UPI</option>
                <option value="card">Card</option>
                <option value="bank">Bank transfer</option>
              </select>
            </label>
            {error && (
              <div className="error-message" role="alert">
                {error}
              </div>
            )}
            <div className="business-form-footer">
              <button className="button primary" disabled={busy}>
                Record receipt
              </button>
            </div>
          </form>
        </Modal>
      )}
      {voidTarget && (
        <Modal title="Void expense" onClose={closeVoid}>
          <form className="business-form" onSubmit={voidExpense}>
            <p>
              {voidTarget.description} ·{" "}
              {money(voidTarget.amountPaise + voidTarget.taxPaise)}
            </p>
            <label>
              Reason
              <input
                required
                minLength={3}
                maxLength={240}
                value={voidReason}
                onChange={(event) => setVoidReason(event.target.value)}
              />
            </label>
            <Notice>
              The expense is removed from active totals; its history remains
              available for audit.
            </Notice>
            {error && (
              <div className="error-message" role="alert">
                {error}
              </div>
            )}
            <div className="business-form-footer">
              <button className="button danger" disabled={busy}>
                Void expense
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}

export function HeadOfficeView({ data, api, onNotice, onRefresh }) {
  const intentIds = useRef(new Map());
  const write = (path, options) =>
    writeIntent(api, intentIds.current, path, options);
  const remote = useRemote(api, `/api/head-office?outletId=${data.outlet.id}`),
    [selected, setSelected] = useState([]),
    [targets, setTargets] = useState([]),
    [channels, setChannels] = useState(["dine-in"]),
    [prices, setPrices] = useState({}),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    setSelected([]);
    setTargets([]);
    setPrices({});
    setError("");
  }, [data.outlet.id]);
  const toggle = (values, setter, value) =>
    setter(
      values.includes(value)
        ? values.filter((item) => item !== value)
        : [...values, value],
    );
  async function publish() {
    setBusy(true);
    setError("");
    try {
      const result = await write("/api/head-office/publish", {
        method: "POST",
        body: {
          outletId: data.outlet.id,
          targetOutletIds: targets,
          itemIds: selected,
          channels,
          priceUpdates: selected
            .filter((id) => prices[id] !== undefined)
            .map((itemId) => ({ itemId, pricePaise: amount(prices[itemId]) })),
        },
      });
      remote.refresh();
      await onRefresh();
      onNotice(
        `Published to ${targets.length} outlet${targets.length === 1 ? "" : "s"}. External channels remain queued until connected.`,
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const value = remote.value;
  return (
    <section className="business-page">
      <Header
        title="Head office"
        description="Manage one catalog across authorized outlets and sales channels."
      />
      {remote.error ? (
        <Failure error={remote.error} retry={remote.refresh} />
      ) : !value ? (
        <Spinner />
      ) : (
        <>
          <div className="business-two-column">
            <Panel title="Publish menu to outlets">
              <div className="business-check-grid">
                {value.outlets
                  .filter((outlet) => outlet.id !== data.outlet.id)
                  .map((outlet) => (
                    <label key={outlet.id}>
                      <input
                        type="checkbox"
                        checked={targets.includes(outlet.id)}
                        onChange={() => toggle(targets, setTargets, outlet.id)}
                      />
                      <Building2 size={17} />
                      {outlet.name}
                    </label>
                  ))}
              </div>
              {value.outlets.length < 2 && (
                <Notice>
                  Add another outlet before publishing a shared menu.
                </Notice>
              )}
            </Panel>
            <Panel title="Update prices in channels">
              <div className="business-check-grid">
                {value.channels.map((channel) => (
                  <label key={channel.id}>
                    <input
                      type="checkbox"
                      checked={channels.includes(channel.id)}
                      onChange={() => toggle(channels, setChannels, channel.id)}
                    />
                    {channel.label}
                    <span
                      className={`business-badge ${channel.connected ? "green" : ""}`}
                    >
                      {channel.connected ? "Local" : "Not connected"}
                    </span>
                  </label>
                ))}
              </div>
            </Panel>
          </div>
          <Panel
            title={`Source catalog · ${data.outlet.name}`}
            aside={<span>{selected.length} selected</span>}
          >
            <div className="business-table-wrap">
              <table className="business-table">
                <thead>
                  <tr>
                    <th>
                      <input
                        aria-label="Select all menu items"
                        type="checkbox"
                        checked={
                          value.menu.length > 0 &&
                          selected.length === value.menu.length
                        }
                        onChange={(event) =>
                          setSelected(
                            event.target.checked
                              ? value.menu.map((item) => item.id)
                              : [],
                          )
                        }
                      />
                    </th>
                    <th>Item name</th>
                    <th>Short code</th>
                    <th>Category</th>
                    <th>Price (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  {value.menu.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <input
                          aria-label={`Select ${item.name} for publishing`}
                          type="checkbox"
                          checked={selected.includes(item.id)}
                          onChange={() =>
                            toggle(selected, setSelected, item.id)
                          }
                        />
                      </td>
                      <td>
                        <strong>{item.name}</strong>
                      </td>
                      <td>{item.code || "—"}</td>
                      <td>{item.category}</td>
                      <td>
                        <input
                          className="business-price-input"
                          aria-label={`Publish price for ${item.name}`}
                          type="number"
                          min=".01"
                          step=".01"
                          value={
                            prices[item.id] ??
                            (item.pricePaise / 100).toFixed(2)
                          }
                          onChange={(event) =>
                            setPrices({
                              ...prices,
                              [item.id]: event.target.value,
                            })
                          }
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          {error && (
            <div className="error-message" role="alert">
              {error}
            </div>
          )}
          <div className="business-sticky-actions">
            <span>Menu history on existing bills will be preserved.</span>
            <button
              className="button primary"
              disabled={
                busy || !selected.length || !targets.length || !channels.length
              }
              onClick={publish}
            >
              {busy ? (
                <Spinner label="Publishing…" />
              ) : (
                <>
                  <Send size={16} />
                  Publish selected items
                </>
              )}
            </button>
          </div>
          <Notice>
            Local outlet menus are updated in Plateora. Swiggy/Zomato publication
            requires an approved, configured provider integration; it is not
            sent by this local build.
          </Notice>
        </>
      )}
    </section>
  );
}

export function DeliveryView({ data, api, onNotice, onRefresh }) {
  const intentIds = useRef(new Map());
  const write = (path, options) =>
    writeIntent(api, intentIds.current, path, options);
  const remote = useRemote(api, `/api/delivery?outletId=${data.outlet.id}`),
    [filter, setFilter] = useState("all"),
    [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  useEffect(() => setError(""), [data.outlet.id]);
  async function mutate(id, status, extra = {}) {
    setBusy(id);
    setError("");
    try {
      await write(`/api/delivery/${id}/status`, {
        method: "POST",
        body: { outletId: data.outlet.id, status, ...extra },
      });
      remote.refresh();
      await onRefresh();
      onNotice(`Delivery order ${status}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }
  async function simulate(provider) {
    setBusy(provider);
    setError("");
    try {
      await write("/api/delivery/simulate", {
        method: "POST",
        body: { outletId: data.outlet.id, provider },
      });
      remote.refresh();
      onNotice("Sample order received in the inbox.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }
  const rows = (remote.value?.orders || []).filter(
    (row) => filter === "all" || row.provider === filter,
  );
  return (
    <section className="business-page">
      <Header
        title="Online ordering"
        description="Accept orders, send preparation tickets, and track handover in one workspace."
      >
        <span className="business-badge amber">Integration preview</span>
      </Header>
      <div className="business-provider-grid">
        {["swiggy", "zomato", "website"].map((provider) => (
          <div className="business-provider" key={provider}>
            <div>
              <Radio size={20} />
              <strong className="business-capitalize">
                {provider === "website" ? "Own website" : provider}
              </strong>
              <span className="business-badge">Simulation</span>
            </div>
            <p>Live provider access is not configured.</p>
            <button
              className="button secondary"
              disabled={!!busy}
              onClick={() => simulate(provider)}
            >
              <Plus size={15} />
              Receive sample order
            </button>
          </div>
        ))}
      </div>
      <div className="business-filter-bar">
        <TabBar
          tabs={[
            ["all", "All orders"],
            ["swiggy", "Swiggy"],
            ["zomato", "Zomato"],
            ["website", "Website"],
          ]}
          value={filter}
          onChange={setFilter}
        />
        <RefreshButton label="Refresh delivery inbox" onClick={remote.refresh} />
      </div>
      {error && (
        <div className="error-message" role="alert">
          {error}
        </div>
      )}
      {remote.error ? (
        <Failure error={remote.error} retry={remote.refresh} />
      ) : remote.loading && !remote.value ? (
        <Spinner />
      ) : (
        <div className="business-delivery-grid">
          {rows.map((order) => (
            <article className="business-delivery-ticket" key={order.id}>
              <header>
                <span className={`business-provider-tag ${order.provider}`}>
                  {order.provider}
                </span>
                <span className="business-badge">
                  {order.status.replaceAll("_", " ")}
                </span>
              </header>
              <div className="business-delivery-title">
                <strong>{order.externalId}</strong>
                <span>
                  {new Date(order.createdAt).toLocaleTimeString("en-IN", {
                    timeZone: "Asia/Kolkata",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
              <p>{order.customerName}</p>
              <div className="business-delivery-items">
                {order.items.map((item, index) => (
                  <div key={item.id || index}>
                    <b>{item.quantity}×</b>
                    <span>{item.name}</span>
                  </div>
                ))}
              </div>
              <div className="business-delivery-total">
                <span>Total</span>
                <strong>{money(order.totalPaise)}</strong>
              </div>
              <footer>
                {order.status === "pending" ? (
                  <>
                    <button
                      className="button secondary"
                      disabled={!!busy}
                      onClick={() => mutate(order.id, "rejected")}
                    >
                      Reject
                    </button>
                    <button
                      className="button primary"
                      disabled={!!busy}
                      onClick={() => mutate(order.id, "accepted")}
                    >
                      <Check size={15} />
                      Accept order
                    </button>
                    <button className="button secondary" disabled={!!busy} onClick={() => mutate(order.id,'accepted',{fulfillment:'prepacked',reason:'Staff confirmed all items are already prepared and packed.'})}>Already packed · accept as ready</button>
                  </>
                ) : ["accepted", "preparing"].includes(order.status) ? (
                  <button
                    className="button primary"
                    disabled={!!busy}
                    onClick={() => mutate(order.id, "ready")}
                  >
                    Mark food ready
                  </button>
                ) : order.status === "ready" ? (
                  <button
                    className="button secondary"
                    disabled={!!busy}
                    onClick={() => mutate(order.id, "dispatched")}
                  >
                    Hand to delivery partner
                  </button>
                ) : order.status === "dispatched" ? (
                  <button
                    className="button secondary"
                    disabled={!!busy}
                    onClick={() => mutate(order.id, "delivered")}
                  >
                    Confirm delivered
                  </button>
                ) : (
                  <span className="business-muted">
                    {order.status === "rejected"
                      ? "Order rejected"
                      : "Delivery complete"}
                  </span>
                )}
              </footer>
              {order.fulfillment === 'prepacked' && <small className="business-prepacked-note">All items confirmed prepared and packed · kitchen skipped</small>}
              <small className="business-simulation">
                Simulated order · no external provider message is sent
              </small>
            </article>
          ))}
        </div>
      )}
      {!remote.loading && !rows.length && (
        <Empty
          title="Your order inbox is clear"
          text="Receive a sample order above to test acceptance through the kitchen and dispatch."
          Icon={ShoppingBag}
        />
      )}
      <Notice>
        Accept orders to Kitchen for preparation, or choose Already packed when every item is ready. Prepared orders can go directly to delivery handover.
      </Notice>
    </section>
  );
}
