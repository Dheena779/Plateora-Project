import {hasPlanFeature} from './plan-features.mjs';
import { randomUUID } from "node:crypto";
import { permissionsFor } from './v02-schema.mjs';
import {taxableForOrder,lineTaxable} from './restaurant-service.mjs';
import {appendAnalyticsCredits} from './bill-credit-reports.mjs';
import {questionPlan,businessAnswer,QUESTION_EXAMPLES} from './business-questions.mjs';

export function createFinanceRoutes(ctx, d) {
  const {
    db,
    fail,
    text,
    enumValue,
    command,
    audit,
    localDate,
    allowedOutlets,
    outletFor,
  } = ctx;
  const categories = [
    "Ingredients",
    "Rent",
    "Utilities",
    "Salary",
    "Electricity / EB",
    "Gas",
    "Packaging",
    "Maintenance",
    "Marketing",
    "Transport",
    "Other",
  ];
  const between = (day, from, to) => day >= from && day <= to;
  function analytics(user, params, { closeout = false } = {}) {
    const today = localDate(Date.now());
    const from = d.date(
        params.get("from") || (closeout ? today : localDate(Date.now() - 29 * 86400000)),
        "from",
      ),
      to = d.date(params.get("to") || today, "to");
    if (from > to || Date.parse(to) - Date.parse(from) > 731 * 86400000)
      fail(400, "Choose an ordered date range of at most two years.");
    const outletId = params.get("outletId"),
      outlets =
        outletId === "all" ? allowedOutlets(user) : [outletFor(user, outletId)],
      ids = new Set(outlets.map((o) => o.id));
    const history = db
      .prepare(
        "SELECT * FROM orders WHERE status='closed' AND payment_status='paid'",
      )
      .all()
      .filter((o) => ids.has(o.outlet_id) && (!closeout || o.source !== 'simulation'));
    const paid = history.filter((o) =>
      between(localDate(o.paid_at ?? o.created_at), from, to),
    );
    const expenses = !hasPlanFeature(user,"expenses") ? [] : db
      .prepare("SELECT * FROM expenses WHERE status<>'void'")
      .all()
      .filter((e) => ids.has(e.outlet_id) && between(e.date, from, to));
    const purchases = !hasPlanFeature(user,"purchases") ? [] : db
      .prepare("SELECT * FROM purchase_orders WHERE status='received'")
      .all()
      .filter(
        (p) =>
          ids.has(p.outlet_id) && between(p.bill_date??localDate(p.received_at), from, to),
      );
    const invoices = !hasPlanFeature(user,"expenses") ? [] : db
      .prepare("SELECT * FROM invoices")
      .all()
      .filter((i) => ids.has(i.outlet_id) && between(i.date, from, to));
    const sum = (rows, key) => rows.reduce((s, r) => s + r[key], 0),
      gross = sum(paid, "subtotal_paise"),
      discount = sum(paid, "discount_paise"),
      tax = sum(paid, "tax_paise"),
      collected = sum(paid, "total_paise"),
      cogs = sum(paid, "cogs_paise"),
      rewards = sum(paid, "loyalty_points") * 100,
      netSales = paid.reduce((total, order) => total + taxableForOrder(order), 0) - rewards,
      expenseTotal = expenses.reduce(
        (s, e) => s + e.amount_paise + e.tax_paise + (e.round_off_paise||0),
        0,
      );
    const summary = {
      grossSalesPaise: gross,
      discountPaise: discount,
      netSalesPaise: netSales,
      rewardsRedeemedPaise: rewards,
      taxPaise: tax,
      roundOffPaise:sum(paid,"round_off_paise"),
      totalCollectedPaise: collected,
      orders: paid.length,
      avgBillPaise: paid.length ? Math.round(collected / paid.length) : 0,
      purchasesPaise: sum(purchases, "total_paise"),
      expensesPaise: expenseTotal,
      payablesPaise:
        purchases.reduce((s, p) => s + p.total_paise - p.paid_paise, 0) +
        expenses.reduce(
          (s, e) => s + e.amount_paise + e.tax_paise + (e.round_off_paise||0) - e.paid_paise,
          0,
        ),
      receivablesPaise: invoices.reduce(
        (s, i) => s + i.total_paise - i.paid_paise,
        0,
      ),
      cogsPaise: cogs,
      grossProfitPaise: netSales - cogs,
      operatingProfitPaise: netSales - cogs - expenseTotal + sum(paid,"round_off_paise"),
    };
    const daily = [];
    for (
      let timestamp = Date.parse(from + "T00:00:00Z");
      timestamp <= Date.parse(to + "T00:00:00Z");
      timestamp += 86400000
    ) {
      const date = new Date(timestamp).toISOString().slice(0, 10),
        orders = paid.filter(
          (o) => localDate(o.paid_at ?? o.created_at) === date,
        );
      daily.push({
        date,
        salesPaise: sum(orders, "total_paise"),
        dineInPaise: sum(orders.filter(o=>o.order_type==='dine-in'),'total_paise'),
        takeawayPaise: sum(orders.filter(o=>o.order_type==='takeaway'),'total_paise'),
        deliveryPaise: sum(orders.filter(o=>o.order_type==='delivery'),'total_paise'),
        discountPaise: sum(orders,'discount_paise'),
        orders: orders.length,
        expensesPaise: expenses
          .filter((e) => e.date === date)
          .reduce((s, e) => s + e.amount_paise + e.tax_paise + (e.round_off_paise||0), 0),
        purchasesPaise: sum(
          purchases.filter((p) => (p.bill_date??localDate(p.received_at)) === date),
          "total_paise",
        ),
      });
    }
    const channels = new Map(),
      years = new Map(),
      taxGroups = new Map(),
      items = new Map(),
      payments = new Map(),
      slotMap = new Map(
        [
          "Breakfast (06–11)",
          "Lunch (11–16)",
          "Evening (16–20)",
          "Dinner (20–06)",
        ].map((slot) => [slot, { slot, salesPaise: 0, orders: 0 }]),
      );
    let nonTaxablePaise = 0;
    for (const order of history) {
      const year = Number(
          localDate(order.paid_at ?? order.created_at).slice(0, 4),
        ),
        entry = years.get(year) ?? { year, salesPaise: 0, orders: 0 };
      entry.salesPaise += order.total_paise;
      entry.orders++;
      years.set(year, entry);
    }
    for (const order of paid) {
      const channel = order.channel || order.source,
        entry = channels.get(channel) ?? { channel, salesPaise: 0, orders: 0 };
      entry.salesPaise += order.total_paise;
      entry.orders++;
      channels.set(channel, entry);
      const hour = Number(
        new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Kolkata",
          hour: "2-digit",
          hourCycle: "h23",
        }).format(new Date(order.paid_at ?? order.created_at)),
      );
      const slot =
        hour >= 6 && hour < 11
          ? "Breakfast (06–11)"
          : hour >= 11 && hour < 16
            ? "Lunch (11–16)"
            : hour >= 16 && hour < 20
              ? "Evening (16–20)"
              : "Dinner (20–06)";
      slotMap.get(slot).salesPaise += order.total_paise;
      slotMap.get(slot).orders++;
      for (const line of db
        .prepare("SELECT * FROM order_items WHERE order_id=?")
        .all(order.id)) {
        const net = lineTaxable(line),
          key = `${localDate(order.paid_at ?? order.created_at).slice(0, 7)}:${line.tax_bps}`;
        if (line.tax_bps === 0) nonTaxablePaise += net;
        const group = taxGroups.get(key) ?? {
          month: key.slice(0, 7),
          rateBps: line.tax_bps,
          taxablePaise: 0,
          taxPaise: 0,
          salesPaise: 0,
        };
        group.taxablePaise += net;
        group.taxPaise += line.tax_paise;
        group.salesPaise += net + line.tax_paise;
        taxGroups.set(key, group);
        const item = items.get(line.name) ?? {
          name: line.name,
          quantity: 0,
          revenuePaise: 0,
        };
        item.quantity += line.quantity;
        item.revenuePaise += net - (line.packaging_taxable_paise || 0);
        items.set(line.name, item);
      }
      for (const payment of db
        .prepare("SELECT * FROM order_payments WHERE order_id=?")
        .all(order.id)) {
        const p = payments.get(payment.method) ?? {
          method: payment.method,
          totalPaise: 0,
          count: 0,
        };
        p.totalPaise += payment.amount_paise;
        p.count++;
        payments.set(p.method, p);
      }
    }
    const report = {
      from,
      to,
      summary,
      generatedAt:new Date().toISOString(),
      timezone:'Asia/Kolkata',
      scope:{outletIds:[...ids],includesSimulation:paid.some(o=>o.source==='simulation')},
      costBasis:{estimated:true,note:'Uses recorded recipe and batch costs, item cost estimates where applicable, and recorded expenses. Missing costs, wastage, depreciation and unrecorded expenses can overstate the result. Inventory purchases are shown separately.'},
      services:['dine-in','takeaway','delivery'].map(type=>({type,orders:paid.filter(o=>o.order_type===type).length,salesPaise:sum(paid.filter(o=>o.order_type===type),'total_paise')})),
      taxComponents:{cgstPaise:sum(paid,'cgst_paise'),sgstPaise:sum(paid,'sgst_paise'),unallocatedTaxPaise:sum(paid,'unallocated_tax_paise')},
      daily,
      channels: [...channels.values()],
      outlets: outlets.map((outlet) => {
        const list = paid.filter((o) => o.outlet_id === outlet.id),
          sales = sum(list, "total_paise");
        return {
          id: outlet.id,
          name: outlet.name,
          salesPaise: sales,
          orders: list.length,
          avgBillPaise: list.length ? Math.round(sales / list.length) : 0,
          taxPaise:sum(list,'tax_paise'),
          discountPaise:sum(list,'discount_paise'),
          expensesPaise:expenses.filter(e=>e.outlet_id===outlet.id).reduce((s,e)=>s+e.amount_paise+e.tax_paise+(e.round_off_paise||0),0),
        };
      }),
      timeSlots: [...slotMap.values()],
      yearly: [...years.values()].sort((a, b) => a.year - b.year),
      tax: [...taxGroups.values()].sort(
        (a, b) => a.month.localeCompare(b.month) || a.rateBps - b.rateBps,
      ),
      nonTaxablePaise,
      topItems: [...items.values()].sort(
        (a, b) => b.revenuePaise - a.revenuePaise,
      ),
      byPayment: [...payments.values()],
    };
    const result=appendAnalyticsCredits(db,report,ids,from,to,{includeSimulation:!closeout});
    if (closeout) {
      const expenseCategories = new Map();
      for (const expense of expenses) {
        const category = expense.category.trim();
        const key = category.toLowerCase();
        const group = expenseCategories.get(key) ?? { category, totalPaise: 0, paidPaise: 0, duePaise: 0, count: 0 };
        const total = expense.amount_paise + expense.tax_paise + (expense.round_off_paise || 0);
        group.totalPaise += total;
        group.paidPaise += expense.paid_paise;
        group.duePaise += total - expense.paid_paise;
        group.count++;
        expenseCategories.set(key, group);
      }
      const wasteFor = db.prepare(`
        SELECT w.created_at, w.quantity * b.unit_cost_paise AS cost_paise
        FROM cooking_wastage AS w JOIN cooking_batches AS b ON b.id = w.batch_id AND b.outlet_id = w.outlet_id
        WHERE w.outlet_id = ?
        UNION ALL
        SELECT created_at, cost_paise FROM stock_movements WHERE outlet_id = ? AND type = 'wastage'
      `);
      const waste = outlets.flatMap(({ id }) => wasteFor.all(id, id))
        .filter((row) => between(localDate(row.created_at), from, to));
      summary.wasteCostPaise = sum(waste, 'cost_paise');
      summary.operatingProfitPaise -= summary.wasteCostPaise;
      summary.operatingMarginPercent = summary.netSalesPaise > 0
        ? Math.round(summary.operatingProfitPaise * 10000 / summary.netSalesPaise) / 100
        : null;
      summary.netRoundOffPaise = summary.roundOffPaise - summary.creditedRoundOffPaise;
      summary.expensePaidPaise = sum(expenses, 'paid_paise');
      summary.expenseDuePaise = summary.expensesPaise - summary.expensePaidPaise;
      summary.purchasePaidPaise = sum(purchases,'paid_paise');
      summary.purchaseDuePaise = summary.purchasesPaise - summary.purchasePaidPaise;
      summary.totalSpendingPaise = summary.purchasesPaise + summary.expensesPaise;
      summary.missingCostOrders = paid.filter((order) => order.cogs_paise === 0).length;
      summary.unvaluedWasteEntries = waste.filter((row) => row.cost_paise === 0).length;
      return {
        from, to, timezone: result.timezone, scope: result.scope, summary,
        topItems: result.topItems,
        expenseRecords: expenses.map(d.expenseShape).sort((a,b)=>a.date.localeCompare(b.date)||a.description.localeCompare(b.description)),
        purchaseRecords: permissionsFor(user).purchases.read ? purchases.map(purchase => {
          const supplier = db.prepare('SELECT name FROM suppliers WHERE id=? AND outlet_id=?').get(purchase.supplier_id,purchase.outlet_id);
          return { date:purchase.bill_date ?? localDate(purchase.received_at), reference:purchase.reference, payee:supplier?.name ?? '', totalPaise:purchase.total_paise, paidPaise:purchase.paid_paise, taxPaise:purchase.tax_paise };
        }).sort((a,b)=>a.date.localeCompare(b.date)||a.reference.localeCompare(b.reference)) : [],
        expenseBreakdown: [...expenseCategories.values()].sort((a, b) => b.totalPaise - a.totalPaise || a.category.localeCompare(b.category)),
      };
    }
    for(const row of result.outlets){row.netTaxPaise=row.taxPaise-(row.creditedTaxPaise||0);row.billsCredited=row.creditNotes||0;}
    result.taxComponents.netCgstPaise=result.taxComponents.cgstPaise-(result.summary.creditedCgstPaise||0);
    result.taxComponents.netSgstPaise=result.taxComponents.sgstPaise-(result.summary.creditedSgstPaise||0);
    result.taxComponents.netUnallocatedTaxPaise=result.taxComponents.unallocatedTaxPaise-(result.summary.creditedUnallocatedTaxPaise||0);
    result.customerBasis={available:false,note:'Stable customer identifiers are not recorded. Names cannot establish unique customers or retention.'};
    return result;
  }
  return function finance({ method, path, body, user, outlet, params }) {
    if(path==='/api/business-insights'&&method==='GET'){
      d.permission(user,'reports');
      const question=params.get('question')||'';
      const plan=questionPlan(question,localDate(Date.now()),{from:params.get('from'),to:params.get('to')});
      if(plan.error)return {mode:'local',supported:false,text:plan.error,suggestions:QUESTION_EXAMPLES};
      const query=new URLSearchParams(params);query.set('from',plan.from);query.set('to',plan.to);
      const report=analytics(user,query);let previous;
      if(plan.compare){const prior=new URLSearchParams(query);const start=Date.parse(plan.from+'T00:00:00Z'),length=Date.parse(plan.to+'T00:00:00Z')-start+86400000;const lastMonthEnd=new Date(Date.parse(plan.to.slice(0,7)+'-01T00:00:00Z')-86400000).toISOString().slice(0,10);const monthly=/this month.*last month|last month.*this month/i.test(question);prior.set('from',monthly?lastMonthEnd.slice(0,7)+'-01':new Date(start-length).toISOString().slice(0,10));prior.set('to',monthly?lastMonthEnd:new Date(start-86400000).toISOString().slice(0,10));previous=analytics(user,prior);}
      return {supported:true,...businessAnswer(plan,report,previous),suggestions:QUESTION_EXAMPLES};
    }
    if (path === "/api/analytics" && method === "GET") {
      d.permission(user, "reports");
      return analytics(user, params);
    }
    if (path === "/api/expenses/closeout" && method === "GET") {
      d.permission(user, "reports");
      return analytics(user, params, { closeout: true });
    }
    if (path === "/api/expenses/bill-types" && method === "POST") {
      return command(user,outlet.id,"expense.bill-type.created",body,()=>{
        const name=text(body.name,"bill type",100).replace(/\s+/gu," ");
        const existing=db.prepare("SELECT name FROM expense_bill_types WHERE outlet_id=? AND name=?").get(outlet.id,name);
        if (existing) return {name:existing.name};
        const id=randomUUID();
        db.prepare("INSERT INTO expense_bill_types VALUES (?,?,?)").run(id,outlet.id,name);
        audit(user,outlet.id,"expense.bill-type.created",id);
        return {name};
      });
    }
    if (path === "/api/expenses" && method === "GET") {
      if (params.get("tagsOnly") === "1") {
        const expenseTags = db.prepare(`
          SELECT MIN(TRIM(category)) AS category
          FROM (
            SELECT category FROM expenses WHERE outlet_id=? AND status<>'void'
            UNION ALL
            SELECT name FROM expense_bill_types WHERE outlet_id=?
          )
          WHERE TRIM(category)<>''
          GROUP BY TRIM(category) COLLATE NOCASE
          ORDER BY category COLLATE NOCASE
        `).all(outlet.id,outlet.id).map(({category}) => category);
        return { expenseTags };
      }
      const from = params.get("from")
          ? d.date(params.get("from"))
          : "0000-01-01",
        to = params.get("to") ? d.date(params.get("to")) : "9999-12-31";
      const expenses = db
          .prepare(
            "SELECT * FROM expenses WHERE outlet_id=? AND date>=? AND date<=? ORDER BY date DESC,created_at DESC",
          )
          .all(outlet.id, from, to)
          .map(d.expenseShape),
        active = expenses.filter((e) => e.status !== "void");
      return {
        expenses,
        categories,
        summary: {
          totalPaise: active.reduce((s, e) => s + e.totalPaise, 0),
          paidPaise: active.reduce((s, e) => s + e.paidPaise, 0),
          duePaise: active.reduce((s, e) => s + e.totalPaise - e.paidPaise, 0),
          count: active.length,
        },
      };
    }
    if (
      (path === "/api/expenses" && method === "POST") ||
      (/^\/api\/expenses\/[^/]+$/.test(path) &&
        ["PATCH", "DELETE"].includes(method))
    ) {
      return command(user, outlet.id, `expense.${path}.${method}`, body, () => {
        const existing =
          method !== "POST"
            ? d.scoped("expenses", path.split("/").pop(), outlet.id)
            : null;
        if (existing?.status === "void")
          fail(409, "A voided expense cannot be changed.");
        if (method === "DELETE") {
          db.prepare(
            "UPDATE expenses SET status='void',void_reason=?,updated_at=? WHERE id=?",
          ).run(text(body.reason, "reason", 500), d.now(), existing.id);
          audit(user, outlet.id, "expense.voided", existing.id);
          return {
            expense: d.expenseShape(
              d.scoped("expenses", existing.id, outlet.id),
            ),
          };
        }
        const value = {
          date: d.date(body.date ?? existing?.date),
          category: text(body.category ?? existing?.category, "category", 100),
          description: text(
            body.description ?? existing?.description,
            "description",
            500,
          ),
          payee: text(body.payee ?? existing?.payee ?? "", "payee", 150, true),
          amount: d.money(body.amountPaise ?? existing?.amount_paise),
          tax: d.money(body.taxPaise ?? existing?.tax_paise ?? 0, "taxPaise"),
          paid: d.money(
            body.paidPaise ?? existing?.paid_paise ?? 0,
            "paidPaise",
          ),
        };
        d.money(value.amount+value.tax+(existing?.round_off_paise||0),"expense total");
        if (value.paid > value.amount + value.tax + (existing?.round_off_paise||0))
          fail(400, "Payment exceeds expense total.");
        const id = existing?.id ?? randomUUID(),
          status = d.payableStatus(value.paid, value.amount + value.tax + (existing?.round_off_paise||0));
        if (existing)
          db.prepare(
            "UPDATE expenses SET date=?,category=?,description=?,payee=?,amount_paise=?,tax_paise=?,paid_paise=?,status=?,updated_at=? WHERE id=?",
          ).run(
            value.date,
            value.category,
            value.description,
            value.payee,
            value.amount,
            value.tax,
            value.paid,
            status,
            d.now(),
            id,
          );
        else
          db.prepare(
            "INSERT INTO expenses(id,outlet_id,date,category,description,payee,amount_paise,tax_paise,paid_paise,status,void_reason,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
          ).run(
            id,
            outlet.id,
            value.date,
            value.category,
            value.description,
            value.payee,
            value.amount,
            value.tax,
            value.paid,
            status,
            null,
            d.now(),
            d.now(),
          );
        audit(
          user,
          outlet.id,
          existing ? "expense.updated" : "expense.created",
          id,
        );
        return { expense: d.expenseShape(d.scoped("expenses", id, outlet.id)) };
      });
    }
    if (path === "/api/invoices" && method === "GET") {
      const invoices = db
        .prepare(
          "SELECT * FROM invoices WHERE outlet_id=? ORDER BY date DESC,created_at DESC",
        )
        .all(outlet.id)
        .map(d.invoiceShape);
      return {
        invoices,
        summary: {
          totalPaise: invoices.reduce((s, i) => s + i.totalPaise, 0),
          paidPaise: invoices.reduce((s, i) => s + i.paidPaise, 0),
          duePaise: invoices.reduce(
            (s, i) => s + i.totalPaise - i.paidPaise,
            0,
          ),
          count: invoices.length,
        },
      };
    }
    if (path === "/api/invoices" && method === "POST")
      return command(user, outlet.id, "invoice.create", body, () => {
        if (
          !Array.isArray(body.items) ||
          body.items.length < 1 ||
          body.items.length > 100
        )
          fail(400, "Include between 1 and 100 invoice items.");
        const items = body.items.map((i) => {
          const name = text(i.name, "item name", 150),
            quantity = d.integer(i.quantity, "quantity", 1, 10000),
            price = d.money(i.pricePaise, "pricePaise"),
            rate = d.integer(i.taxBps ?? 500, "taxBps", 0, 10000),
            tax = Math.round((quantity * price * rate) / 10000);
          return {
            name,
            quantity,
            price,
            rate,
            tax,
            total: quantity * price + tax,
          };
        });
        const subtotal = items.reduce((s, i) => s + i.price * i.quantity, 0),
          tax = items.reduce((s, i) => s + i.tax, 0);
        d.money(subtotal + tax, "invoice total");
        const id = randomUUID(),
          number = `INV-${outlet.code}-${db.prepare("SELECT COUNT(*) AS n FROM invoices WHERE outlet_id=?").get(outlet.id).n + 1001}`,
          date = d.date(body.date),
          due = body.dueDate ? d.date(body.dueDate) : null;
        if (due && due < date)
          fail(400, "Due date cannot precede invoice date.");
        db.prepare("INSERT INTO invoices VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(
          id,
          outlet.id,
          number,
          text(body.customerName, "customerName", 150),
          date,
          due,
          subtotal,
          tax,
          subtotal + tax,
          0,
          "unpaid",
          d.now(),
        );
        for (const i of items)
          db.prepare("INSERT INTO invoice_items VALUES (?,?,?,?,?,?,?,?)").run(
            randomUUID(),
            id,
            i.name,
            i.quantity,
            i.price,
            i.rate,
            i.tax,
            i.total,
          );
        audit(user, outlet.id, "invoice.created", id);
        return { invoice: d.invoiceShape(d.scoped("invoices", id, outlet.id)) };
      });
    const paymentMatch = path.match(/^\/api\/invoices\/([^/]+)\/payment$/);
    if (paymentMatch && method === "POST")
      return command(
        user,
        outlet.id,
        `invoice.payment.${paymentMatch[1]}`,
        body,
        () => {
          const invoice = d.scoped("invoices", paymentMatch[1], outlet.id),
            amount = d.integer(body.amountPaise, "amountPaise", 1),
            method = enumValue(
              body.method,
              ["cash", "card", "upi", "bank"],
              "payment method",
            );
          if (invoice.paid_paise + amount > invoice.total_paise)
            fail(409, "Payment exceeds the outstanding invoice balance.");
          db.prepare("INSERT INTO invoice_payments VALUES (?,?,?,?,?)").run(
            randomUUID(),
            invoice.id,
            amount,
            method,
            d.now(),
          );
          db.prepare(
            "UPDATE invoices SET paid_paise=paid_paise+?,status=? WHERE id=?",
          ).run(
            amount,
            d.payableStatus(invoice.paid_paise + amount, invoice.total_paise),
            invoice.id,
          );
          audit(user, outlet.id, "invoice.payment_recorded", invoice.id);
          return {
            invoice: d.invoiceShape(
              d.scoped("invoices", invoice.id, outlet.id),
            ),
          };
        },
      );
    return undefined;
  };
}
