// Deterministic, read-only reporting intents. No remote AI service or SQL generation.
export const QUESTION_EXAMPLES = [
  "What are sales today?",
  "What was profit last month?",
  "Show expenses this month",
  "Highest selling items this week",
  "Lowest selling items this month",
  "Compare sales this month with last month",
  "Show tax this month",
  "What is the average bill value?",
];
const shift = (day, n) =>
  new Date(Date.parse(day + "T00:00:00Z") + n * 86400000)
    .toISOString()
    .slice(0, 10);
export function questionPlan(question, today, fallback) {
  const q = String(question || "")
    .trim()
    .toLowerCase();
  if (!q || q.length > 500)
    return { error: "Enter a business question of up to 500 characters." };
  let from = fallback?.from || today,
    to = fallback?.to || today;
  const month = today.slice(0, 7) + "-01";
  if (
    /compar|versus|\bvs\b/.test(q) &&
    /this month/.test(q) &&
    /last month/.test(q)
  ) {
    from = month;
    to = today;
  } else if (/last month|previous month/.test(q)) {
    to = shift(month, -1);
    from = to.slice(0, 7) + "-01";
  } else if (/this month|current month/.test(q)) {
    from = month;
    to = today;
  } else if (/yesterday/.test(q)) from = to = shift(today, -1);
  else if (/last week|previous week/.test(q)) {
    const start = shift(
      today,
      -((new Date(today + "T00:00:00Z").getUTCDay() + 6) % 7),
    );
    to = shift(start, -1);
    from = shift(start, -7);
  } else if (/this week/.test(q)) {
    from = shift(
      today,
      -((new Date(today + "T00:00:00Z").getUTCDay() + 6) % 7),
    );
    to = today;
  } else if (/today/.test(q)) from = to = today;
  const explicit = q.match(
    /(\d{4}-\d{2}-\d{2})\s+(?:to|through|until)\s+(\d{4}-\d{2}-\d{2})/,
  );
  if (explicit) [from, to] = explicit.slice(1);
  let intent;
  if (/retention|unique customer|number of customers/.test(q))
    intent = "customers";
  else if (/profit|margin/.test(q)) intent = "profit";
  else if (/lowest|least|worst|slow.*sell/.test(q)) intent = "lowItems";
  else if (/highest|best|top|most.*sell/.test(q)) intent = "topItems";
  else if (/average|avg|ticket size/.test(q)) intent = "average";
  else if (/tax|cgst|sgst|gst/.test(q)) intent = "tax";
  else if (/expense|spent|spend/.test(q)) intent = "expenses";
  else if (/purchase|investment/.test(q)) intent = "purchases";
  else if (/payment|cash|card|upi/.test(q)) intent = "payments";
  else if (/sales|revenue|business|collection|orders/.test(q)) intent = "sales";
  if (!intent)
    return {
      error:
        "I can answer questions about sales, recorded profit, expenses, purchases, tax, payments, average bills and selling items. Try one of the suggestions.",
    };
  return {
    intent,
    intents: [
      [/retention|unique customer|number of customers/, "customers"],
      [/profit|margin/, "profit"],
      [/lowest|least|worst|slow.*sell/, "lowItems"],
      [/highest|best|top|most.*sell/, "topItems"],
      [/average|avg|ticket size/, "average"],
      [/tax|cgst|sgst|gst/, "tax"],
      [/expense|spent|spend/, "expenses"],
      [/purchase|investment/, "purchases"],
      [/payment|cash|card|upi/, "payments"],
      [/sales|revenue|collection|orders/, "sales"],
    ]
      .filter(([pattern]) => pattern.test(q))
      .map(([, value]) => value)
      .filter(
        (value, index, list) =>
          !(
            value === "sales" &&
            list.some((v) => ["topItems", "lowItems", "average"].includes(v))
          ),
      )
      .slice(0, 6),
    from,
    to,
    compare: /compar|versus|\bvs\b|growth/.test(q),
    question: String(question).trim(),
  };
}
const metric = (label, value, format = "money") => ({ label, value, format });
export function businessAnswer(plan, report, previous) {
  if (plan.intents?.length > 1)
    return {
      mode: "local",
      title: "Your business summary",
      period: { from: report.from, to: report.to },
      generatedAt: report.generatedAt,
      text: "Here are the supported parts of your question, calculated from the same saved reporting period.",
      sections: plan.intents.map((intent) =>
        businessAnswer({ ...plan, intent, intents: [] }, report, previous),
      ),
    };
  const s = report.summary,
    result = {
      mode: "local",
      title: "Business insight",
      period: { from: report.from, to: report.to },
      generatedAt: report.generatedAt,
      metrics: [],
      rows: [],
      text: "",
      notes: [],
      daily: [],
    };
  switch (plan.intent) {
    case "customers":
      result.title = "Customer insights";
      result.text =
        "Unique customer counts and retention cannot be calculated reliably from customer names alone. Stable customer identifiers are not recorded on these bills.";
      break;
    case "profit":
      result.title = "Recorded operating result";
      result.metrics = [
        metric("Recorded operating result", s.operatingProfitPaise),
        metric("Net sales", s.netSalesPaise),
        metric("Recorded recipe cost", s.cogsPaise),
        metric("Recorded expenses", s.expensesPaise),
      ];
      result.text =
        "Net sales − recorded recipe cost − recorded expenses + net round-off. This is an estimate, not an audited net profit.";
      result.notes.push(report.costBasis.note);
      break;
    case "expenses":
      result.title = "Recorded expenses";
      result.metrics = [
        metric("Expenses", s.expensesPaise),
        metric("Outstanding payables", s.payablesPaise),
      ];
      result.text =
        "Recorded non-void expenses in this period. Payables also include outstanding received purchases.";
      break;
    case "purchases":
      result.title = "Inventory investment";
      result.metrics = [metric("Received purchases", s.purchasesPaise)];
      result.text =
        "Received purchases dated by supplier bill date, or receipt date when no bill date is available. Purchases are not automatically cost of food sold.";
      break;
    case "tax":
      result.title = "Recorded sales tax";
      result.metrics = [
        metric("Net recorded tax", s.netTaxPaise),
        metric("Original sales tax", s.taxPaise),
        metric("Credited tax", s.creditedTaxPaise || 0),
      ];
      result.text =
        "Recorded sales tax less local credits issued in this period. Use Reports & tax for the detailed GST breakdown and filing review.";
      break;
    case "average":
      result.title = "Average bill value";
      result.metrics = [
        metric("Average paid bill", s.avgBillPaise),
        metric("Paid orders", s.orders, "number"),
      ];
      result.text =
        "Original paid bill totals divided by paid order count. This is per bill; it is not per unique customer.";
      break;
    case "topItems":
    case "lowItems":
      result.title =
        plan.intent === "topItems"
          ? "Highest selling items"
          : "Lowest selling items";
      result.rows = [...report.topItems]
        .filter((r) => r.quantity - (r.creditedQuantity || 0) > 0)
        .sort(
          (a, b) =>
            (plan.intent === "topItems" ? -1 : 1) *
              (a.quantity -
                (a.creditedQuantity || 0) -
                (b.quantity - (b.creditedQuantity || 0))) ||
            a.name.localeCompare(b.name),
        )
        .slice(0, 10)
        .map((r) => ({
          name: r.name,
          quantity: r.quantity - (r.creditedQuantity || 0),
          value: r.revenuePaise,
        }));
      result.text =
        "Ranked by net quantity sold after local credits. Items with no sales in the period are not included.";
      break;
    case "payments":
      result.title = "Payment breakdown";
      result.rows = report.byPayment.map((r) => ({
        name: r.method,
        quantity: r.count,
        value: r.totalPaise,
      }));
      result.text =
        "Original recorded receipts on paid closed bills. Local credits are not proof of a cash or bank refund.";
      break;
    default:
      result.title = "Sales performance";
      result.metrics = [
        metric("Net billed sales", s.netBilledPaise),
        metric("Paid orders", s.orders, "number"),
        metric("Average paid bill", s.avgBillPaise),
      ];
      result.text =
        "Paid closed bills, less local credits issued in this period. Net billed sales include recorded tax.";
      result.daily = report.daily;
  }
  if (previous) {
    const value = s.netBilledPaise,
      old = previous.summary.netBilledPaise;
    result.metrics.push(metric("Previous period net sales", old));
    result.comparison = {
      from: previous.from,
      to: previous.to,
      changePaise: value - old,
      changePercent:
        old > 0 ? Math.round(((value - old) / old) * 10000) / 100 : null,
    };
    result.notes.push(
      "Sales comparison uses net billed sales including tax. A percentage is unavailable when the previous value is zero or negative.",
    );
  }
  result.notes.push(
    "Asia/Kolkata · saved records available to your account · read-only local analysis.",
  );
  return result;
}
