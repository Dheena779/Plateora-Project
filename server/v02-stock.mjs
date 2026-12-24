import { randomUUID } from "node:crypto";
import { permissionsFor } from "./v02-schema.mjs";

export function createStockRoutes(ctx, d) {
  const { db, fail, text, enumValue, command, audit, transaction } = ctx;
  return function stockRoutes({ method, path, body, user, outlet }) {
    if (path === "/api/inventory" && method === "GET") {
      const materials = d.materials(outlet.id),
        recipes = db
          .prepare(
            "SELECT DISTINCT r.menu_item_id,m.name FROM recipes r JOIN menu_items m ON m.id=r.menu_item_id WHERE m.outlet_id=?",
          )
          .all(outlet.id)
          .map((r) => ({
            menuItemId: r.menu_item_id,
            menuItemName: r.name,
            ingredients: db
              .prepare(
                "SELECT material_id,quantity_milli FROM recipes WHERE menu_item_id=?",
              )
              .all(r.menu_item_id)
              .map((i) => ({
                materialId: i.material_id,
                quantityMilli: i.quantity_milli,
              })),
          }));
      const movements = db
        .prepare(
          "SELECT s.*,m.name,m.unit FROM stock_movements s JOIN materials m ON m.id=s.material_id WHERE s.outlet_id=? ORDER BY s.created_at DESC,s.rowid DESC LIMIT 500",
        )
        .all(outlet.id)
        .map((s) => ({
          id: s.id,
          materialId: s.material_id,
          materialName: s.name,
          unit: s.unit,
          type: s.type,
          quantityMilli: s.quantity_milli,
          costPaise: s.cost_paise,
          note: s.note,
          orderId: s.order_id,
          createdAt: s.created_at,
        }));
      return {
        materials,
        movements,
        recipes,
        recipeMenuItems: db.prepare("SELECT id,name FROM menu_items WHERE outlet_id=? AND removed_at IS NULL ORDER BY name").all(outlet.id),
        suppliers: permissionsFor(user).purchases.read ? d.suppliers(outlet.id) : [],
        purchaseOrders: permissionsFor(user).purchases.read ? d.purchases(outlet.id) : [],
        summary: {
          materials: materials.length,
          lowStock: materials.filter((m) => m.availableMilli <= m.minimumMilli)
            .length,
          stockValuePaise: materials.reduce((s, m) => s + m.stockValuePaise, 0),
        },
      };
    }
    if (path === "/api/inventory/materials" && method === "POST")
      return command(user, outlet.id, "material.create", body, () => {
        const id = randomUUID(),
          name = text(body.name, "name", 120),
          unit = text(body.unit, "unit", 30),
          minimum = d.integer(body.minimumMilli ?? 0, "minimumMilli"),
          cost = d.money(body.unitCostPaise ?? 0, "unitCostPaise"),
          opening = d.integer(body.openingMilli ?? 0, "openingMilli"),
          trackingMode = enumValue(body.trackingMode ?? "automatic", ["automatic", "manual"], "tracking mode");
        db.prepare("INSERT INTO materials (id,outlet_id,name,unit,minimum_milli,unit_cost_paise,active,tracking_mode) VALUES (?,?,?,?,?,?,?,?)").run(
          id,
          outlet.id,
          name,
          unit,
          minimum,
          cost,
          1,
          trackingMode,
        );
        if (opening)
          d.movement(
            outlet.id,
            id,
            "opening",
            opening,
            Math.round((opening * cost) / 1000),
            "Opening stock",
          );
        audit(user, outlet.id, "material.created", id);
        return {
          material: d.materialShape(d.scoped("materials", id, outlet.id)),
        };
      });
    const materialSettings = path.match(/^\/api\/inventory\/materials\/([^/]+)$/);
    if (materialSettings && method === "PATCH") {
      return command(user, outlet.id, `material.settings.${materialSettings[1]}`, body, () => {
        const row = d.scoped('materials', materialSettings[1], outlet.id);
        if (!row.active) fail(409, 'This material is inactive.');
        if ((body.expectedMinimumMilli !== undefined && body.expectedMinimumMilli !== row.minimum_milli) ||
            (body.expectedUnitCostPaise !== undefined && body.expectedUnitCostPaise !== row.unit_cost_paise) ||
            (body.expectedTrackingMode !== undefined && body.expectedTrackingMode !== row.tracking_mode)) {
          fail(409, 'Stock settings changed. Refresh the material and review the new values.');
        }
        const minimum = d.integer(body.minimumMilli, 'minimum stock');
        const cost = d.money(body.unitCostPaise, 'unit cost');
        const trackingMode = enumValue(body.trackingMode ?? row.tracking_mode, ["automatic", "manual"], "tracking mode");
        db.prepare('UPDATE materials SET minimum_milli=?, unit_cost_paise=?, tracking_mode=? WHERE id=?')
          .run(minimum, cost, trackingMode, row.id);
        audit(user, outlet.id, 'material.settings_updated', row.id);
        return { material: d.materialShape(d.scoped('materials', row.id, outlet.id)) };
      });
    }
    if (path === '/api/inventory/counts' && method === 'POST')
      return command(user,outlet.id,'stock.count',body,()=>{
        const material = d.scoped('materials',body.materialId,outlet.id);
        const counted = d.integer(body.countedMilli,'counted quantity');
        const expected = d.integer(body.expectedMilli,'recorded quantity',-1000000000);
        const current = d.stock(material.id);
        if (current !== expected) fail(409,'Stock changed while you were counting. Refresh and review the new balance before saving.');
        const note = text(body.note,'count reason',350);
        const variance = counted - current;
        if (variance) d.movement(outlet.id,material.id,'adjustment',variance,0,`Physical count: ${note}`);
        audit(user,outlet.id,'stock.counted',material.id);
        return {material:d.materialShape(material),varianceMilli:variance};
      });
    if (path === "/api/inventory/movements" && method === "POST")
      return command(user, outlet.id, "stock.movement", body, () => {
        const type = enumValue(
            body.type,
            ["purchase", "wastage", "adjustment", "manual_usage"],
            "movement type",
          ),
          qty = d.integer(
            body.quantityMilli,
            "quantityMilli",
            type === "adjustment" ? -1000000000 : 1,
          );
        const material = d.scoped("materials", body.materialId, outlet.id);
        const usage = type === "manual_usage";
        if (usage && (!material.active || material.tracking_mode !== "manual"))
          fail(409, "Enable manual stock tracking for this material before recording usage.");
        d.movement(
          outlet.id,
          material.id,
          type,
          usage || type === "wastage" ? -qty : qty,
          usage ? Math.round(qty * material.unit_cost_paise / 1000) : d.money(body.costPaise ?? 0, "costPaise"),
          text(body.note ?? "", "note", 500, true),
        );
        audit(user, outlet.id, `stock.${type}`, body.materialId);
        return {
          material: d.materialShape(
            d.scoped("materials", body.materialId, outlet.id),
          ),
        };
      });
    if (path === "/api/inventory/recipes" && method === "POST") {
      const saveRecipe = () => {
        d.scoped("menu_items", body.menuItemId, outlet.id);
        if (body.createOnly === true && db.prepare("SELECT 1 FROM recipes WHERE menu_item_id=? LIMIT 1").get(body.menuItemId))
          fail(409, "This dish already has a recipe. Open its existing recipe to edit it.");
        if (!Array.isArray(body.ingredients) || body.ingredients.length > 100)
          fail(400, "Provide up to 100 ingredients.");
        if (body.expectedIngredients !== undefined) {
          if (!Array.isArray(body.expectedIngredients) || body.expectedIngredients.length > 100)
            fail(400, "Provide the ingredients originally shown in the recipe.");
          const current = db.prepare("SELECT material_id,quantity_milli FROM recipes WHERE menu_item_id=?").all(body.menuItemId);
          const expected = new Map(body.expectedIngredients.map(line => [line?.materialId, line?.quantityMilli]));
          if (current.length !== expected.size || current.some(line => expected.get(line.material_id) !== line.quantity_milli))
            fail(409, "This recipe changed. Reopen the recipe and try again.");
        }
        const seen = new Set();
        for (const i of body.ingredients) {
          d.scoped("materials", i.materialId, outlet.id);
          d.integer(i.quantityMilli, "quantityMilli", 1);
          if (seen.has(i.materialId)) fail(400, "Duplicate recipe ingredient.");
          seen.add(i.materialId);
        }
        db.prepare("DELETE FROM recipes WHERE menu_item_id=?").run(
          body.menuItemId,
        );
        for (const i of body.ingredients)
          db.prepare("INSERT INTO recipes VALUES (?,?,?)").run(
            body.menuItemId,
            i.materialId,
            i.quantityMilli,
          );
        audit(user, outlet.id, body.ingredients.length ? "recipe.updated" : "recipe.deleted", body.menuItemId);
        return {
          recipe: {
            menuItemId: body.menuItemId,
            ingredients: body.ingredients,
          },
        };
      };
      return body.commandId === undefined
        ? transaction(db, saveRecipe)
        : command(user, outlet.id, "recipe.save", body, saveRecipe);
    }
    if (path === "/api/purchases" && method === "GET") {
      const orders = d.purchases(outlet.id);
      return {
        materials: d.materials(outlet.id),
        suppliers: d.suppliers(outlet.id),
        purchases: orders.filter((p) => p.status === "received"),
        purchaseOrders: orders,
      };
    }
    if (path === "/api/suppliers" && method === "POST")
      return transaction(db, () => {
        const id = randomUUID();
        db.prepare("INSERT INTO suppliers VALUES (?,?,?,?,?)").run(
          id,
          outlet.id,
          text(body.name, "name", 150),
          text(body.phone ?? "", "phone", 50, true),
          text(body.gstin ?? "", "gstin", 30, true),
        );
        audit(user, outlet.id, "supplier.created", id);
        return { supplier: d.suppliers(outlet.id).find((s) => s.id === id) };
      });
    if (path === "/api/purchase-orders" && method === "POST")
      return command(user, outlet.id, "purchase-order.create", body, () => {
        const supplier=body.supplierId
          ? d.scoped("suppliers",body.supplierId,outlet.id)
          : d.findOrCreateSupplier(outlet.id,text(body.supplierName,"supplier name",150));
        if (
          !Array.isArray(body.items) ||
          body.items.length < 1 ||
          body.items.length > 100
        )
          fail(400, "Include between 1 and 100 purchase lines.");
        const seen = new Set();
        const items = body.items.map((i) => {
          d.scoped("materials", i.materialId, outlet.id);
          if (seen.has(i.materialId)) fail(400, "Duplicate purchase material.");
          seen.add(i.materialId);
          const qty = d.integer(i.quantityMilli, "quantityMilli", 1),
            cost = d.money(i.unitCostPaise, "unitCostPaise"),
            rate = d.integer(i.taxBps ?? 0, "taxBps", 0, 10000),
            subtotal = Math.round((qty * cost) / 1000),
            tax = Math.round((subtotal * rate) / 10000);
          return {
            ...i,
            qty,
            cost,
            rate,
            subtotal,
            tax,
            total: subtotal + tax,
          };
        });
        const subtotal = items.reduce((s, i) => s + i.subtotal, 0),
          tax = items.reduce((s, i) => s + i.tax, 0);
        d.money(subtotal + tax, "purchase total");
        const id = randomUUID();
        db.prepare(
          "INSERT INTO purchase_orders(id,outlet_id,supplier_id,reference,due_date,status,subtotal_paise,tax_paise,total_paise,paid_paise,created_at,received_at,bill_date) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        ).run(
          id,
          outlet.id,
          supplier.id,
          text(body.reference ?? `PO-${Date.now()}`, "reference", 120),
          body.dueDate ? d.date(body.dueDate) : null,
          "ordered",
          subtotal,
          tax,
          subtotal + tax,
          0,
          d.now(),
          null,
          body.billDate ? d.date(body.billDate,"bill date") : null,
        );
        for (const i of items)
          db.prepare(
            "INSERT INTO purchase_order_items(id,purchase_order_id,material_id,quantity_milli,unit_cost_paise,tax_bps,total_paise) VALUES (?,?,?,?,?,?,?)",
          ).run(randomUUID(), id, i.materialId, i.qty, i.cost, i.rate, i.total);
        audit(user, outlet.id, "purchase-order.created", id);
        return {
          purchaseOrder: d.purchaseShape(
            d.scoped("purchase_orders", id, outlet.id),
          ),
        };
      });
    const receive = path.match(/^\/api\/purchase-orders\/([^/]+)\/receive$/);
    if (receive && method === "POST")
      return command(
        user,
        outlet.id,
        `purchase.receive.${receive[1]}`,
        body,
        () => {
          const po = d.scoped("purchase_orders", receive[1], outlet.id);
          if (po.status === "received")
            fail(409, "This purchase order has already been received.");
          const paid = d.money(body.paidPaise ?? 0, "paidPaise");
          if (paid > po.total_paise)
            fail(400, "Paid amount exceeds purchase total.");
          for (const item of db
            .prepare(
              "SELECT * FROM purchase_order_items WHERE purchase_order_id=?",
            )
            .all(po.id))
            d.movement(
              outlet.id,
              item.material_id,
              "purchase",
              item.quantity_milli,
              Math.round((item.quantity_milli * item.unit_cost_paise) / 1000),
              `Purchase receipt ${po.reference}`,
              null,
              po.id,
            );
          db.prepare(
            "UPDATE purchase_orders SET status='received',paid_paise=?,received_at=? WHERE id=?",
          ).run(paid, d.now(), po.id);
          audit(user, outlet.id, "purchase.received", po.id);
          return {
            purchaseOrder: d.purchaseShape(
              d.scoped("purchase_orders", po.id, outlet.id),
            ),
          };
        },
      );
    return undefined;
  };
}
