import { randomUUID } from "node:crypto";
import {tableWithBills} from './table-bills.mjs';

const floorAreaKey = name => name.normalize("NFKC").trim().toLowerCase();

function floorAreaCatalog(outlet, tableAreas) {
  const areas = new Map();
  for (const name of [...JSON.parse(outlet.floor_areas_json), ...tableAreas]) {
    const key = floorAreaKey(name);
    if (key && !areas.has(key)) areas.set(key, name);
  }
  return areas;
}

export function createBusinessRoutes(ctx, d) {
  const {
    db,
    fail,
    text,
    enumValue,
    command,
    audit,
    transaction,
    allowedOutlets,
    outletFor,
    itemShape,
    createOrder,
    orderShape,
    findOrder,
    requireOpen,
    ticketShape,
  } = ctx;
  const tableShape = t => tableWithBills(db,t);
  const reservationShape = (r) => ({
    id: r.id,
    tableId: r.table_id,
    customerName: r.customer_name,
    partySize: r.party_size,
    startAt: r.start_at,
    endAt: r.end_at,
    status: r.status,
  });
  return function business({ method, path, body, user, outlet }) {
    if (path === "/api/tables" && method === "GET") {
      const tables = db
        .prepare(
          "SELECT * FROM restaurant_tables WHERE outlet_id=? ORDER BY rowid",
        )
        .all(outlet.id)
        .map(tableShape);
      const areas = floorAreaCatalog(outlet, tables.map(table => table.area));
      return {
        tables: tables.map(table => ({...table, area: areas.get(floorAreaKey(table.area)) || table.area})),
        reservations: db
          .prepare(
            "SELECT * FROM reservations WHERE outlet_id=? ORDER BY start_at",
          )
          .all(outlet.id)
          .map(reservationShape),
        areas: [...areas.values()],
      };
    }
    if (path === "/api/table-areas" && ["POST","PATCH","DELETE"].includes(method)) {
      return command(user, outlet.id, `floor-area.${method}`, body, () => {
        const tables = db.prepare("SELECT id,area FROM restaurant_tables WHERE outlet_id=?").all(outlet.id);
        const freshOutlet = db.prepare("SELECT floor_areas_json FROM outlets WHERE id=?").get(outlet.id);
        const areas = floorAreaCatalog(freshOutlet, tables.map(table => table.area));
        const previousKey = method === "POST" ? null : floorAreaKey(text(body.currentName, "current area name", 100));
        if (previousKey !== null && !areas.has(previousKey)) fail(404, "Floor area no longer exists.");
        const affected = previousKey === null ? [] : tables.filter(table => floorAreaKey(table.area) === previousKey);
        let destination;
        if (method === "DELETE") {
          if (affected.length) {
            const replacementKey = floorAreaKey(text(body.replacement, "replacement area", 100, true));
            if (replacementKey === previousKey || !areas.has(replacementKey))
              fail(409, "Choose another area for the tables before removing this area.");
            destination = areas.get(replacementKey);
          }
          areas.delete(previousKey);
        } else {
          destination = text(body.name, "area name", 100);
          const key = floorAreaKey(destination);
          if (key === "all") fail(400, "Choose a name other than All.");
          if (areas.has(key) && key !== previousKey) fail(409, "That floor area already exists.");
          if (previousKey !== null) areas.delete(previousKey);
          areas.set(key, destination);
        }
        const update = db.prepare("UPDATE restaurant_tables SET area=? WHERE id=? AND outlet_id=?");
        for (const table of affected) update.run(destination, table.id, outlet.id);
        db.prepare("UPDATE outlets SET floor_areas_json=? WHERE id=?").run(JSON.stringify([...areas.values()]), outlet.id);
        audit(user, outlet.id, `floor_area.${{POST:"created",PATCH:"renamed",DELETE:"removed"}[method]}`, destination || body.currentName);
        return {areas: [...areas.values()], tablesMoved: affected.length};
      });
    }
    if (
      (path === "/api/tables" && method === "POST") ||
      (/^\/api\/tables\/[^/]+$/.test(path) && method === "PATCH")
    )
      return transaction(db, () => {
        const existing =
            method === "PATCH"
              ? d.scoped("restaurant_tables", path.split("/").pop(), outlet.id)
              : null,
          id = existing?.id ?? randomUUID(),
          name = text(body.name ?? existing?.name, "name", 60),
          seats = d.integer(
            body.seats ?? existing?.seats ?? 4,
            "seats",
            1,
            100,
          ),
          requestedArea = text(body.areaChoice ?? body.area ?? existing?.area ?? "Main floor", "area", 100),
          state = enumValue(
            body.state ?? existing?.state ?? "available",
            ["available", "reserved", "maintenance"],
            "table state",
          );
        const area = floorAreaCatalog(outlet, db.prepare("SELECT DISTINCT area FROM restaurant_tables WHERE outlet_id=?")
          .all(outlet.id).map(row => row.area)).get(floorAreaKey(requestedArea));
        if (!area && body.areaChoice !== undefined) fail(409, "That floor area is no longer available. Choose another area.");
        const savedArea = area || requestedArea;
        if (existing && state === "maintenance" && tableShape(existing).orderId)
          fail(409, "Settle the occupied table before marking maintenance.");
        if (
          db
            .prepare(
              "SELECT id FROM restaurant_tables WHERE outlet_id=? AND name=? AND id<>?",
            )
            .get(outlet.id, name, id)
        )
          fail(409, "Table name already exists.");
        if (existing)
          db.prepare(
            "UPDATE restaurant_tables SET name=?,seats=?,area=?,state=? WHERE id=?",
          ).run(name, seats, savedArea, state, id);
        else
          db.prepare(
            "INSERT INTO restaurant_tables(id,outlet_id,name,seats,area,state) VALUES (?,?,?,?,?,?)",
          ).run(id, outlet.id, name, seats, savedArea, state);
        audit(
          user,
          outlet.id,
          existing ? "table.updated" : "table.created",
          id,
        );
        return {
          table: tableShape(d.scoped("restaurant_tables", id, outlet.id)),
        };
      });
    if (path === "/api/reservations" && method === "POST")
      return transaction(db, () => {
        const table = d.scoped("restaurant_tables", body.tableId, outlet.id),
          party = d.integer(body.partySize, "partySize", 1, 100),
          start = d.iso(body.startAt, "startAt"),
          end = d.iso(body.endAt, "endAt");
        if (party > table.seats)
          fail(400, "Party size exceeds table capacity.");
        if (start >= end) fail(400, "Reservation end must follow its start.");
        if (
          db
            .prepare(
              "SELECT id FROM reservations WHERE table_id=? AND status='confirmed' AND start_at<? AND end_at>?",
            )
            .get(table.id, end, start)
        )
          fail(409, "This table has an overlapping reservation.");
        const id = randomUUID();
        db.prepare("INSERT INTO reservations VALUES (?,?,?,?,?,?,?,?,?)").run(
          id,
          outlet.id,
          table.id,
          text(body.customerName, "customerName", 150),
          party,
          start,
          end,
          "confirmed",
          d.now(),
        );
        audit(user, outlet.id, "reservation.created", id);
        return {
          reservation: reservationShape(
            d.scoped("reservations", id, outlet.id),
          ),
        };
      });
    const orderAction = path.match(
      /^\/api\/orders\/([^/]+)\/(discount|roundoff|move|merge)$/,
    );
    if (orderAction && method === "POST")
      return command(
        user,
        outlet.id,
        `order.${orderAction[1]}.${orderAction[2]}`,
        body,
        () => {
          const order = findOrder(orderAction[1], outlet.id);
          ctx.billHistoryGuard?.(user,order,path);
          requireOpen(order);
          const action = orderAction[2];
          if(action==='roundoff') {
            if (!outlet.manual_round_off_enabled) fail(403, 'Manual round-off is disabled for this outlet.');
            if(body.revision!==undefined&&(!Number.isSafeInteger(body.revision)||body.revision!==order.revision))fail(409,'This order changed. Refresh it before applying round-off.');
            const mode=enumValue(body.mode,['nearest','none','manual'],'round-off mode');
            const base=order.total_paise+(order.loyalty_points||0)*100-(order.round_off_paise||0);
            const target=mode==='manual'?d.money(body.targetPaise,'targetPaise'):null;
            const reason=mode==='manual'?text(body.reason,'manual round-off reason',500):'';
            if(mode==='manual'&&Math.abs(target-base)>1000)fail(400,'Manual round-off must stay within ₹10 of the calculated bill. Use a discount for a larger reduction.');
            db.prepare('UPDATE orders SET round_off_mode=?,round_off_target_paise=?,round_off_basis_paise=?,round_off_reason=?,revision=revision+1 WHERE id=?').run(mode,target,mode==='none'?null:base,reason,order.id);
            d.applyRoundOff(order.id,base);
          }
          if (action === "discount") {
            if (body.revision !== undefined && body.revision !== order.revision)
              fail(409, "This order changed. Refresh it before applying a discount.");
            if (!outlet.manual_discount_enabled) fail(403, "Manual discounts are disabled for this outlet.");
            const type = enumValue(
              body.type,
              ["percent", "fixed"],
              "discount type",
            );
            let value = body.value;
            if (type === "percent") {
              if (
                typeof value !== "number" ||
                !Number.isFinite(value) ||
                value < 0 ||
                value > 100
              )
                fail(400, "Percent discount must be between zero and 100.");
              value = Math.round(value * 100) / 100;
            } else d.money(value, "discount value");
            const reason = text(body.reason, "reason", 500);
            db.prepare(
              "UPDATE orders SET discount_type=?,discount_value=?,discount_reason=?,revision=revision+1 WHERE id=?",
            ).run(type, value, reason, order.id);
            d.recalculate(order.id);
          }
          if (action === "move") {
            if (order.prepaid_service) fail(409, "Finish or cancel this counter checkout before opening a table bill.");
            if(body.newTableBill!==undefined&&typeof body.newTableBill!=='boolean')fail(400,'Choose whether to keep a separate bill on the target table.');
            if (['prepacked','counter'].includes(order.fulfillment_mode))
              fail(409, "Fully prepared delivery bills cannot be moved to a table.");
            const table = d.scoped(
              "restaurant_tables",
              body.tableId,
              outlet.id,
            );
            if (table.state === "maintenance")
              fail(409, "Target table is under maintenance.");
            if (body.newTableBill!==true&&table.id!==order.table_id&&
              db
                .prepare(
                  "SELECT id FROM orders WHERE table_id=? AND status='open' AND id<>?",
                )
                .get(table.id, order.id)
            )
              fail(409, "Target table is occupied.");
            db.prepare(
              "UPDATE orders SET table_id=?,order_type='dine-in',packaging_fee_per_item_paise=0,packaging_uses_menu=0,delivery_fee_paise=0,revision=revision+1 WHERE id=?",
            ).run(table.id, order.id);
            if (order.packaging_fee_per_item_paise > 0 || order.packaging_uses_menu || order.delivery_fee_paise) d.recalculate(order.id);
          }
          if (action === "merge") {
            if(['prepacked','counter'].includes(order.fulfillment_mode))fail(409,'Counter and fully prepared delivery bills cannot be merged.');
            if (body.sourceOrderId === order.id)
              fail(400, "Cannot merge an order into itself.");
            const source = findOrder(body.sourceOrderId, outlet.id);
            requireOpen(source);
            if (order.prepaid_service || source.prepaid_service)
              fail(409, "Counter checkouts must be paid separately.");
            if (order.customer_phone || source.customer_phone) fail(409,"Remove customer rewards before merging these bills.");
            if (order.delivery_fee_paise || source.delivery_fee_paise) fail(409, "Bills with a delivery fee cannot be merged.");
            if(['prepacked','counter'].includes(source.fulfillment_mode))fail(409,'Counter and fully prepared delivery bills cannot be merged.');
            if (order.packaging_fee_per_item_paise !== source.packaging_fee_per_item_paise || order.packaging_uses_menu !== source.packaging_uses_menu || (order.packaging_uses_menu && order.packaging_default_paise !== source.packaging_default_paise))
              fail(409, "Bills with different packaging rates cannot be merged.");
            if(order.tax_config_json!==source.tax_config_json)fail(409,'Bills with different saved GST settings cannot be merged.');
            db.exec(
              "CREATE TABLE IF NOT EXISTS merged_order_snapshots(source_order_id TEXT PRIMARY KEY,target_order_id TEXT NOT NULL,snapshot_json TEXT NOT NULL,created_at TEXT NOT NULL)",
            );
            db.prepare(
              "INSERT INTO merged_order_snapshots VALUES (?,?,?,?)",
            ).run(
              source.id,
              order.id,
              JSON.stringify(orderShape(source)),
              d.now(),
            );
            db.prepare(
              "UPDATE order_items SET order_id=? WHERE order_id=?",
            ).run(order.id, source.id);
            let batch = db
              .prepare(
                "SELECT COALESCE(MAX(batch_number),0) AS n FROM kitchen_tickets WHERE order_id=?",
              )
              .get(order.id).n;
            for (const ticket of db
              .prepare(
                "SELECT id FROM kitchen_tickets WHERE order_id=? ORDER BY batch_number",
              )
              .all(source.id))
              db.prepare(
                "UPDATE kitchen_tickets SET order_id=?,batch_number=? WHERE id=?",
              ).run(order.id, ++batch, ticket.id);
            db.prepare(
              "UPDATE orders SET status='cancelled',notes=notes||?,revision=revision+1 WHERE id=?",
            ).run(` [Merged into ${order.number}]`, source.id);
            const sums = db
              .prepare(
                "SELECT SUM(price_paise*quantity) AS subtotal,SUM(discount_paise) AS discount,SUM(offer_unit_paise*quantity) AS offers,SUM(tax_paise) AS tax,SUM(taxable_paise) AS taxable,SUM(base_subtotal_paise) AS baseSubtotal,SUM(cgst_paise) AS cgst,SUM(sgst_paise) AS sgst,SUM(unallocated_tax_paise) AS unallocated FROM order_items WHERE order_id=?",
              )
              .get(order.id);
            db.prepare(
              "UPDATE orders SET subtotal_paise=?,discount_paise=?,tax_paise=?,total_paise=?,discount_type='fixed',discount_value=?,discount_reason='Merged order discounts',taxable_paise=?,base_subtotal_paise=?,cgst_paise=?,sgst_paise=?,unallocated_tax_paise=?,revision=revision+1 WHERE id=?",
            ).run(
              sums.subtotal,
              sums.discount,
              sums.tax,
              sums.taxable + sums.tax,
              sums.discount - sums.offers,
              sums.taxable,sums.baseSubtotal,sums.cgst,sums.sgst,sums.unallocated,
              order.id,
            );
            d.applyRoundOff(order.id,sums.taxable+sums.tax);
            ctx.updateAggregateKitchen(order.id, false);
          }
          audit(user, outlet.id, `order.${action}`, order.id);
          return { order: orderShape(findOrder(order.id, outlet.id)) };
        },
      );
    const serve = path.match(/^\/api\/kitchen\/([^/]+)\/serve$/);
    if (serve && method === "POST")
      return command(user, outlet.id, `kitchen.serve.${serve[1]}`, body, () => {
        const ticket = d.scoped("kitchen_tickets", serve[1], outlet.id);
        if (ticket.kitchen_status !== "ready")
          fail(409, "Mark this kitchen ticket ready before serving.");
        const order = findOrder(ticket.order_id, outlet.id);
        if (order.status === "cancelled")
          fail(409, "Cancelled orders cannot be served.");
        if (!ticket.served_at) {
          db.prepare("UPDATE kitchen_tickets SET served_at=? WHERE id=?").run(
            d.now(),
            ticket.id,
          );
          ctx.recordActivity(user, outlet.id, "kitchen.served", ticket.id);
        }
        audit(user, outlet.id, "kitchen.served", ticket.id);
        return {
          ticket: ticketShape(
            d.scoped("kitchen_tickets", ticket.id, outlet.id),
          ),
          order: orderShape(findOrder(order.id, outlet.id)),
        };
      });
    if (path === "/api/head-office" && method === "GET")
      return {
        outlets: allowedOutlets(user),
        menu: db
          .prepare("SELECT * FROM menu_items WHERE outlet_id=? AND removed_at IS NULL ORDER BY name")
          .all(outlet.id)
          .map(itemShape),
        channels: [
          { id: "dine-in", label: "Dine-in", connected: true },
          { id: "delivery", label: "Delivery menu", connected: true },
          { id: "website", label: "Website", connected: false },
          { id: "swiggy", label: "Swiggy", connected: false },
          { id: "zomato", label: "Zomato", connected: false },
        ],
      };
    if (path === "/api/head-office/publish" && method === "POST")
      return command(user, outlet.id, "catalog.publish", body, () => {
        if (
          !Array.isArray(body.itemIds) ||
          !body.itemIds.length ||
          body.itemIds.length > 200 ||
          !Array.isArray(body.targetOutletIds) ||
          body.targetOutletIds.length > 100 ||
          !Array.isArray(body.channels) ||
          !body.channels.length
        )
          fail(400, "Select catalog items, target outlets and channels.");
        const targets = [...new Set(body.targetOutletIds)].map((id) =>
          outletFor(user, id),
        );
        for (const channel of body.channels)
          enumValue(
            channel,
            ["dine-in", "delivery", "website", "swiggy", "zomato"],
            "channel",
          );
        for (const id of body.itemIds) d.scoped("menu_items", id, outlet.id);
        if (body.priceUpdates !== undefined) {
          if (
            !Array.isArray(body.priceUpdates) ||
            body.priceUpdates.length > 200
          )
            fail(400, "Invalid price updates.");
          for (const update of body.priceUpdates) {
            if (!body.itemIds.includes(update.itemId))
              fail(400, "Price update item must be selected for publishing.");
            d.scoped("menu_items", update.itemId, outlet.id);
            db.prepare("UPDATE menu_items SET price_paise=? WHERE id=?").run(
              d.money(update.pricePaise, "pricePaise"),
              update.itemId,
            );
          }
        }
        let updated = 0,
          queuedExternal = 0;
        for (const target of targets) {
          if (body.channels.some((c) => ["dine-in", "delivery"].includes(c))) {
            for (const id of body.itemIds) {
              const source = d.scoped("menu_items", id, outlet.id),
                existing = db
                  .prepare(
                    "SELECT id FROM menu_items WHERE outlet_id=? AND code=?",
                  )
                  .get(target.id, source.code),
                targetId = existing?.id ?? randomUUID();
              if (existing)
                db.prepare(
                  "UPDATE menu_items SET name=?,description=?,category=?,price_paise=?,available=?,vegetarian=?,tax_bps=?,publish_at=?,archive_at=?,channel_prices_json=? WHERE id=?",
                ).run(
                  source.name,
                  source.description,
                  source.category,
                  source.price_paise,
                  source.available,
                  source.vegetarian,
                  source.tax_bps,
                  source.publish_at,
                  source.archive_at,
                  source.channel_prices_json,
                  targetId,
                );
              else
                db.prepare(
                  "INSERT INTO menu_items(id,outlet_id,name,description,category,price_paise,available,vegetarian,code,tax_bps,publish_at,archive_at,channel_prices_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                ).run(
                  targetId,
                  target.id,
                  source.name,
                  source.description,
                  source.category,
                  source.price_paise,
                  source.available,
                  source.vegetarian,
                  source.code,
                  source.tax_bps,
                  source.publish_at,
                  source.archive_at,
                  source.channel_prices_json,
                );
              updated++;
              db.prepare('UPDATE menu_items SET preparation_mode=?,takeaway_packaging_fee_paise=?,tags_json=?,cuisines_json=? WHERE id=?')
                .run(source.preparation_mode,source.takeaway_packaging_fee_paise,source.tags_json,source.cuisines_json,targetId);
            }
          }
          for (const channel of body.channels) {
            const external = !["dine-in", "delivery"].includes(channel);
            db.prepare(
              "INSERT INTO catalog_publications VALUES (?,?,?,?,?,?,?)",
            ).run(
              randomUUID(),
              outlet.id,
              target.id,
              channel,
              JSON.stringify(body.itemIds),
              external ? "queued_unconnected" : "published",
              d.now(),
            );
            if (external) queuedExternal++;
          }
        }
        audit(user, outlet.id, "catalog.published", outlet.id);
        return { updated, queuedExternal };
      });
    if (path === "/api/delivery" && method === "GET")
      return {
        orders: db
          .prepare(
            "SELECT * FROM delivery_orders WHERE outlet_id=? ORDER BY created_at DESC",
          )
          .all(outlet.id)
          .map(d.deliveryShape),
        connections: ["swiggy", "zomato", "website"].map((provider) => ({
          provider,
          mode: "simulation",
        })),
      };
    if (path === "/api/delivery/simulate" && method === "POST")
      return command(user, outlet.id, "delivery.simulate", body, () => {
        const provider = enumValue(
            body.provider,
            ["swiggy", "zomato", "website"],
            "provider",
          ),
          menu = db
            .prepare(
              "SELECT * FROM menu_items WHERE outlet_id=? AND available=1 AND (publish_at IS NULL OR publish_at<=?) AND (archive_at IS NULL OR archive_at>?) ORDER BY rowid LIMIT 2",
            )
            .all(outlet.id, d.now(), d.now());
        if (!menu.length)
          fail(409, "No available menu items for a simulated order.");
        const items = menu.map((i) => ({
            menuItemId: i.id,
            name: i.name,
            quantity: 1,
            pricePaise:
              JSON.parse(i.channel_prices_json || "{}")[provider] ??
              i.price_paise,
            taxBps:i.tax_bps,
          })),
          total = menu.reduce((sum, i) => {
            const price =
              JSON.parse(i.channel_prices_json || "{}")[provider] ??
              i.price_paise;
            return sum + price + Math.round((price * i.tax_bps) / 10000);
          }, 0),
          id = randomUUID();
        db.prepare(
          "INSERT INTO delivery_orders(id,outlet_id,provider,external_id,customer_name,status,total_paise,items_json,created_at,order_id) VALUES (?,?,?,?,?,?,?,?,?,?)",
        ).run(
          id,
          outlet.id,
          provider,
          `SIM-${randomUUID().slice(0, 8).toUpperCase()}`,
          "Simulated delivery customer",
          "pending",
          total,
          JSON.stringify(items),
          d.now(),
          null,
        );
        audit(user, outlet.id, "delivery.simulated", id);
        return {
          deliveryOrder: d.deliveryShape(
            d.scoped("delivery_orders", id, outlet.id),
          ),
        };
      });
    const delivery = path.match(/^\/api\/delivery\/([^/]+)\/status$/);
    if (delivery && method === "POST")
      return command(
        user,
        outlet.id,
        `delivery.status.${delivery[1]}`,
        body,
        () => {
          const incoming = d.scoped("delivery_orders", delivery[1], outlet.id),
            status = enumValue(
              body.status,
              ["accepted", "rejected", "ready", "dispatched", "delivered"],
              "delivery status",
            );
          let order = incoming.order_id
            ? orderShape(findOrder(incoming.order_id, outlet.id))
            : null;
          if (status === "accepted") {
            d.permission(user,'billing',true);
            const fulfillment=enumValue(body.fulfillment??'kitchen',['kitchen','prepacked'],'fulfillment'),reason=fulfillment==='prepacked'?text(body.reason,'prepared fulfillment reason',500):'';
            if(order){if(fulfillment!==incoming.fulfillment||(fulfillment==='prepacked'&&reason!==incoming.fulfillment_reason))fail(409,'Fulfillment was already accepted and cannot be changed.');return {deliveryOrder:d.deliveryShape(incoming),order};}
            if (incoming.status !== "pending")
              fail(409, "Only pending delivery orders can be accepted.");
            order = createOrder(
              user,
              outlet,
              {
                items: JSON.parse(incoming.items_json).map((i) => ({
                  menuItemId: i.menuItemId,
                  quantity: i.quantity,
                })),
                customerName: incoming.customer_name,
                channel: incoming.provider,
                notes: `Simulated ${incoming.provider} order ${incoming.external_id}`,
              },
              "simulation",
              {fulfillment,reason,quotedLines:JSON.parse(incoming.items_json),attributionKind:'acceptor'},
            ).order;
            if(order.totalPaise!==incoming.total_paise)fail(409,'The saved delivery quote no longer reconciles with its tax snapshots. Review this order before acceptance.');
            db.prepare("UPDATE orders SET channel=? WHERE id=?").run(
              incoming.provider,
              order.id,
            );
            db.prepare(
              "UPDATE delivery_orders SET order_id=?,total_paise=?,fulfillment=?,fulfillment_reason=?,accepted_at=? WHERE id=?",
            ).run(order.id, order.totalPaise,fulfillment,reason,d.now(), incoming.id);
          } else if (status === "rejected") {
            if (incoming.status !== "pending")
              fail(409, "Only pending delivery orders can be rejected.");
          } else {
            if(order?.status==='cancelled')fail(409,'A cancelled POS order cannot be handed over.');
            const expected = {
              ready: "accepted",
              dispatched: "ready",
              delivered: "dispatched",
            }[status];
            if (incoming.status !== expected)
              fail(409, `Delivery must be ${expected} before ${status}.`);
            if (status === "ready" && order?.kitchenStatus !== "ready")
              fail(
                409,
                "Prepare every kitchen ticket before marking delivery ready.",
              );
          }
          db.prepare("UPDATE delivery_orders SET status=? WHERE id=?").run(
            status==='accepted'&&body.fulfillment==='prepacked'?'ready':status,
            incoming.id,
          );
          audit(user, outlet.id, status==='accepted'&&body.fulfillment==='prepacked'?'delivery.prepacked_accepted':`delivery.${status}`, incoming.id);
          return {
            deliveryOrder: d.deliveryShape(
              d.scoped("delivery_orders", incoming.id, outlet.id),
            ),
            order: order ? orderShape(findOrder(order.id, outlet.id)) : null,
          };
        },
      );
    return undefined;
  };
}
