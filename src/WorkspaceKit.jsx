import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, ArrowUpRight } from "lucide-react";
import { money } from "./business-data.js";
import useLiveVersion from "./useLiveVersion.js";
import DateRangePicker, {presetRange} from "./DateRangePicker.jsx";
import "./workspace-experience.css";
export function useWorkspace(api, path) {
  const live = useLiveVersion();
  const [version, setVersion] = useState(0);
  const [state, setState] = useState({ path, value: null, loading: true, error: "" });
  const refresh = useCallback(() => setVersion((value) => value + 1), []);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    setState((previous) => ({ path, value: previous.path === path ? previous.value : null, loading: true, error: "" }));
    api(path, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setState({ path, value, loading: false, error: "" });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        const mayKeepData = !error.status || error.status >= 500;
        setState((previous) => ({ path, value: mayKeepData && previous.path === path ? previous.value : null, loading: false, error: error.message }));
      });
    return () => controller.abort();
  }, [api, path, version, live]);
  return { ...(path && state.path === path ? state : { value: null, loading: Boolean(path), error: "" }), refresh };
}
export const dayShift = (day, n) =>
  new Date(Date.parse(day + "T00:00:00Z") + n * 86400000)
    .toISOString()
    .slice(0, 10);
export const dateRange = presetRange;
export function RangeControls({ range, setRange, preset, setPreset, maxDays }) {
  return <DateRangePicker {...{range,setRange,preset,setPreset,maxDays}} />;
}

export function WorkspaceState({ remote }) {
  if (remote.error && remote.value) {
    return <div className="wx-refresh-notice" role="status">
      <span>Showing the last loaded data. {remote.error}</span>
      <button className="button secondary" onClick={remote.refresh}><RefreshCw size={16} /> Retry</button>
    </div>;
  }
  if (remote.error)
    return (
      <div className="wx-state" role="alert">
        <h3>Couldn’t load this view</h3>
        <p>{remote.error}</p>
        <button className="button secondary" onClick={remote.refresh}>
          <RefreshCw size={16} />
          Try again
        </button>
      </div>
    );
  if (!remote.value)
    return (
      <div className="wx-state" role="status">
        Loading your workspace…
      </div>
    );
  return null;
}
export function Metric({ label, value, detail, icon: Icon, tone = "blue" }) {
  return (
    <article className={`wx-metric ${tone}`}>
      <div className="wx-metric-top">
        <span>{label}</span>
        {Icon && (
          <i>
            <Icon size={18} />
          </i>
        )}
      </div>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </article>
  );
}
export function Panel({ title, subtitle, children, action, className = "" }) {
  return (
    <section className={`wx-panel ${className}`}>
      <header>
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}
export function Empty({ children = "No records for this period." }) {
  return <div className="wx-empty">{children}</div>;
}
export function Bars({
  rows,
  name = "name",
  value = "value",
  moneyValues = true,
}) {
  const max = Math.max(1, ...rows.map((row) => Math.abs(row[value])));
  return rows.length ? (
    <div className="wx-bars">
      {rows.map((row, i) => (
        <div className="wx-bar-row" key={row.id || row[name] || i}>
          <div>
            <span>{row[name]}</span>
            <strong>{moneyValues ? money(row[value]) : row[value]}</strong>
          </div>
          <div className="wx-track">
            <i
              style={{
                width: `${Math.max(0, (Math.abs(row[value]) / max) * 100)}%`,
                background: `var(--wx-chart-${(i % 3) + 1})`,
              }}
            />
          </div>
          {row.orders !== undefined && <small>{row.orders} orders</small>}
        </div>
      ))}
    </div>
  ) : (
    <Empty />
  );
}
export function SalesChart({ rows, service = "all" }) {
  const key =
    {
      all: "salesPaise",
      "dine-in": "dineInPaise",
      takeaway: "takeawayPaise",
      delivery: "deliveryPaise",
    }[service] || "salesPaise";
  const buckets =
    rows.length > 31
      ? Array.from({ length: Math.ceil(rows.length / 7) }, (_, i) => {
          const group = rows.slice(i * 7, i * 7 + 7);
          return {
            date: group[0].date,
            [key]: group.reduce((s, r) => s + (r[key] || 0), 0),
            orders: group.reduce((s, r) => s + r.orders, 0),
          };
        })
      : rows;
  const max = Math.max(1, ...buckets.map((r) => Math.abs(r[key] || 0)));
  return (
    <>
      <div
        className="wx-chart"
        role="img"
        aria-label={`Sales from ${rows[0]?.date || "start"} through ${rows.at(-1)?.date || "end"}. Detailed values in the table below.`}
      >
        {buckets.map((r, i) => (
          <div className="wx-chart-column" key={r.date}>
            <div className="wx-column-space">
              <span
                style={{
                  height: `${Math.max(r[key] ? 2 : 0, (Math.abs(r[key] || 0) / max) * 100)}%`,
                }}
                title={`${r.date}: ${money(r[key] || 0)}`}
              />
            </div>
            <small>
              {i % Math.max(1, Math.ceil(buckets.length / 8)) === 0
                ? r.date.slice(5)
                : ""}
            </small>
          </div>
        ))}
      </div>
      <details className="wx-data">
        <summary>
          View chart data <ArrowUpRight size={13} />
        </summary>
        <div className="wx-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Sales</th>
                <th>Paid orders</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.date}>
                  <td>{r.date}</td>
                  <td>{money(r[key] || 0)}</td>
                  <td>{r.orders}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
export function Progress({ value }) {
  return (
    <span className="wx-progress">
      <i style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
      <b>{value}%</b>
    </span>
  );
}
