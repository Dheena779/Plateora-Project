import { randomUUID } from "node:crypto";
import {PREPARATION_MODES} from './preparation.mjs';
import { createNotifications, migrateAnnouncements } from './notifications.mjs';
import { menuFilterCatalog, menuFilterKey } from "./menu-filters.mjs";
import { createDomain } from "./v02-domain.mjs";
import { createFinanceRoutes } from "./v02-finance.mjs";
import { createStockRoutes } from "./v02-stock.mjs";
import { createPeopleRoutes } from "./v02-people.mjs";
import { createBusinessRoutes } from "./v02-business.mjs";
import { permissionsFor } from "./v02-schema.mjs";
import { hasPlanFeature, isBusinessSupervisor } from './plan-features.mjs';
import { createPurchaseBillRoutes, migratePurchaseBills } from "./purchase-bills.mjs";
import {createRestaurantService} from './restaurant-service.mjs';
import {migrateTaskWorkspace,createTaskWorkspace} from './task-workspace.mjs';
import {migrateOperationsConsole,createOperationsConsole} from './operations-console.mjs';
import { createCookingBatches, migrateCookingBatches } from './cooking-batches.mjs';

export function createV02(ctx) {
  migratePurchaseBills(ctx.db);
  migrateTaskWorkspace(ctx.db);
  migrateOperationsConsole(ctx.db);
  migrateCookingBatches(ctx.db);
  migrateAnnouncements(ctx.db);
  const { db, fail, text, bodyFor, respond, outletFor } = ctx,
    d = createDomain(ctx);
  const purchaseBills=createPurchaseBillRoutes(ctx,d);
  const taskWorkspace=createTaskWorkspace(ctx,d);
  const cooking = createCookingBatches(ctx, d);
  const notifications = createNotifications(ctx, d);
  const routes = [
    createOperationsConsole(ctx,d),
    taskWorkspace,
    createRestaurantService(ctx,d).handle,
    cooking.handle,
    createFinanceRoutes(ctx, d),
    createStockRoutes(ctx, d),
    createPeopleRoutes(ctx, d),
    createBusinessRoutes(ctx, d),
  ];
  function routeModule(path) {
    if (/^\/api\/operations(\/|$)/.test(path)) return 'billing';
    if (path === "/api/staff-activity") return "reports";
    if (path === '/api/tax-report') return 'reports';
    if (path === '/api/outlet-settings') return 'settings';
    if (path === "/api/analytics" || path === '/api/business-insights') return "reports";
    if (/^\/api\/(expenses|invoices)(\/|$)/.test(path)) return "expenses";
    if (/^\/api\/inventory(\/|$)/.test(path)) return "inventory";
    if (/^\/api\/(purchases|purchase-orders|suppliers)(\/|$)/.test(path))
      return "purchases";
    if (/^\/api\/staff(\/|$)/.test(path)) return "staff";
    if (/^\/api\/team(\/|$)/.test(path)) return "attendance";
    if (/^\/api\/tasks(\/|$)/.test(path)) return "tasks";
    if (/^\/api\/(tables|table-areas|reservations)(\/|$)/.test(path)) return "tables";
    if (/^\/api\/head-office(\/|$)/.test(path)) return "head_office";
    if (/^\/api\/delivery(\/|$)/.test(path)) return "integrations";
    if (/^\/api\/orders\/[^/]+\/(discount|roundoff)$/.test(path)) return "discounts";
    if (/^\/api\/orders\/[^/]+\/(move|merge)$/.test(path)) return "billing";
    if (/^\/api\/kitchen\/[^/]+\/serve$/.test(path)) return "kitchen";
    return null;
  }
  const lowStockFor = (outletId, rights) => rights.inventory.read
    ? d.materials(outletId).filter(material => material.availableMilli <= material.minimumMilli)
    : [];
  async function handle(req, res, url, auth) {
    if (url.pathname === "/api/notifications" || url.pathname === "/api/notifications/read") {
      const reading = url.pathname.endsWith("/read");
      if (req.method !== (reading ? "POST" : "GET"))
        fail(405, reading ? "Use POST to mark notifications as read." : "Use GET to list notifications.");
      const body = reading ? await bodyFor(req) : null;
      const outlet = outletFor(auth.user, reading ? body.outletId : url.searchParams.get("outletId"));
      const rights = permissionsFor(auth.user);
      const visible = notifications.list(auth.user, outlet.id, rights, lowStockFor(outlet.id, rights));
      respond(res, 200, reading ? notifications.markRead(auth.user, outlet.id, body.ids, visible) : {notifications: visible});
      return true;
    }
    if (url.pathname === '/api/my-dashboard' && req.method === 'GET') {
      const outlet = outletFor(auth.user,url.searchParams.get('outletId'));
      respond(res,200,ctx.staffActivity.personal(auth.user,outlet));
      return true;
    }
    if (url.pathname === "/api/notifications/announcements") {
      if (req.method !== "POST") fail(405, "Use POST to publish an announcement.");
      const body = await bodyFor(req);
      const outlet = outletFor(auth.user, body.outletId);
      respond(res, 200, notifications.announce(auth.user, outlet.id, body));
      return true;
    }
    if(await purchaseBills.handle(req,res,url,auth))return true;
    const module = routeModule(url.pathname);
    if (!module) return false;
    d.permission(auth.user, module, req.method !== "GET");
    const body = req.method === "GET" ? {} : await bodyFor(req);
    const outlet =
      ['/api/analytics','/api/business-insights','/api/tax-report'].includes(url.pathname) || (url.pathname === "/api/staff-activity" && url.searchParams.get("outletId") === "all")
        ? null
        : outletFor(
            auth.user,
            req.method === "GET"
              ? url.searchParams.get("outletId")
              : body.outletId,
          );
    if (url.pathname === "/api/staff-activity") {
      if (req.method !== "GET") fail(405, "Staff activity reports are read-only.");
      respond(res, 200, ctx.staffActivity.report(auth.user, outlet, url.searchParams));
      return true;
    }
    for (const route of routes) {
      const result = await route({
        method: req.method,
        path: url.pathname,
        body,
        user: auth.user,
        outlet,
        params: url.searchParams,
      });
      if (result !== undefined) {
        respond(res, 200, result);
        return true;
      }
    }
    fail(404, "API endpoint not found.");
  }
  function authorizeLegacy(user, path, method) {
    if (["/api/session", "/api/logout", "/api/bootstrap"].includes(path))
      return;
    let module = null;
    if (path === "/api/reports") module = "reports";
    else if (
      path.startsWith("/api/kitchen/") ||
      /\/orders\/[^/]+\/kitchen$/.test(path)
    )
      module = "kitchen";
    else if (path.startsWith("/api/orders")) module = "billing";
    else if (path.startsWith("/api/menu")) module = "menu";
    else if (path.startsWith("/api/integrations")) module = "integrations";
    else if (path === "/api/subscription") module = "settings";
    if (module) d.permission(user, module, method !== "GET");
  }
  function filterBootstrap(data, user) {
    const rights = permissionsFor(user);
    const lowMaterials = lowStockFor(data.outlet.id, rights);
    const openTaskCount = isBusinessSupervisor(user) && rights.tasks.read
      ? db.prepare("SELECT COUNT(*) AS count FROM tasks WHERE outlet_id=? AND status NOT IN ('completed','cancelled','closed')").get(data.outlet.id).count : null;
    return {
      ...data,
      lowStock: rights.inventory.read ? lowMaterials.length : null,
      notifications: notifications.list(user, data.outlet.id, rights, lowMaterials),
      openTaskCount,
      menu: rights.menu.write ? data.menu : rights.menu.read || rights.billing.read
        ? data.menu.map(({ productionCostPaise, ...item }) => item)
        : [],
      tables: hasPlanFeature(user,"tables") && (rights.tables.read || rights.billing.read) ? data.tables : [],
      orders: rights.billing.read ? data.orders : [],
      kitchenTickets: rights.kitchen.read ? data.kitchenTickets : [],
      stats: rights.reports.read
        ? data.stats
        : {
            todaySalesPaise: 0,
            todayOrders: 0,
            openOrders: 0,
            avgBillPaise: 0,
          },
      subscription: rights.settings.read ? data.subscription : null,
      integration: rights.integrations.read
        ? data.integration
        : { mode: "unconfigured" },
    };
  }
  function menuMetadata(itemId, body, outlet) {
    const current = db
      .prepare("SELECT * FROM menu_items WHERE id=? AND outlet_id=?")
      .get(itemId, outlet.id);
    const code =
        body.code === undefined
          ? current.code || itemId
          : text(body.code, "code", 100),
      tax = d.integer(body.taxBps ?? current.tax_bps, "taxBps", 0, 10000);
    const publish =
        body.publishAt === undefined
          ? current.publish_at
          : body.publishAt
            ? d.iso(body.publishAt, "publishAt")
            : null,
      archive =
        body.archiveAt === undefined
          ? current.archive_at
          : body.archiveAt
            ? d.iso(body.archiveAt, "archiveAt")
            : null;
    if (publish && archive && publish >= archive)
      fail(400, "Archive time must follow publish time.");
    if (
      db
        .prepare(
          "SELECT id FROM menu_items WHERE outlet_id=? AND code=? AND id<>?",
        )
        .get(outlet.id, code, itemId)
    )
      fail(409, "Menu code already exists in this outlet.");
    const prices =
      body.channelPrices ?? JSON.parse(current.channel_prices_json);
    if (!prices || typeof prices !== "object" || Array.isArray(prices))
      fail(400, "channelPrices must be an object.");
    for (const [channel, value] of Object.entries(prices)) {
      if (
        ![
          "dine-in",
          "takeaway",
          "delivery",
          "website",
          "swiggy",
          "zomato",
        ].includes(channel)
      )
        fail(400, "Unknown menu channel.");
      d.money(value, "channel price");
    }
    db.prepare(
      "UPDATE menu_items SET code=?,tax_bps=?,publish_at=?,archive_at=?,channel_prices_json=? WHERE id=?",
    ).run(code, tax, publish, archive, JSON.stringify(prices), itemId);
    let offer = current.offer_json;
    if (body.offer !== undefined) {
      if (body.offer === null) offer = "null";
      else {
        const type = ctx.enumValue(body.offer?.type, ["percent", "fixed"], "offer type");
        const value = type === "fixed" ? d.integer(body.offer.value, "offer amount", 1, 10000000) : body.offer.value;
        if (type === "percent" && (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 100))
          fail(400, "Enter an offer percentage above zero and up to 100.");
        const from = d.iso(body.offer.from, "offer start"), to = d.iso(body.offer.to, "offer end");
        if (from >= to) fail(400, "Offer end must follow the start.");
        offer = JSON.stringify({ type, value, from, to });
      }
    }
    const preparation=ctx.enumValue(body.preparationMode??current.preparation_mode??'kitchen',PREPARATION_MODES,'item preparation mode');
    const packaging = body.takeawayPackagingFeePaise === undefined ? current.takeaway_packaging_fee_paise
      : body.takeawayPackagingFeePaise === null ? null
      : d.integer(body.takeawayPackagingFeePaise, 'Takeaway packaging fee per item', 0, 1000000);
    const productionCost = body.productionCostPaise === undefined ? current.production_cost_paise
      : body.productionCostPaise === null ? null
      : d.integer(body.productionCostPaise, 'Cost to make', 0, 10000000);
    const currentOutlet = body.tags !== undefined || body.cuisines !== undefined || body.customFilters !== undefined
      ? db.prepare("SELECT * FROM outlets WHERE id=?").get(outlet.id)
      : null;
    const catalog = currentOutlet && menuFilterCatalog(db, currentOutlet);
    function selection(values, choices, previous) {
      if (values === undefined) return previous;
      if (!Array.isArray(values) || values.length > 12) fail(400, "Use up to 12 selections per list.");
      const labels = new Map(choices.map(label => [menuFilterKey(label), label]));
      const selected = values.map(value => {
        const name = text(value, "Name", 40);
        const saved = labels.get(menuFilterKey(name));
        if (!saved) fail(400, "Add " + name + " in Point of sale before assigning it.");
        return saved;
      });
      return JSON.stringify([...new Set(selected)]);
    }
    const tags = selection(body.tags, catalog?.tags, current.tags_json);
    const cuisines = selection(body.cuisines, catalog?.cuisines, current.cuisines_json);
    let customFilters = current.custom_filters_json;
    if (body.customFilters !== undefined) {
      if (!body.customFilters || typeof body.customFilters !== "object" || Array.isArray(body.customFilters))
        fail(400, "Custom filters must be grouped by filter type.");
      const selected = Object.entries(body.customFilters).map(([id, values]) => {
        const group = catalog.groups.find(group => group.id === id);
        if (!group) fail(400, "This filter type is no longer available. Reopen the item and try again.");
        return [id, JSON.parse(selection(values, group.tags))];
      });
      customFilters = JSON.stringify(Object.fromEntries(selected));
    }
    const savedCatalog = catalog && JSON.stringify(catalog);
    if (savedCatalog && savedCatalog !== currentOutlet.menu_filters_json) {
      db.prepare("UPDATE outlets SET menu_filters_json=? WHERE id=?").run(savedCatalog, outlet.id);
    }
    db.prepare('UPDATE menu_items SET preparation_mode=?,takeaway_packaging_fee_paise=?,production_cost_paise=?,tags_json=?,cuisines_json=?,custom_filters_json=?,offer_json=? WHERE id=?')
      .run(preparation, packaging, productionCost, tags, cuisines, customFilters, offer, itemId);
  }
  function settle(order, body) {
    let payments;
    if (body.payments !== undefined) {
      if (
        !Array.isArray(body.payments) ||
        !body.payments.length ||
        body.payments.length > 10
      )
        fail(400, "Provide one to ten split payments.");
      payments = body.payments.map((p) => ({
        method: ctx.enumValue(
          p.method,
          ["cash", "card", "upi", "bank"],
          "payment method",
        ),
        amountPaise: d.money(p.amountPaise, "amountPaise"),
      }));
    } else
      payments = [
        {
          method: ctx.enumValue(
            body.method,
            ["cash", "card", "upi", "bank"],
            "payment method",
          ),
          amountPaise: order.total_paise,
        },
      ];
    if (payments.reduce((s, p) => s + p.amountPaise, 0) !== order.total_paise)
      fail(400, "Split payments must sum exactly to the bill total.");
    if (order.total_paise > 0 && payments.some((p) => p.amountPaise === 0))
      fail(400, "Split payment amounts must be positive.");
    d.consume(order);
    for (const payment of payments)
      db.prepare("INSERT INTO order_payments VALUES (?,?,?,?,?)").run(
        randomUUID(),
        order.id,
        payment.method,
        payment.amountPaise,
        d.now(),
      );
    db.prepare(
      "UPDATE orders SET payment_method=?,payment_status='paid',status='closed',revision=revision+1,paid_at=? WHERE id=?",
    ).run(
      payments.length > 1 ? "split" : payments[0].method,
      d.now(),
      order.id,
    );
    ctx.releasePrepaidKitchen(order);
  }
  return {
    handle,
    domain: d,
    authorizeLegacy,
    filterBootstrap,
    menuMetadata,
    settle,
    permission: d.permission,
    reserveCooking: cooking.reserve,
    availablePortions: cooking.availablePortions,
    runTaskAutomation: taskWorkspace.runAutomation,
  };
}
