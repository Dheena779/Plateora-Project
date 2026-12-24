import RefreshButton from "./RefreshButton.jsx";
import React, { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { money } from "./business-data.js";
import {
  useWorkspace,
  WorkspaceState,
  Panel,
  SalesChart,
  Empty,
  RangeControls,
  dateRange,
} from "./WorkspaceKit.jsx";
import { DashboardHeading, DashboardSummary } from "./DashboardFront.jsx";
export default function CoreDashboard({ data, api, onNavigate, now }) {
  const [range,setRange]=useState(()=>dateRange('today')),[preset,setPreset]=useState('today');
  const remote = useWorkspace(
      api,
      `/api/reports?outletId=${encodeURIComponent(data.outlet.id)}&from=${range[0]}&to=${range[1]}`,
    ),
    report = remote.value,
    s = report?.periodSummary,
    canReadOrders = data.user.role === "owner" || data.user.permissions?.billing?.read,
    open = canReadOrders ? (data.orders || []).filter((order) => order.status === "open") : [];
  return (
    <section className="wx-page wx-core-dashboard dash-report">
      <DashboardHeading data={data} now={now} title="Restaurant dashboard" description="Billed sales and the work still open at this outlet.">
        {data.user.role === "owner" && <button className="button secondary" onClick={() => onNavigate("features")}>
          <ShieldCheck size={16} /> Features & licence
        </button>}
      </DashboardHeading>
      <div className="wx-toolbar dash-toolbar">
        <div className="dash-toolbar-period">
          <RefreshButton label="Refresh overview" onClick={remote.refresh} />
          <RangeControls {...{range,setRange,preset,setPreset}} />
        </div>
      </div>
      <WorkspaceState remote={remote} />
      {report && (
        <>
          <DashboardSummary data={data} onNavigate={onNavigate} amount={s.salesPaise}
            breakdown={[["Orders created", s.createdOrders], ["Average paid bill", money(s.averageBillPaise)]]} />
          <Panel title="Sales during this period" subtitle="Net billed sales from paid bills and local credits">
            <SalesChart rows={report.daily} />
          </Panel>
          {canReadOrders && <Panel
            title="Open orders"
            subtitle="Bills still in service at this outlet"
            action={
              <button
                className="text-button"
                onClick={() => onNavigate("orders")}
              >
                View all orders
              </button>
            }
          >
            <div className="wx-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Bill</th>
                    <th>Service / table</th>
                    <th>Kitchen</th>
                    <th>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {open.slice(0, 8).map((o) => (
                    <tr key={o.id}>
                      <td>{o.number}</td>
                      <td>{o.tableName || o.orderType}</td>
                      <td>{o.kitchenStatus}</td>
                      <td>{money(o.totalPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!open.length && (
              <Empty>
                No open bills. Start a new order when your next guest arrives.
              </Empty>
            )}
          </Panel>}
        </>
      )}
    </section>
  );
}
