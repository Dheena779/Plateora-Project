import React, { useState } from 'react';
import { ArrowDownToLine, CalendarDays, CircleAlert, Package, Receipt, TrendingUp } from 'lucide-react';
import { downloadCsv, money } from './business-data.js';
import './finance-daily.css';

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
});
const count = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });
const percent = new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 2 });
const showDate = value => value ? dateFormat.format(new Date(`${value}T00:00:00Z`)) : '';

export function FinanceDaily({ report }) {
  const [showAllItems, setShowAllItems] = useState(false);
  if (!report) return null;

  const { summary, topItems = [], expenseBreakdown = [], expenseRecords = [], purchaseRecords = [] } = report;
  const from = report.period?.from ?? report.from;
  const to = report.period?.to ?? report.to;
  const periodLabel = from === to ? showDate(from) : `${showDate(from)} – ${showDate(to)}`;
  const loss = summary.operatingProfitPaise < 0;
  const resultLabel = loss ? 'Recorded operating loss' : 'Recorded operating profit';
  const margin = summary.operatingMarginPercent == null ? null : percent.format(summary.operatingMarginPercent / 100);
  const reconciliation = [
    ['Net sales before GST', summary.netSalesPaise],
    ['Net bill round-off', summary.netRoundOffPaise ?? summary.roundOffPaise],
    ['Recorded food cost', -summary.cogsPaise],
    ['Recorded wastage cost', -summary.wasteCostPaise],
    ['Operating expenses', -summary.expensesPaise],
  ];
  const checkoutTotals = [
    ['Total discounts', summary.discountPaise],
    ['Net round-off', summary.netRoundOffPaise ?? summary.roundOffPaise],
    ['Amount collected', summary.totalCollectedPaise],
  ];
  const visibleItems = showAllItems ? topItems : topItems.slice(0, 8);
  const totalExpense = expenseBreakdown.reduce((sum, { totalPaise }) => sum + totalPaise, 0);

  function exportCloseout() {
    const exportValue = amount => amount / 100;
    const result = [
      ...reconciliation,
      ...checkoutTotals.filter(([label]) => label !== 'Net round-off'),
      ['Operating result', summary.operatingProfitPaise],
      ['GST after credits', summary.netTaxPaise ?? summary.taxPaise],
      ['Net billed amount', summary.netBilledPaise ?? summary.totalCollectedPaise],
      ['Inventory purchases', summary.purchasesPaise],
      ['Total purchases and expenses', summary.totalSpendingPaise],
      ['Paid toward purchase bills', summary.purchasePaidPaise],
      ['Purchase bills due', summary.purchaseDuePaise],
      ['Expenses paid', summary.expensePaidPaise],
      ['Expenses due', summary.expenseDuePaise],
    ];
    downloadCsv(`plateora-closeout-${from}${from === to ? '' : `-to-${to}`}.csv`, [
      'From', 'Through', 'Section', 'Name', 'Amount (INR)', 'Sold quantity', 'Credited quantity', 'Paid (INR)', 'Due (INR)', 'Entries', 'Margin (%)',
      'Record date', 'Category', 'Payee', 'Reference', 'Tax (INR)',
    ], [
      ...result.map(([label, amount]) => [from, to, 'Closeout', label, exportValue(amount)]),
      [from, to, 'Closeout', 'Operating margin', '', '', '', '', '', '', summary.operatingMarginPercent],
      [from, to, 'Closeout', 'Paid bills with zero recorded food cost', '', '', '', '', '', summary.missingCostOrders],
      [from, to, 'Closeout', 'Waste entries with zero recorded cost', '', '', '', '', '', summary.unvaluedWasteEntries],
      ...topItems.map(item => [from, to, 'Sold items', item.name, exportValue(item.revenuePaise), item.quantity, item.creditedQuantity ?? 0]),
      ...expenseBreakdown.map(expense => [from, to, 'Expense categories', expense.category, exportValue(expense.totalPaise), '', '', exportValue(expense.paidPaise), exportValue(expense.duePaise), expense.count]),
      ...expenseRecords.map(expense=>[from,to,'Expense records',expense.description,exportValue(expense.totalPaise),'','',exportValue(expense.paidPaise),exportValue(expense.totalPaise-expense.paidPaise),'','',expense.date,expense.category,expense.payee,'',exportValue(expense.taxPaise)]),
      ...purchaseRecords.map(purchase=>[from,to,'Purchase bills',purchase.reference,exportValue(purchase.totalPaise),'','',exportValue(purchase.paidPaise),exportValue(purchase.totalPaise-purchase.paidPaise),'','',purchase.date,'Inventory',purchase.payee,purchase.reference,exportValue(purchase.taxPaise)]),
    ].map(row=>Array.from({length:16},(_,index)=>row[index]??'')));
  }

  return <section className="finance-daily" aria-label="Daily closeout">
    <div className="finance-daily-header">
      <div>
        <h2>Daily closeout</h2>
        <p><CalendarDays size={16} aria-hidden="true" />{periodLabel} <span>· India time</span></p>
      </div>
      <button type="button" className="button secondary" onClick={exportCloseout}><ArrowDownToLine size={18} aria-hidden="true" />Export closeout CSV</button>
    </div>

    <div className="finance-daily-result">
      <div className="finance-daily-result-main">
        <span className="finance-daily-icon finance-daily-icon-result"><TrendingUp size={22} aria-hidden="true" /></span>
        <div className="finance-daily-result-value">
          <div>{resultLabel}</div>
          <strong>{money(summary.operatingProfitPaise)}</strong>
          <p>{margin == null ? 'Margin unavailable without positive net sales' : <><b>{margin}</b> operating margin</>}</p>
        </div>
      </div>
      <dl className="finance-daily-result-details">
        <div><dt>Net billed amount</dt><dd>{money(summary.netBilledPaise ?? summary.totalCollectedPaise)}</dd></div>
        <div><dt>Paid bills</dt><dd>{count.format(summary.orders)}</dd></div>
        <div><dt>GST after credits</dt><dd>{money(summary.netTaxPaise ?? summary.taxPaise)}</dd></div>
      </dl>
    </div>

    <dl className="finance-checkout-totals" aria-label="Checkout totals">
      {checkoutTotals.map(([label, amount]) => <div className="finance-daily-panel" key={label}>
        <dt>{label}</dt><dd>{label === 'Net round-off' && amount > 0 ? '+' : ''}{money(amount)}</dd>
      </div>)}
    </dl>
    <div className="finance-daily-grid finance-daily-grid-balance">
      <article className="finance-daily-panel">
        <header className="finance-daily-panel-head">
          <span className="finance-daily-icon"><Receipt size={20} aria-hidden="true" /></span>
          <div><h3>Income to operating result</h3><p>After discounts and bill credits</p></div>
        </header>
        <dl className="finance-daily-lines">
          {reconciliation.map(([label, amount]) => <div key={label}><dt>{label}</dt><dd>{money(amount)}</dd></div>)}
          <div className="finance-daily-line-total"><dt>{resultLabel}</dt><dd>{money(summary.operatingProfitPaise)}</dd></div>
        </dl>
      </article>

      <aside className="finance-daily-side" aria-label="Purchases and recorded cost coverage">
        <div className="finance-daily-panel finance-daily-investment">
          <header className="finance-daily-panel-head">
            <span className="finance-daily-icon"><Package size={20} aria-hidden="true" /></span>
            <div><h3>Inventory purchases</h3><p>Groceries and other goods received</p></div>
          </header>
          <strong>{money(summary.purchasesPaise)}</strong>
          <p>Purchase spending is tracked separately. The operating result uses recorded food and wastage costs.</p>
          <dl className="finance-daily-lines">
            <div><dt>Paid toward these purchases</dt><dd>{money(summary.purchasePaidPaise)}</dd></div>
            <div><dt>Supplier balance due</dt><dd>{money(summary.purchaseDuePaise)}</dd></div>
            <div><dt>Purchases plus operating expenses</dt><dd>{money(summary.totalSpendingPaise)}</dd></div>
          </dl>
        </div>
        <div className="finance-daily-cost-note">
          <CircleAlert size={19} aria-hidden="true" />
          <div>
            <strong>{summary.missingCostOrders > 0 ? `${count.format(summary.missingCostOrders)} ${summary.missingCostOrders === 1 ? 'bill has' : 'bills have'} zero recorded food cost` : 'Recorded cost coverage'}</strong>
            <p>The result reflects saved costs. Historical recipe and ingredient costs may be incomplete.</p>
            {summary.unvaluedWasteEntries > 0 && <p>{count.format(summary.unvaluedWasteEntries)} waste {summary.unvaluedWasteEntries === 1 ? 'entry has' : 'entries have'} zero recorded cost.</p>}
          </div>
        </div>
      </aside>
    </div>

    <div className="finance-daily-grid finance-daily-grid-detail">
      <article className="finance-daily-panel">
        <header className="finance-daily-panel-head finance-daily-table-head">
          <div><h3>Sold items</h3><p>Quantities on paid bills and net sales before GST</p></div>
        </header>
        {visibleItems.length ? <>
          <table className="finance-daily-sold">
            <thead><tr><th scope="col">Item</th><th scope="col">Sold</th><th scope="col">Net sales</th></tr></thead>
            <tbody>{visibleItems.map(item => <tr key={item.name}>
              <th scope="row">{item.name}{item.creditedQuantity > 0 && <small>{count.format(item.creditedQuantity)} credited</small>}</th>
              <td>{count.format(item.quantity)}</td><td>{money(item.revenuePaise)}</td>
            </tr>)}</tbody>
          </table>
          {topItems.length > 8 && <div className="finance-daily-more">
            <button type="button" className="button secondary" onClick={() => setShowAllItems(!showAllItems)} aria-expanded={showAllItems}>
              {showAllItems ? 'Show fewer items' : `Show all ${count.format(topItems.length)} items`}
            </button>
          </div>}
        </> : <p className="finance-daily-empty">No item sales or credits recorded for this period.</p>}
      </article>

      <article className="finance-daily-panel">
        <header className="finance-daily-panel-head finance-daily-table-head">
          <div><h3>Expense categories</h3><p>Recorded spending and remaining balances</p></div>
        </header>
        <dl className="finance-daily-expense-summary">
          <div><dt>Paid</dt><dd>{money(summary.expensePaidPaise)}</dd></div>
          <div><dt>Due</dt><dd>{money(summary.expenseDuePaise)}</dd></div>
        </dl>
        {expenseBreakdown.length ? <ul className="finance-daily-expense-list">
          {expenseBreakdown.map(item => <li key={item.category}>
            <div><strong>{item.category}</strong><b>{money(item.totalPaise)}</b></div>
            <div className="finance-daily-expense-track" aria-hidden="true"><i style={{ width: `${totalExpense > 0 ? 100 * item.totalPaise / totalExpense : 0}%` }} /></div>
            <div className="finance-daily-expense-meta"><span>{money(item.paidPaise)} paid</span><span>{money(item.duePaise)} due</span></div>
          </li>)}
        </ul> : <p className="finance-daily-empty">No expenses recorded for this period.</p>}
      </article>
    </div>
  </section>;
}

export default FinanceDaily;
