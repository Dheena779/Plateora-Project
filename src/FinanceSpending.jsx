import React, { useMemo, useState } from "react";
import { ArrowDownToLine, ShoppingBag, Wallet } from "lucide-react";
import { downloadCsv, money } from "./business-data.js";
import { Empty, Metric, Panel } from "./WorkspaceKit.jsx";
import "./finance-workspace.css";

const quantity = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });
const averageCost = (row) => Math.round(row.subtotalPaise * 1000 / row.quantityMilli);

function groupInvestment(purchases, materialId) {
  const results = new Map();
  for (const purchase of purchases) {
    for (const item of purchase.items) {
      if (materialId && item.materialId !== materialId) continue;
      const key = `${item.materialId}:${item.unit}`;
      const entry = results.get(key) ?? {
        key,
        name: item.name,
        unit: item.unit,
        quantityMilli: 0,
        subtotalPaise: 0,
        taxPaise: 0,
        totalPaise: 0,
      };
      entry.quantityMilli += item.quantityMilli;
      entry.subtotalPaise += item.lineTotalPaise;
      entry.taxPaise += item.taxPaise;
      entry.totalPaise += item.totalPaise;
      results.set(key, entry);
    }
  }
  return [...results.values()].sort((left, right) => right.totalPaise - left.totalPaise || left.name.localeCompare(right.name));
}

export function ProductInvestment({ records }) {
  const [materialId, setMaterialId] = useState("");
  const materials = useMemo(() => {
    const items = new Map();
    for (const purchase of records) {
      for (const item of purchase.items) items.set(item.materialId, item.name);
    }
    return [...items.entries()].sort((left, right) => left[1].localeCompare(right[1]));
  }, [records]);
  const rows = useMemo(() => groupInvestment(records, materialId), [records, materialId]);
  const lineInvestment = rows.reduce((total, row) => total + row.totalPaise, 0);
  const tax = rows.reduce((total, row) => total + row.taxPaise, 0);

  function exportInvestment() {
    downloadCsv(
      "Plateora-product-investment.csv",
      ["Product", "Quantity received", "Unit", "Average cost before tax INR", "Line subtotal INR", "Tax INR", "Line total INR"],
      rows.map((row) => [row.name, row.quantityMilli / 1000, row.unit, averageCost(row) / 100,
        row.subtotalPaise / 100, row.taxPaise / 100, row.totalPaise / 100]),
    );
  }

  return (
    <Panel className="finance-investment" title="Product investment" subtitle="Received purchase lines by inventory material">
      <div className="finance-investment-toolbar">
        <label className="business-select">
          Product
          <select value={materialId} onChange={(event) => setMaterialId(event.target.value)}>
            <option value="">All products</option>
            {materialId && !materials.some(([id]) => id === materialId) && <option value={materialId}>Selected product outside this period</option>}
            {materials.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <button className="button secondary" onClick={exportInvestment} disabled={!rows.length}>
          <ArrowDownToLine size={16} /> Export products
        </button>
      </div>
      <div className="finance-investment-metrics">
        <Metric label="Product cost" value={money(lineInvestment)} detail="Purchase lines including tax" icon={ShoppingBag} />
        <Metric label="Tax on purchase lines" value={money(tax)} detail="Included in the product cost" icon={Wallet} tone="amber" />
      </div>
      {rows.length ? (
        <div className="business-table-wrap">
          <table className="business-table finance-investment-table">
            <thead><tr><th scope="col">Product</th><th scope="col">Received</th><th scope="col">Average cost per unit</th><th scope="col">Tax</th><th scope="col">Total invested</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row">{row.name}</th>
                  <td>{quantity.format(row.quantityMilli / 1000)} {row.unit}</td>
                  <td>{money(averageCost(row))}</td>
                  <td>{money(row.taxPaise)}</td>
                  <td><strong>{money(row.totalPaise)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Empty>No matching products received in this period.</Empty>}
      <p className="finance-panel-note">Average unit cost excludes tax. Bill round-off appears in the supplier totals below.</p>
    </Panel>
  );
}
