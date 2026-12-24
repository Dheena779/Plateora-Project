import { randomUUID } from "node:crypto";
import {allocateBillDiscount} from "./menu-offers.mjs";
import {splitTax,orderLinePackagingRate,orderTaxConfig} from './restaurant-service.mjs';
import { permissionsFor } from "./v02-schema.mjs";

export function createDomain(ctx) {
  const { db, fail, text, localDate } = ctx;
  const now = () => new Date().toISOString();
  const receiptLink = (kind, row) => {
    const receipt = db
      .prepare(
        "SELECT id FROM purchase_bill_drafts WHERE outlet_id=? AND status='received' AND json_extract(received_json,?)=? LIMIT 1",
      )
      .get(row.outlet_id, `$.${kind}`, row.id);
    return {
      receiptDraftId: receipt?.id ?? null,
      imageUrl: receipt
        ? `/api/purchase-bills/${receipt.id}/image?outletId=${encodeURIComponent(row.outlet_id)}`
        : null,
    };
  };
  const integer = (v, name, min = 0, max = 1000000000) => {
    if (!Number.isSafeInteger(v) || v < min || v > max)
      fail(400, `${name} must be an integer between ${min} and ${max}.`);
    return v;
  };
  const money = (v, name = "amountPaise") => integer(v, name, 0, 1000000000);
  const date = (v, name = "date") => {
    if (
      typeof v !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
      !Number.isFinite(Date.parse(v + "T00:00:00Z")) ||
      new Date(v + "T00:00:00Z").toISOString().slice(0, 10) !== v
    )
      fail(400, `Invalid ${name}.`);
    return v;
  };
  const iso = (v, name = "timestamp") => {
    if (typeof v !== "string" || !Number.isFinite(Date.parse(v)))
      fail(400, `Invalid ${name}.`);
    return new Date(v).toISOString();
  };
  const permission = (user, module, write = false) => {
    if (!permissionsFor(user)[module]?.[write ? "write" : "read"])
      fail(
        403,
        `You do not have ${write ? "write" : "read"} access to ${module}.`,
      );
  };
  const scoped = (table, id, outletId) => {
    const row = db
      .prepare(`SELECT * FROM ${table} WHERE id=? AND outlet_id=?`)
      .get(text(id, "id", 160), outletId);
    if (!row) fail(404, "Record not found in this outlet.");
    return row;
  };
  const stock = (id) =>
    db
      .prepare(
        "SELECT COALESCE(SUM(quantity_milli),0) AS quantity FROM stock_movements WHERE material_id=?",
      )
      .get(id).quantity;
  function openOrderStock(outletId) {
    return new Map(db.prepare(
      `SELECT r.material_id, SUM(r.quantity_milli * i.quantity) AS quantity
       FROM orders o JOIN order_items i ON i.order_id=o.id
       JOIN recipes r ON r.menu_item_id=i.menu_item_id
       JOIN materials m ON m.id=r.material_id AND m.tracking_mode='automatic'
       WHERE o.outlet_id=? AND o.status='open' AND o.payment_status='unpaid'
         AND NOT EXISTS (
           SELECT 1 FROM cooking_allocations a JOIN cooking_batches b ON b.id=a.batch_id
           WHERE a.order_item_id=i.id AND b.menu_item_id=i.menu_item_id
         )
       GROUP BY r.material_id`,
    ).all(outletId).map(row => [row.material_id, row.quantity]));
  }

  function materialShape(material, openOrders = openOrderStock(material.outlet_id)) {
    const stockMilli = stock(material.id);
    const committedMilli = openOrders.get(material.id) ?? 0;
    return {
      id: material.id,
      name: material.name,
      unit: material.unit,
      trackingMode: material.tracking_mode,
      stockMilli,
      committedMilli,
      availableMilli: stockMilli - committedMilli,
      minimumMilli: material.minimum_milli,
      unitCostPaise: material.unit_cost_paise,
      stockValuePaise: Math.round(stockMilli * material.unit_cost_paise / 1000),
    };
  }

  function materials(outletId) {
    const openOrders = openOrderStock(outletId);
    return db.prepare("SELECT * FROM materials WHERE outlet_id=? AND active=1 ORDER BY name")
      .all(outletId).map(material => materialShape(material, openOrders));
  }
  function movement(
    outletId,
    materialId,
    type,
    quantity,
    cost = 0,
    note = "",
    orderId = null,
    referenceId = null,
  ) {
    const material = scoped("materials", materialId, outletId);
    integer(quantity, "quantityMilli", -1000000000, 1000000000);
    if (quantity === 0) fail(400, "quantityMilli cannot be zero.");
    money(cost, "costPaise");
    if (stock(materialId) + quantity < 0)
      fail(
        409,
        `Insufficient ${material.name} stock. Receive or adjust stock before continuing.`,
      );
    db.prepare("INSERT INTO stock_movements VALUES (?,?,?,?,?,?,?,?,?,?)").run(
      randomUUID(),
      outletId,
      materialId,
      type,
      quantity,
      cost,
      note,
      orderId,
      referenceId,
      now(),
    );
    if (quantity > 0 && cost > 0)
      db.prepare("UPDATE materials SET unit_cost_paise=? WHERE id=?").run(
        Math.round((cost * 1000) / quantity),
        materialId,
      );
  }
  function consume(order) {
    if (order.inventory_consumed) return;
    const required = db
      .prepare(
        `SELECT r.material_id, SUM(r.quantity_milli * i.quantity) AS quantity
         FROM order_items i JOIN recipes r ON r.menu_item_id=i.menu_item_id
         JOIN materials m ON m.id=r.material_id AND m.tracking_mode='automatic'
         WHERE i.order_id=? AND NOT EXISTS (
           SELECT 1 FROM cooking_allocations a JOIN cooking_batches b ON b.id=a.batch_id
           WHERE a.order_item_id=i.id AND b.menu_item_id=i.menu_item_id
         )
         GROUP BY r.material_id`,
      )
      .all(order.id);
    // Prepared portions already posted their raw ingredients when the batch was cooked.
    // A saved making cost is the full cost for that item. Recipe and batch
    // costs are used only when no making cost was entered.
    let cogs = db.prepare(`SELECT COALESCE(SUM(a.quantity * b.unit_cost_paise), 0) AS cogs
      FROM cooking_allocations a JOIN cooking_batches b ON b.id=a.batch_id
      JOIN order_items i ON i.id=a.order_item_id
      WHERE i.order_id=? AND i.estimated_unit_cost_paise IS NULL`).get(order.id).cogs;
    cogs += db.prepare(`SELECT COALESCE(SUM(i.quantity * i.estimated_unit_cost_paise),0) AS cogs
      FROM order_items i WHERE i.order_id=? AND i.estimated_unit_cost_paise IS NOT NULL`).get(order.id).cogs;
    const recipeCosts = db.prepare(`SELECT r.material_id, SUM(r.quantity_milli * i.quantity) AS quantity
      FROM order_items i JOIN recipes r ON r.menu_item_id=i.menu_item_id
      JOIN materials m ON m.id=r.material_id AND m.tracking_mode='automatic'
      WHERE i.order_id=? AND i.estimated_unit_cost_paise IS NULL AND NOT EXISTS (
        SELECT 1 FROM cooking_allocations a JOIN cooking_batches b ON b.id=a.batch_id
        WHERE a.order_item_id=i.id AND b.menu_item_id=i.menu_item_id
      ) GROUP BY r.material_id`).all(order.id);
    for (const recipe of recipeCosts) {
      const material = scoped("materials", recipe.material_id, order.outlet_id);
      cogs += Math.round((recipe.quantity * material.unit_cost_paise) / 1000);
    }
    for (const r of required) {
      const material = scoped("materials", r.material_id, order.outlet_id);
      if (stock(r.material_id) < r.quantity)
        fail(
          409,
          `Insufficient ${material.name} stock. Receive or adjust stock before settling this order.`,
        );
    }
    for (const r of required) {
      const material = scoped("materials", r.material_id, order.outlet_id);
      movement(
        order.outlet_id,
        r.material_id,
        "consumption",
        -r.quantity,
        Math.round((r.quantity * material.unit_cost_paise) / 1000),
        `Recipe consumption for ${order.number}`,
        order.id,
        order.id,
      );
    }
    db.prepare(
      "UPDATE orders SET inventory_consumed=1,cogs_paise=? WHERE id=?",
    ).run(cogs, order.id);
  }
  function applyRoundOff(orderId, unroundedTotalPaise) {
    money(unroundedTotalPaise, "unrounded total");
    const order = db.prepare("SELECT * FROM orders WHERE id=?").get(orderId);
    let mode = order.round_off_mode ?? "none",
      target = order.round_off_target_paise,
      reason = order.round_off_reason ?? "",
      adjustment = 0;
    if (mode === "nearest")
      adjustment =
        Math.round(unroundedTotalPaise / 100) * 100 - unroundedTotalPaise;
    else if (mode === "manual") {
      // A manual target belongs to the exact bill reviewed by the operator.
      // Editing its financial amounts requires a fresh round-off decision.
      if (order.round_off_basis_paise !== unroundedTotalPaise) {
        mode = "none";
        target = null;
        reason = "";
      } else {
        money(target, "targetPaise");
        adjustment = target - unroundedTotalPaise;
      }
    }
    const points = Math.min(order.loyalty_points || 0, Math.floor((unroundedTotalPaise + adjustment) / 100));
    db.prepare(
      "UPDATE orders SET total_paise=?,round_off_paise=?,round_off_mode=?,round_off_target_paise=?,round_off_basis_paise=?,round_off_reason=?,loyalty_points=? WHERE id=?",
    ).run(
      unroundedTotalPaise + adjustment - points * 100,
      adjustment,
      mode,
      mode === "manual" ? target : null,
      mode === "none" ? null : unroundedTotalPaise,
      mode === "manual" ? reason : "",
      points,
      orderId,
    );
    return adjustment;
  }
  function recalculate(orderId) {
    const order = db.prepare("SELECT * FROM orders WHERE id=?").get(orderId),
      lines = db
        .prepare("SELECT * FROM order_items WHERE order_id=? ORDER BY rowid")
        .all(orderId);
    const subtotal = lines.reduce((s, l) => s + l.price_paise * l.quantity, 0);
    money(subtotal, "order subtotal");
    const allocation = allocateBillDiscount(lines.map(line => ({
      gross: line.price_paise * line.quantity, offerPaise: line.offer_unit_paise * line.quantity,
    })), order.discount_type, order.discount_type ? order.discount_value : order.tax_breakdown_source === "configured" ? 0 : order.discount_paise);
    if (allocation.requested > allocation.discount) fail(400, "Discount exceeds the subtotal of items without an offer.");
    const discount = allocation.discount + allocation.offers;
    const config = orderTaxConfig(order);
    const deliveryFee = order.delivery_fee_paise || 0;
    const delivery = splitTax(deliveryFee, 0, config.enabled ? config.cgstBps : 0, config.enabled ? config.sgstBps : 0, config.priceMode);
    let tax = delivery.taxPaise, cgst = delivery.cgstPaise, sgst = delivery.sgstPaise,
      unallocated = 0, taxable = delivery.taxablePaise, baseSubtotal = 0, total = delivery.totalPaise;
    lines.forEach((line, index) => {
      const discount = allocation.shares[index],gross=line.price_paise*line.quantity;
      const legacy=line.tax_breakdown_source!=='configured',cgstBps=legacy?0:line.cgst_bps,sgstBps=legacy?0:line.sgst_bps,mode=line.tax_mode || 'exclusive';
      const packaging = line.quantity * orderLinePackagingRate(order, line);
      const chargedGross = gross + packaging;
      const generic = Math.round((chargedGross - discount) * line.tax_bps / 10000);
      const calculated=legacy?{taxPaise:generic,cgstPaise:0,sgstPaise:0,taxablePaise:chargedGross-discount,totalPaise:chargedGross-discount+generic}:splitTax(chargedGross,discount,cgstBps,sgstBps,mode),base=legacy?gross:splitTax(gross,0,cgstBps,sgstBps,mode).taxablePaise;
      const packagingTaxable = packaging && !legacy && mode === "inclusive"
        ? calculated.taxablePaise - splitTax(gross, discount, cgstBps, sgstBps, mode).taxablePaise
        : packaging;
      const unknown=legacy?calculated.taxPaise:0;
      tax+=calculated.taxPaise;cgst+=calculated.cgstPaise;sgst+=calculated.sgstPaise;unallocated+=unknown;taxable+=calculated.taxablePaise;total+=calculated.totalPaise;baseSubtotal+=base;
      db.prepare(
        "UPDATE order_items SET discount_paise=?,tax_paise=?,cgst_paise=?,sgst_paise=?,unallocated_tax_paise=?,taxable_paise=?,base_subtotal_paise=?,cgst_bps=?,sgst_bps=?,packaging_taxable_paise=?,service_snapshot=1 WHERE id=?",
      ).run(discount,calculated.taxPaise,calculated.cgstPaise,calculated.sgstPaise,unknown,calculated.taxablePaise,base,cgstBps,sgstBps,packagingTaxable,line.id);
    });
    db.prepare(
      "UPDATE orders SET subtotal_paise=?,discount_paise=?,tax_paise=?,total_paise=?,cgst_paise=?,sgst_paise=?,unallocated_tax_paise=?,taxable_paise=?,base_subtotal_paise=? WHERE id=?",
    ).run(subtotal,discount,tax,total,cgst,sgst,unallocated,taxable,baseSubtotal,orderId);
    applyRoundOff(orderId,total);
  }
  const expenseShape = (e) => ({
    ...receiptLink("expenseId", e),
    id: e.id,
    date: e.date,
    category: e.category,
    description: e.description,
    payee: e.payee,
    amountPaise: e.amount_paise,
    taxPaise: e.tax_paise,
    totalPaise: e.amount_paise + e.tax_paise + (e.round_off_paise || 0),
    roundOffPaise: e.round_off_paise || 0,
    paidPaise: e.paid_paise,
    status: e.status,
    voidReason: e.void_reason,
  });
  const invoiceShape = (i) => ({
    id: i.id,
    number: i.number,
    customerName: i.customer_name,
    date: i.date,
    dueDate: i.due_date,
    subtotalPaise: i.subtotal_paise,
    taxPaise: i.tax_paise,
    totalPaise: i.total_paise,
    paidPaise: i.paid_paise,
    status: i.status,
    items: db
      .prepare("SELECT * FROM invoice_items WHERE invoice_id=? ORDER BY rowid")
      .all(i.id)
      .map((l) => ({
        id: l.id,
        name: l.name,
        quantity: l.quantity,
        pricePaise: l.price_paise,
        taxBps: l.tax_bps,
        taxPaise: l.tax_paise,
        totalPaise: l.total_paise,
      })),
  });
  const supplierShape = (s) => ({
    id: s.id,
    name: s.name,
    phone: s.phone,
    gstin: s.gstin,
  });
  function findOrCreateSupplier(outletId, name) {
    const existing=db.prepare("SELECT * FROM suppliers WHERE outlet_id=? AND lower(trim(name))=lower(trim(?)) ORDER BY rowid LIMIT 1")
      .get(outletId,name);
    if (existing) return existing;
    const id=randomUUID();
    db.prepare("INSERT INTO suppliers VALUES (?,?,?,?,?)").run(id,outletId,name,"","");
    return scoped("suppliers",id,outletId);
  }
  const suppliers = (id) =>
    db
      .prepare("SELECT * FROM suppliers WHERE outlet_id=? ORDER BY name")
      .all(id)
      .map(supplierShape);
  const purchaseShape = (p) => ({
    ...receiptLink("purchaseOrderId", p),
    id: p.id,
    supplierId: p.supplier_id,
    supplierName: db
      .prepare("SELECT name FROM suppliers WHERE id=?")
      .get(p.supplier_id)?.name,
    reference: p.reference,
    dueDate: p.due_date,
    status: p.status,
    subtotalPaise: p.subtotal_paise,
    taxPaise: p.tax_paise,
    totalPaise: p.total_paise,
    paidPaise: p.paid_paise,
    createdAt: p.created_at,
    receivedAt: p.received_at,
    date:
      p.bill_date ??
      (p.received_at ? localDate(p.received_at) : localDate(p.created_at)),
    roundOffPaise: p.round_off_paise || 0,
    items: db
      .prepare(
        "SELECT i.*,m.name,m.unit FROM purchase_order_items i JOIN materials m ON m.id=i.material_id WHERE purchase_order_id=? ORDER BY i.rowid",
      )
      .all(p.id)
      .map((i) => ({
        id: i.id,
        materialId: i.material_id,
        name: i.name,
        unit: i.unit,
        quantityMilli: i.quantity_milli,
        unitCostPaise: i.unit_cost_paise,
        lineTotalPaise:
          i.line_total_paise ??
          Math.round((i.quantity_milli * i.unit_cost_paise) / 1000),
        taxPaise:
          i.total_paise -
          (i.line_total_paise ??
            Math.round((i.quantity_milli * i.unit_cost_paise) / 1000)),
        taxBps: i.tax_bps,
        totalPaise: i.total_paise,
      })),
  });
  const purchases = (id) =>
    db
      .prepare(
        "SELECT * FROM purchase_orders WHERE outlet_id=? ORDER BY created_at DESC",
      )
      .all(id)
      .map(purchaseShape);
  const employeeShape = (e) => ({
    id: e.id,
    userId:
      db
        .prepare(
          "SELECT user_id FROM employee_logins WHERE employee_id=? AND outlet_id=?",
        )
        .get(e.id, e.outlet_id)?.user_id ?? null,
    name: e.name,
    department: e.department,
    jobTitle: e.job_title,
    monthlySalaryPaise: e.monthly_salary_paise,
    active: Boolean(e.active),
  });
  const employees = (id) =>
    db
      .prepare("SELECT * FROM employees WHERE outlet_id=? ORDER BY name")
      .all(id)
      .map(employeeShape);
  const deliveryShape = (o) => ({
    id: o.id,
    provider: o.provider,
    externalId: o.external_id,
    fulfillment: o.fulfillment ?? "kitchen",
    fulfillmentReason: o.fulfillment_reason ?? "",
    acceptedAt: o.accepted_at,
    customerName: o.customer_name,
    status: o.status,
    totalPaise: o.total_paise,
    items: JSON.parse(o.items_json),
    createdAt: o.created_at,
    orderId: o.order_id,
  });
  const payableStatus = (paid, total) =>
    paid >= total ? "paid" : paid > 0 ? "partial" : "unpaid";
  return {
    now,
    integer,
    money,
    date,
    iso,
    permission,
    scoped,
    stock,
    materialShape,
    materials,
    movement,
    consume,
    recalculate,
    applyRoundOff,
    expenseShape,
    invoiceShape,
    suppliers,
    findOrCreateSupplier,
    purchases,
    purchaseShape,
    employees,
    employeeShape,
    deliveryShape,
    payableStatus,
  };
}
