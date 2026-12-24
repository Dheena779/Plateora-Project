import React from 'react';
import { CalendarDays, ChevronRight, CircleCheck, Receipt, ShoppingBag, TrendingUp, Wallet } from 'lucide-react';
import { money } from './business-data.js';
import './finance-overview.css';

const sections = [
  { id: 'daily', label: 'Daily result', description: 'Sales, costs, profit and margin', Icon: TrendingUp },
  { id: 'expenses', label: 'Expenses', description: 'Business spending and unpaid costs', Icon: Wallet },
  { id: 'invoices', label: 'Invoices & receivables', description: 'Customer invoices and amounts to collect', Icon: Receipt },
  { id: 'purchases', label: 'Purchases & payables', description: 'Supplier balances and product investment', Icon: ShoppingBag },
];

export function FinanceSections({ tab, onSelect, mayReadPurchases, mayViewDaily }) {
  const allowed = sections.filter(({ id }) => (id !== 'purchases' || mayReadPurchases) && (id !== 'daily' || mayViewDaily));
  return <div className="finance-section-picker" role="group" aria-label="Workspace sections">
    {allowed.map(({ id, label, description, Icon }) => (
      <button key={id} type="button" aria-label={label} aria-pressed={tab === id} onClick={() => onSelect(id)}>
        <span className="finance-section-icon"><Icon size={21} /></span>
        <span><strong>{label}</strong><small>{description}</small></span>
        <ChevronRight size={17} className="finance-section-chevron" />
      </button>
    ))}
  </div>;
}

export function FinanceBalance({ title, total, paid, due, paidLabel, dueLabel, countLabel }) {
  const settled = total > 0 ? Math.max(0, Math.min(100, Math.round(100 * paid / total))) : 0;
  return <section className="finance-balance" aria-label="Balance overview">
    <div className="finance-balance-leading">
      <span>{title}</span>
      <strong>{money(total)}</strong>
      <small>{countLabel}</small>
    </div>
    <div className="finance-balance-breakdown">
      <dl>
        <div><dt><CircleCheck size={16} />{paidLabel}</dt><dd>{money(paid)}</dd></div>
        <div><dt><CalendarDays size={16} />{dueLabel}</dt><dd>{money(due)}</dd></div>
      </dl>
      <div className="finance-balance-meter" role="meter" aria-label="Share recorded as paid" aria-valuemin={0} aria-valuemax={100} aria-valuenow={settled}>
        <i style={{ width: `${settled}%` }} />
      </div>
      <small>{total > 0 ? `${settled}% of the selected period recorded as paid` : 'No amounts recorded for this period'}</small>
    </div>
  </section>;
}
