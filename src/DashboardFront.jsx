import React from "react";
import AdaptiveActions from "./AdaptiveActions.jsx";
import { ArrowRight, BookOpen, ChefHat, ClipboardList, Coins, LayoutGrid, Package, Receipt, ShoppingBag, Truck, Utensils, Wallet } from "lucide-react";
import { hasPlanFeature } from "../server/plan-features.mjs";
import { money } from "./business-data.js";
import "./dashboard-front.css";

function canUse(data, feature, write = false) {
  return hasPlanFeature(data.user, feature) && (data.user.role === "owner" || !!data.user.permissions?.[feature]?.[write ? "write" : "read"]);
}

const greetingHour = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Kolkata',hour:'numeric',hourCycle:'h23'});
export function dashboardGreeting(name, now = new Date()) {
  const hour = Number(greetingHour.format(now));
  return `Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}, ${name || 'team'}`;
}

export function DashboardHeading({ data, title, description, children, now, personal = false }) {
  return (
    <header className="dash-heading">
      <div>
        <p className="dash-location">{personal ? data.outlet.name : dashboardGreeting(data.user.name, now)}</p>
        <h1>{title}</h1>
        <p className="dash-description">{description}</p>
      </div>
      <AdaptiveActions className="dash-heading-actions wx-actions" moreLabel="More dashboard actions">{children}</AdaptiveActions>
    </header>
  );
}

export function DashboardSummary({ amount, breakdown, tiles, data, onNavigate }) {
  const showOrders = canUse(data, "billing");
  const showKitchen = canUse(data, "kitchen");
  const open = showOrders ? (data.orders || []).filter((order) => order.status === "open") : [];
  const activeKitchen = showKitchen ? (data.kitchenTickets || []).filter((ticket) => ["pending", "preparing"].includes(ticket.kitchenStatus)) : [];
  const watch = [
    ...(showOrders ? [{ label: "Open bills", count: open.length, detail: `${money(open.reduce((sum, order) => sum + order.totalPaise, 0))} awaiting payment`, route: "orders", Icon: Receipt }] : []),
    ...(showKitchen ? [{ label: "Kitchen tickets", count: activeKitchen.length, detail: "Pending or preparing", route: "kitchen", Icon: ChefHat }] : []),
    ...(data.lowStock > 0 && canUse(data, 'inventory') ? [{ label: 'Low stock', count: data.lowStock, detail: 'Materials at or below their minimum', route: 'inventory', Icon: Package }] : []),
    ...(data.openTaskCount != null && canUse(data, 'tasks') ? [{ label: 'Open team tickets', count: data.openTaskCount, detail: 'Tasks and issues awaiting completion', route: 'tasks', Icon: ClipboardList }] : []),
  ];
  return (
    <div className="dash-summary-grid">
      <div className="dash-overview-metrics">
      <section className="dash-sales-tile" aria-label="Sales summary">
        <div className="dash-sales-heading"><h2>Net billed sales</h2><Coins size={22} aria-hidden="true" /></div>
        <strong className="dash-sales-amount">{money(amount)}</strong>
        <dl className="dash-sales-breakdown">
          {breakdown.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      </section>
      {tiles && <dl className="dash-kpis">{tiles.map(({ label, value, detail, Icon, metric }) => (
        <div key={label} className="dash-kpi" data-metric={metric}>
          <dt>{label}</dt><span className="dash-icon" aria-hidden="true"><Icon size={19} /></span>
          <dd>{value}</dd><small>{detail}</small>
        </div>
      ))}</dl>}
      </div>
      <div className="dash-service-grid">
      {watch.length > 0 && (
        <section className="dash-live" aria-label="Live service">
          <header><h2>Live service</h2><p>{data.outlet.name} · Current activity</p></header>
          <div className="dash-live-list">
            {watch.map(({ label, count, detail, route, Icon }) => (
              <button type="button" key={route} onClick={() => onNavigate(route)}>
                <span className="dash-icon"><Icon size={18} aria-hidden="true" /></span>
                <span className="dash-live-copy"><strong>{label}</strong><small>{detail}</small></span>
                <b>{count}</b><ArrowRight size={16} className="dash-arrow" aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>
      )}
      <DashboardShortcuts data={data} onNavigate={onNavigate} />
      </div>
    </div>
  );
}

export function DashboardShortcuts({ data, onNavigate }) {
  const links = [
    { route: "pos", feature: "billing", write: true, label: "Start a bill", Icon: LayoutGrid },
    { route: "tables", feature: "tables", label: "Floor & tables", Icon: Utensils },
    { route: "inventory", feature: "inventory", label: "Check stock", Icon: Package },
    { route: "purchases", feature: "purchases", label: "Open purchases", Icon: Truck },
    { route: "finance", feature: "expenses", label: "Open finance", Icon: Wallet },
    { route: "orders", feature: "billing", label: "Orders & receipts", Icon: ShoppingBag },
    { route: "menu", feature: "menu", label: "Menu & availability", Icon: BookOpen },
    { route: "reports", feature: "reports", label: "Reports & GST", Icon: Receipt },
  ].filter(({ feature, write }) => canUse(data, feature, write));
  if (!links.length) return null;
  return (
    <nav className="dash-shortcuts" aria-label="Daily shortcuts">
      <h2>Daily shortcuts</h2>
      <div>{links.map(({ route, label, Icon }) => (
        <button type="button" key={route} onClick={() => onNavigate(route)}>
          <Icon size={18} aria-hidden="true" /><span>{label}</span><ArrowRight className="dash-arrow" size={16} aria-hidden="true" />
        </button>
      ))}</div>
    </nav>
  );
}
