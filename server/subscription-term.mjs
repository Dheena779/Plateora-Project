export const SUBSCRIPTION_TERMS = [
  [1, '1 month'], [3, '3 months'], [6, '6 months'], [12, '1 year'],
];

const indiaCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});
export const indiaDay = value => indiaCalendar.format(new Date(value));

export function subscriptionValidThrough(today, months, currentExpiry) {
  const start = new Date((currentExpiry >= today ? currentExpiry : today) + 'T00:00:00Z');
  if (currentExpiry >= today) start.setUTCDate(start.getUTCDate() + 1);
  const day = start.getUTCDate();
  const next = new Date(start);
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + months);
  const lastDay = new Date(next);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  next.setUTCDate(Math.min(day, lastDay.getUTCDate()) - 1);
  return next.toISOString().slice(0, 10);
}

export function subscriptionTermPrice(plan, months = plan?.validityMonths) {
  if (!plan) return null;
  return plan.termPrices?.[months] ?? (months === plan.validityMonths ? plan.pricePaise : null);
}
