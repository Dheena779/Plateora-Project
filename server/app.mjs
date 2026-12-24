import {imageDimensions} from './raster-image.mjs';
import { normalizeCustomerPhone, customerOrders, customerBalance } from "./customer-loyalty.mjs";
import { offerPerUnit } from "./menu-offers.mjs";
import { extrasTotal, MAX_EXTRA_PRICE_PAISE, MAX_MENU_EXTRAS } from "./menu-extras.mjs";
import { createClientBilling } from "./client-billing.mjs";
import { parseMenuCsv } from "./menu-csv.mjs";
import { menuFilterCatalog, menuFilterKey } from "./menu-filters.mjs";
import http from "node:http";
import {preparationFor,automaticReadyTakeaway} from './preparation.mjs';
import {usesCounterPickup} from './service-templates.mjs';
import {RESTAURANT_LICENCE_OPTIONS_VERSION, STANDARD_PLAN, standardPlanCode} from './plan-features.mjs';
import {tableWithBills} from './table-bills.mjs';
import {
  createHash,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { isIP } from "node:net";
import { resolve, extname } from "node:path";
import { openDatabase, transaction, createKitchenTicket } from "./database.mjs";
import { migrateSignInDevices, signInDevice, signInDevicesFor } from "./sign-in-devices.mjs";
import { migrateV02, permissionsFor } from "./v02-schema.mjs";
import { createV02 } from "./v02-routes.mjs";
import { createStaffActivity } from "./staff-activity.mjs";
import {migrateRestaurantService,outletServiceShape,orderTaxConfig,taxConfigFor,lineTaxSnapshot,taxableForOrder,orderLinePackagingRate,DEFAULT_TAKEAWAY_PACKAGING_PAISE} from './restaurant-service.mjs';
import {migratePlatform,createPlatform} from './platform.mjs';
import {createUpiPayments} from './upi-payments.mjs';
import {createBillHistory} from './bill-history.mjs';
import {createDeviceLicensing} from './device-licensing.mjs';
import {createCloudSync} from './cloud-sync.mjs';
import {createHubReplica} from './hub-replica.mjs';
import appPackage from '../package.json' with {type:'json'};
import {createOperatorConsole} from './operator-console.mjs';
import {createDatabaseBackups} from './database-backup.mjs';
import {createOutletAccounts} from './outlet-accounts.mjs';
import {createRestaurantAccounts} from './restaurant-accounts.mjs';
import {createRestaurantProfile} from './restaurant-profile.mjs';
import {createChangeFeed} from './change-feed.mjs';
import {createPlanAccess} from './plan-access.mjs';

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => {
  throw new ApiError(status, message);
};
const safeUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  username: u.username,
  role: u.role,
  businessId: u.business_id,
  planAccess: u.planAccess,
  permissions: u.role==='platform_admin'?Object.fromEntries(Object.keys(permissionsFor(u)).map(key=>[key,{read:false,write:false}])):permissionsFor(u),
  mustChangePassword:!!u.must_change_password,
});
const isPlainObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const nowISO = () => new Date().toISOString();
const dateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export const localDate = (value) => dateFormatter.format(new Date(value));
function text(value, name, max = 200, optional = false) {
  if (optional && value === undefined) return "";
  if (
    typeof value !== "string" ||
    value.length > max ||
    (!optional && !value.trim())
  )
    fail(
      400,
      `${name} must be ${optional ? "text" : "non-empty text"} of at most ${max} characters.`,
    );
  return value.trim();
}
function enumValue(value, values, name) {
  if (!values.includes(value)) fail(400, `Invalid ${name}.`);
  return value;
}
function positiveInt(value, name, max = 100) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max)
    fail(400, `${name} must be an integer between 1 and ${max}.`);
  return value;
}
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (isPlainObject(value))
    return `{${Object.keys(value)
      .sort()
      .map((k) => JSON.stringify(k) + ":" + stable(value[k]))
      .join(",")}}`;
  return JSON.stringify(value);
}

export function createApp({
  dbPath = ":memory:",
  assetsDir,
  seed = true,
  receiptOcr,
  platformEnv=process.env,
  platformNow=Date.now,
  paymentOptions={},
  billHistoryNow=Date.now,
  deviceOptions={},
  hubOptions={},
  taskOptions={},
} = {}) {
  const db = openDatabase(dbPath, seed);
  const loginAttempts = new Map();
  const loginAddressAttempts = new Map();
  const hostedBehindCaddy = platformEnv.MALAR_CADDY_HTTPS === "1";
  migrateV02(db);
  migrateRestaurantService(db);
  let platform;
  let upi;
  let billHistory;
  try {migratePlatform(db);platform=createPlatform({db,dbPath,fail,text,transaction,desktopConnection:hubOptions.connection,licenseAuthority:()=>devices.publicKey,licenseChanged:id=>changeFeed.publish(id)},{env:platformEnv,now:platformNow});}catch(error){db.close();throw error;}
  migrateSignInDevices(db);
  const plans=createPlanAccess({db,platform,fail});
  const tenantUser=user=>safeUser(plans.decorate(user));
  const devices=createDeviceLicensing({db,fail,text,platform,audit,issueSession:desktopSession},{env:platformEnv,...deviceOptions});
  const changeFeed=createChangeFeed();
  const cloudSync=createCloudSync({db,fail,devices,platform,onChange:changeFeed.publish});
  const hub=createHubReplica({db,fail,text,issueSession:desktopSession},hubOptions);
  const backups=createDatabaseBackups({db,fail},{env:platformEnv});
  const outletAccounts=createOutletAccounts({db,fail,text,platform,audit});
  const restaurantAccounts=createRestaurantAccounts({db,dbPath,fail,text,platform});
  const restaurantProfile=createRestaurantProfile({db,fail,text,platform,outletFor:(...args)=>outletFor(...args),audit});
  const getUser = (id) => db.prepare("SELECT * FROM users WHERE id=?").get(id);
  const allowedOutlets = (user) =>
    (user.role === "owner"
      ? db
          .prepare(
            "SELECT id,name,address,code FROM outlets WHERE business_id=? ORDER BY rowid",
          )
          .all(user.business_id)
      : db
          .prepare(
            "SELECT o.id,o.name,o.address,o.code FROM outlets o JOIN user_outlets u ON o.id=u.outlet_id WHERE u.user_id=? AND o.business_id=? ORDER BY o.rowid",
          )
          .all(user.id, user.business_id)).filter(outlet=>plans.outletAllowed(user,outlet.id));
  const staffActivity = createStaffActivity({ db, fail, localDate, allowedOutlets });
  function outletFor(user, value) {
    const id = text(value, "outletId", 100);
    const outlet = db.prepare("SELECT * FROM outlets WHERE id=?").get(id);
    if (!outlet) fail(404, "Outlet not found.");
    if (outlet.business_id !== user.business_id)
      fail(403, "This outlet belongs to another business.");
    if(!plans.outletAllowed(user,id))plans.requireFeature(user,'multiple_outlets');
    if (
      user.role !== "owner" &&
      !db
        .prepare("SELECT 1 FROM user_outlets WHERE user_id=? AND outlet_id=?")
        .get(user.id, id)
    )
      fail(403, "You do not have access to this outlet.");
    return outlet;
  }
  const owner = (user) => {
    if (user.role !== "owner") fail(403, "Owner access is required.");
  };
  function sessionFor(req) {
    const raw = req.headers.cookie
      ?.split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith("malar_session="))
      ?.slice("malar_session=".length);
    if (!raw || !/^[a-f0-9]{64}$/.test(raw)) return null;
    const session = db
      .prepare("SELECT * FROM sessions WHERE id=? AND expires_at>?")
      .get(raw, Date.now());
    if (!session) return null;
    const user = getUser(session.user_id);
    return user?.active && platform.acceptsAccount(user) ? { session, user } : null;
  }
  const sessionPayload = (auth) => ({
    user: tenantUser(auth.user),
    outlets: allowedOutlets(auth.user),
    csrfToken: auth.session.csrf_token,
    license:platform.licenseFor(auth.user),
  });
  const operatorConsole=createOperatorConsole({db,fail,text,platform,sessionPayload});
  const clientBilling=createClientBilling({db,fail,text,platform});
  function issueSession(user, req) {
    if(!platform.acceptsAccount(user)) fail(403,"This account belongs to a discontinued workspace.");
    const now = Date.now();
    const current = req ? sessionFor(req) : null;
    const replacing = current?.user.id === user.id ? current.session.id : "";
    const session = {
      id: randomBytes(32).toString("hex"),
      csrf_token: randomBytes(24).toString("hex"),
      expires_at: now + 12 * 3600000,
    };
    transaction(db, () => {
      const deviceId = user.role === "platform_admin" ? null
        : signInDevice(db, user.id, req?.headers["x-plateora-device"], replacing, now, req?.headers["user-agent"]);
      db.prepare("DELETE FROM sessions WHERE expires_at<=? OR id=?").run(now, replacing);
      db.prepare("INSERT INTO sessions VALUES (?,?,?,?)").run(session.id, user.id, session.csrf_token, session.expires_at);
      if (deviceId) db.prepare("INSERT INTO session_sign_in_devices VALUES (?,?)").run(session.id, deviceId);
    });
    return {payload:sessionPayload({session,user}),cookie:`malar_session=${session.id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`};
  }
  function desktopSession(userId, req) {
    const user = getUser(userId);
    if (!user?.active) fail(401, "This account is unavailable. Please sign in again.");
    return issueSession(user, req);
  }
  const itemShape = (i) => ({
    productionCostPaise: i.production_cost_paise,
    tags: JSON.parse(i.tags_json || "[]"),
    cuisines: JSON.parse(i.cuisines_json || "[]"),
    customFilters: JSON.parse(i.custom_filters_json || "{}"),
    extras: JSON.parse(i.extras_json || "[]"),
    offer: JSON.parse(i.offer_json || "null"),
    availableForSale: Boolean(i.available),
    id: i.id,
    name: i.name,
    description: i.description,
    category: i.category,
    pricePaise: i.price_paise,
    available:
      !i.removed_at && Boolean(i.available) &&
      (!i.publish_at || i.publish_at <= nowISO()) &&
      (!i.archive_at || i.archive_at > nowISO()),
    vegetarian: Boolean(i.vegetarian),
    code: i.code,
    taxBps: i.tax_bps,
    photoUrl: i.photo_hash ? `/api/menu/${encodeURIComponent(i.id)}/photo?outletId=${encodeURIComponent(i.outlet_id)}&v=${i.photo_hash}` : null,
    preparationMode:i.preparation_mode || 'kitchen',
    publishAt: i.publish_at,
    archiveAt: i.archive_at,
    channelPrices: JSON.parse(i.channel_prices_json || "{}"),
    takeawayPackagingFeePaise: i.takeaway_packaging_fee_paise,
  });
  const orderItemShape = (i) => ({
    id: i.id,
    menuItemId: i.menu_item_id,
    name: i.name,
    pricePaise: i.price_paise,
    quantity: i.quantity,
    notes: i.notes,
    takeawayAddon: Boolean(i.takeaway_addon),
    extras: JSON.parse(i.extras_json || "[]"),
    taxBps: i.tax_bps,
    taxPaise: i.tax_paise,
    discountPaise: i.discount_paise,
    offerUnitPaise: i.offer_unit_paise,
    preparationMode:i.preparation_mode || 'kitchen',
    taxMode:i.tax_mode || 'exclusive',
    cgstBps:i.cgst_bps,sgstBps:i.sgst_bps,cgstPaise:i.cgst_paise,sgstPaise:i.sgst_paise,
    taxablePaise:i.service_snapshot?i.taxable_paise:i.price_paise*i.quantity-i.discount_paise,
    baseSubtotalPaise:i.base_subtotal_paise,
    packagingTaxablePaise:i.packaging_taxable_paise,
    taxBreakdownSource:i.tax_breakdown_source,unallocatedTaxPaise:i.tax_breakdown_source==='configured'?i.unallocated_tax_paise || 0:i.tax_paise,
  });
  function ticketShape(ticket) {
    if (!ticket) return null;
    const order = db
      .prepare("SELECT * FROM orders WHERE id=?")
      .get(ticket.order_id);
    const table = order.table_id
      ? db
          .prepare("SELECT name FROM restaurant_tables WHERE id=?")
          .get(order.table_id)
      : null;
    const number = `${order.number} / KOT ${ticket.batch_number}`;
    return {
      id: ticket.id,
      ticketId: ticket.id,
      orderId: order.id,
      outletId: order.outlet_id,
      number,
      orderNumber: order.number,
      ticketNumber: number,
      batch: ticket.batch_number,
      orderType: order.order_type,
      tableId: order.table_id,
      tableName: table?.name ?? null,
      customerName:order.customer_name,
      source: order.source,
      notes: order.notes,
      createdAt: ticket.created_at,
      kitchenStatus: ticket.kitchen_status,
      paymentStatus: order.payment_status,
      startedAt: ticket.started_at,
      readyAt: ticket.ready_at,
      servedAt: ticket.served_at,
      targetMinutes: ticket.target_minutes,
      items: db
        .prepare(
          `SELECT i.*, m.description AS menu_description
             FROM kitchen_ticket_items k
             JOIN order_items i ON i.id=k.order_item_id
             LEFT JOIN menu_items m ON m.id=i.menu_item_id AND m.outlet_id=?
             WHERE k.ticket_id=? ORDER BY i.rowid`,
        )
        .all(order.outlet_id, ticket.id)
        .map(item => ({ ...orderItemShape(item), description: item.menu_description || "" })),
    };
  }
  const ticketsForOrder = (id) =>
    db
      .prepare(
        "SELECT * FROM kitchen_tickets WHERE order_id=? ORDER BY batch_number",
      )
      .all(id)
      .map(ticketShape);
  const ticketsForOutlet = (id) =>
    db
      .prepare(
        "SELECT t.* FROM kitchen_tickets t JOIN orders o ON o.id=t.order_id WHERE t.outlet_id=? AND t.kitchen_status<>'cancelled' AND o.status<>'cancelled' ORDER BY t.created_at,t.rowid",
      )
      .all(id)
      .map(ticketShape);
  function updateAggregateKitchen(orderId, incrementRevision = true) {
    const statuses = db
      .prepare(
        "SELECT kitchen_status FROM kitchen_tickets WHERE order_id=? AND kitchen_status<>'cancelled'",
      )
      .all(orderId)
      .map((t) => t.kitchen_status);
    const status =
      !statuses.length || statuses.every((s) => s === "ready")
        ? "ready"
        : statuses.includes("preparing")
          ? "preparing"
          : "pending";
    db.prepare(
      `UPDATE orders SET kitchen_status=?${incrementRevision ? ",revision=revision+1" : ""} WHERE id=?`,
    ).run(status, orderId);
  }
  function orderShape(row) {
    if (!row) return null;
    const table = row.table_id
      ? db
          .prepare("SELECT name FROM restaurant_tables WHERE id=?")
          .get(row.table_id)
      : null;
    const items = db.prepare("SELECT * FROM order_items WHERE order_id=? ORDER BY rowid").all(row.id)
      .map(line => ({...orderItemShape(line), packagingRatePaise: orderLinePackagingRate(row, line)}));
    const packagingFeePerItemPaise = row.packaging_fee_per_item_paise;
    const hasToken = row.source === "pos" && !row.collection_disabled && (row.order_type === "takeaway" || (row.order_type === "dine-in" && row.fulfillment_mode === "counter"));
    return {
      id: row.id,
      number: row.number,
      ...staffActivity.orderActors(row.id),
      ...(billHistory?billHistory.orderFields(row):{}),
      outletId: row.outlet_id,
      revision: row.revision,
      orderType: row.order_type,
      tableId: row.table_id,
      tableName: table?.name ?? null,
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      loyaltyPoints: row.loyalty_points,
      notes: row.notes,
      source: row.source,
      status: row.status,
      kitchenStatus: row.kitchen_status,
      paymentStatus: row.payment_status,
      paymentMethod: row.payment_method,
      paymentVerification: upi?.evidenceForOrder(row.id) || null,
      payments: db
        .prepare(
          "SELECT method,amount_paise FROM order_payments WHERE order_id=? ORDER BY rowid",
        )
        .all(row.id)
        .map((p) => ({ method: p.method, amountPaise: p.amount_paise })),
      channel: row.channel,
      fulfillment:row.fulfillment_mode??'kitchen',
      fulfillmentReason:row.fulfillment_reason??'',
      discountType: row.discount_type,
      discountValue: row.discount_value,
      discountReason: row.discount_reason,
      roundOffPaise:row.round_off_paise,
      roundOffMode:row.round_off_mode,
      roundOffTargetPaise:row.round_off_target_paise,
      roundOffReason:row.round_off_reason,
      unroundedTotalPaise:row.total_paise+row.loyalty_points*100-(row.round_off_paise||0),
      taxConfig:orderTaxConfig(row),taxMode:orderTaxConfig(row).enabled ? orderTaxConfig(row).priceMode : "exclusive",
      cgstPaise:row.cgst_paise,sgstPaise:row.sgst_paise,taxablePaise:taxableForOrder(row),baseSubtotalPaise:row.base_subtotal_paise,
      taxBreakdownSource:row.tax_breakdown_source,unallocatedTaxPaise:row.tax_breakdown_source==='configured'?row.unallocated_tax_paise || 0:row.tax_paise,
      prepaidService: Boolean(row.prepaid_service),
      serviceWorkflow: row.service_workflow,
      collectionToken: hasToken ? row.number : null,
      collectionStatus: !hasToken ? null
        : row.status === "cancelled" ? "cancelled"
        : row.collected_at ? "collected"
        : row.payment_status !== "paid" ? "awaiting_payment"
        : row.kitchen_status === "ready" ? "ready_for_collection" : "awaiting_kitchen",
      collectedAt:row.collected_at || null,collectedBy:row.collected_by_json?JSON.parse(row.collected_by_json):null,
      cogsPaise: row.cogs_paise,
      subtotalPaise: row.subtotal_paise,
      packagingFeePerItemPaise,
      packagingUsesMenu: Boolean(row.packaging_uses_menu),
      deliveryFeePaise: row.delivery_fee_paise,
      packagingDefaultPaise: row.packaging_default_paise,
      standardPricing: Boolean(row.standard_pricing),
      packagingFeePaise: items.reduce((amount, item) => amount + item.quantity * item.packagingRatePaise, 0),
      discountPaise: row.discount_paise,
      offerDiscountPaise: items.reduce((sum,item) => sum + (item.offerUnitPaise || 0) * item.quantity,0),
      taxPaise: row.tax_paise,
      totalPaise: row.total_paise,
      createdAt: row.created_at,
      paidAt: row.paid_at,
      kitchenTickets: ticketsForOrder(row.id),
      items,
    };
  }
  const ordersFor = (id) =>
    db
      .prepare(
        "SELECT * FROM orders WHERE outlet_id=? ORDER BY created_at DESC, rowid DESC",
      )
      .all(id)
      .map(orderShape);
  function statsFor(outletId) {
    const all = db
      .prepare("SELECT * FROM orders WHERE outlet_id=?")
      .all(outletId);
    const today = localDate(Date.now());
    const paid = all.filter(
      (o) =>
        o.status === "closed" &&
        o.payment_status === "paid" &&
        localDate(o.paid_at ?? o.created_at) === today,
    );
    const sales = paid.reduce((sum, o) => sum + o.total_paise, 0);
    const credited=Number(db.prepare('SELECT COALESCE(SUM(amount_paise),0) n FROM bill_credit_notes WHERE outlet_id=? AND credit_date=?').get(outletId,today).n);
    return {
      todaySalesPaise: sales-credited,
      grossTodaySalesPaise:sales,todayCreditsPaise:credited,
      todayRoundOffPaise:paid.reduce((sum,order)=>sum+order.round_off_paise,0),
      roundOffPaise:paid.reduce((sum,order)=>sum+order.round_off_paise,0),
      todayOrders: all.filter((o) => localDate(o.created_at) === today).length,
      openOrders: all.filter((o) => o.status === "open").length,
      avgBillPaise: paid.length ? Math.round(sales / paid.length) : 0,
    };
  }
  function subscriptionFor(id) {
    const s = db
      .prepare("SELECT * FROM subscriptions WHERE outlet_id=?")
      .get(id);
    return s
      ? { plan: s.plan, status: s.status, expiresAt: s.expires_at }
      : null;
  }
  function audit(user, outletId, action, recordId) {
    db.prepare(
      "INSERT INTO audit_log(user_id,outlet_id,action,record_id,created_at) VALUES (?,?,?,?,?)",
    ).run(user.id, outletId, action, recordId, nowISO());
  }
  function command(user, outletId, action, payload, fn) {
    const id = text(payload.commandId, "commandId", 120);
    if (!/^[\w-]+$/.test(id)) fail(400, "commandId has invalid characters.");
    const hash = createHash("sha256").update(stable(payload)).digest("hex");
    return transaction(db, () => {
      const prior = db
        .prepare(
          "SELECT * FROM commands WHERE user_id=? AND outlet_id=? AND action=? AND command_id=?",
        )
        .get(user.id, outletId, action, id);
      if (prior) {
        if (prior.payload_hash !== hash)
          fail(409, "This commandId was already used with different data.");
        return JSON.parse(prior.response_json);
      }
      const result = fn();
      db.prepare("INSERT INTO commands VALUES (?,?,?,?,?,?)").run(
        user.id,
        outletId,
        action,
        id,
        hash,
        JSON.stringify(result),
      );
      return result;
    });
  }
  function linesFor(outletId, value, channel = "dine-in", standardPricing = false) {
    if (!Array.isArray(value) || value.length < 1 || value.length > 50)
      fail(400, "Include between 1 and 50 order lines.");
    return value.map((raw) => {
      if (!isPlainObject(raw)) fail(400, "Invalid order line.");
      if(raw.takeawayAddon!==undefined&&typeof raw.takeawayAddon!=='boolean')fail(400,'Choose whether to pack the item for takeaway.');
      const menuId = text(raw.menuItemId, "menuItemId", 160);
      const item = db
        .prepare("SELECT * FROM menu_items WHERE id=? AND outlet_id=?")
        .get(menuId, outletId);
      if (!item) fail(400, "An item does not belong to this outlet.");
      if (!itemShape(item).available)
        fail(409, `${item.name} is currently unavailable.`);
      const channelPrices = JSON.parse(item.channel_prices_json || "{}");
      const basePrice = standardPricing ? item.price_paise : channelPrices[channel] ?? item.price_paise;
      const ids = raw.extraIds === undefined ? [] : raw.extraIds;
      if (!Array.isArray(ids) || ids.length > MAX_MENU_EXTRAS ||
          ids.some(id => typeof id !== "string") || new Set(ids).size !== ids.length)
        fail(400, "Choose each extra at most once.");
      const extras = JSON.parse(item.extras_json).filter(extra => ids.includes(extra.id));
      if (extras.length !== ids.length ||
          (raw.expectedExtrasPaise !== undefined && raw.expectedExtrasPaise !== extrasTotal(extras)))
        fail(409, "Extras changed for " + item.name + ". Remove the dish and add it again.");
      return {
        extras,
        item: {
          ...item,
          price_paise: basePrice,
        },
        quantity: positiveInt(raw.quantity, "quantity"),
        notes: text(raw.notes, "item notes", 250, true),
        takeawayAddon: raw.takeawayAddon===true,
      };
    });
  }
  function insertLines(orderId, lines, trackCooking, counterOnly = false) {
    const order=db.prepare('SELECT * FROM orders WHERE id=?').get(orderId),config=orderTaxConfig(order);
    if(lines.some(line=>line.takeawayAddon)&&(order.source!=='pos'||order.order_type!=='dine-in'||!order.table_id))
      fail(400,'Takeaway add-ons are available on dine-in table bills.');
    const outlet=lines.some(line=>line.takeawayAddon)?db.prepare('SELECT takeaway_packaging_enabled,default_packaging_paise FROM outlets WHERE id=?').get(order.outlet_id):null;
    const insert = db.prepare(
        "INSERT INTO order_items(id,order_id,menu_item_id,name,price_paise,quantity,notes,tax_bps,packaging_rate_paise,estimated_unit_cost_paise,offer_unit_paise,takeaway_addon,extras_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      ),
      ids = [];
    for (const l of lines) {
      const id = randomUUID();
      const tax=lineTaxSnapshot(config,l.item);
      insert.run(
        id,
        orderId,
        l.item.id,
        l.item.name,
        l.item.price_paise + extrasTotal(l.extras),
        l.quantity,
        l.notes,
        tax.taxBps,
        l.takeawayAddon
          ? (outlet.takeaway_packaging_enabled ? l.item.takeaway_packaging_fee_paise ?? outlet.default_packaging_paise ?? DEFAULT_TAKEAWAY_PACKAGING_PAISE : 0)
          : order.packaging_uses_menu ? l.item.takeaway_packaging_fee_paise ?? order.packaging_default_paise : null,
        l.item.production_cost_paise,
        order.source === "pos" ? offerPerUnit(JSON.parse(l.item.offer_json || "null"), l.item.price_paise, nowISO()) : 0,
        Number(l.takeawayAddon),
        JSON.stringify(l.extras),
      );
      const configured=order.tax_breakdown_source==='configured';
      const preparation = l.takeawayAddon ? preparationFor(l.item.preparation_mode,"takeaway") : counterOnly ? "counter" : preparationFor(l.item.preparation_mode,order.order_type);
      let work = preparation;
      if (preparation === "counter" && order.source === "pos") {
        if(l.takeawayAddon) work = "packing";
        else if (order.prepaid_service && order.order_type === "takeaway" && order.service_workflow !== "food-court") work = "packing";
        else if (order.standard_pricing && order.table_id) work = "plating";
      }
      db.prepare('UPDATE order_items SET tax_mode=?,cgst_bps=?,sgst_bps=?,preparation_mode=?,service_snapshot=1,tax_breakdown_source=? WHERE id=?').run(tax.taxMode,configured?tax.cgstBps:0,configured?tax.sgstBps:0,work,configured?'configured':'legacy-unallocated',id);
      if (trackCooking) extension.reserveCooking(order, id, l.item, l.quantity);
      ids.push(id);
    }
    return ids;
  }
  function packOrderItems(order, outlet, body) {
    if (order.source !== "pos" || order.order_type !== "dine-in" || !order.table_id || order.fulfillment_mode === "prepacked")
      fail(400, "Only dine-in table items can be packed on the same bill.");
    if (body.revision !== order.revision) fail(409, "This bill changed. Refresh it before packing items.");
    if (!Array.isArray(body.lines) || !body.lines.length || body.lines.length > 1000)
      fail(400, "Choose the portions to pack.");

    const selectLine = db.prepare(`SELECT oi.*, m.takeaway_packaging_fee_paise,
      k.ticket_id, t.kitchen_status AS ticket_status
      FROM order_items oi JOIN menu_items m ON m.id=oi.menu_item_id
      LEFT JOIN kitchen_ticket_items k ON k.order_item_id=oi.id
      LEFT JOIN kitchen_tickets t ON t.id=k.ticket_id
      WHERE oi.id=? AND oi.order_id=?`);
    const ids = new Set();
    for (const request of body.lines) {
      const id = text(request?.itemId, "itemId", 160);
      if (ids.has(id)) fail(400, "Choose each bill line once.");
      ids.add(id);
      const line = selectLine.get(id, order.id);
      if (!line || line.takeaway_addon) fail(409, "This item is no longer available to pack from the bill.");
      const quantity = extension.domain.integer(request.quantity, "quantity", 1, line.quantity);
      const rate = outlet.takeaway_packaging_enabled
        ? line.takeaway_packaging_fee_paise ?? outlet.default_packaging_paise ?? DEFAULT_TAKEAWAY_PACKAGING_PAISE
        : 0;
      const preparation = line.ticket_status === "ready" || ["counter", "plating"].includes(line.preparation_mode)
        ? "packing" : line.preparation_mode;
      if (quantity === line.quantity) {
        db.prepare("UPDATE order_items SET takeaway_addon=1,packaging_rate_paise=?,preparation_mode=? WHERE id=?")
          .run(rate, preparation, id);
        continue;
      }

      const packedId = randomUUID();
      // Recalculation writes the derived amounts using the original sale snapshots.
      db.prepare(`INSERT INTO order_items (id, order_id, menu_item_id, name, price_paise, quantity, notes,
        tax_bps, estimated_unit_cost_paise, offer_unit_paise, tax_mode, cgst_bps, sgst_bps,
        tax_breakdown_source, service_snapshot, takeaway_addon, packaging_rate_paise, preparation_mode, extras_json)
        SELECT ?, order_id, menu_item_id, name, price_paise, ?, notes,
        tax_bps, estimated_unit_cost_paise, offer_unit_paise, tax_mode, cgst_bps, sgst_bps,
        tax_breakdown_source, service_snapshot, 1, ?, ?, extras_json FROM order_items WHERE id=?`)
        .run(packedId, quantity, rate, preparation, id);
      db.prepare("UPDATE order_items SET quantity=quantity-? WHERE id=?").run(quantity, id);
      if (line.ticket_id) {
        db.prepare("INSERT INTO kitchen_ticket_items (ticket_id,order_item_id) VALUES (?,?)")
          .run(line.ticket_id, packedId);
      }

      const allocations = db.prepare(`SELECT a.* FROM cooking_allocations a JOIN cooking_batches b ON b.id=a.batch_id
        WHERE a.order_item_id=? ORDER BY b.created_at,b.id`).all(id);
      // Keep the same reserved stock, assigning the latest allocated units to the split line.
      let units = allocations.reduce((sum, allocation) => sum + allocation.quantity, 0) / line.quantity * quantity;
      if (!Number.isInteger(units)) fail(409, "The existing stock allocation could not be split.");
      for (const allocation of allocations.reverse()) {
        if (!units) break;
        const moved = Math.min(units, allocation.quantity);
        if (moved === allocation.quantity) {
          db.prepare("UPDATE cooking_allocations SET order_item_id=? WHERE order_item_id=? AND batch_id=?")
            .run(packedId, id, allocation.batch_id);
        } else {
          db.prepare("UPDATE cooking_allocations SET quantity=quantity-? WHERE order_item_id=? AND batch_id=?")
            .run(moved, id, allocation.batch_id);
          db.prepare("INSERT INTO cooking_allocations (batch_id,order_item_id,outlet_id,quantity) VALUES (?,?,?,?)")
            .run(allocation.batch_id, packedId, outlet.id, moved);
        }
        units -= moved;
      }
    }
    recalculate(order.id, outlet);
    db.prepare("UPDATE orders SET revision=revision+1 WHERE id=?").run(order.id);
  }
  function saveMenuItem(user, outlet, body, existing) {
    const values = {
      name: body.name ?? existing?.name,
      description: body.description ?? existing?.description ?? "",
      category: body.category ?? existing?.category,
      pricePaise: body.pricePaise ?? existing?.price_paise,
      vegetarian:
        body.vegetarian ?? (existing ? Boolean(existing.vegetarian) : true),
      available:
        body.available ?? (existing ? Boolean(existing.available) : true),
    };
    text(values.name, "name", 100);
    text(values.description, "description", 300, true);
    text(values.category, "category", 60);
    if (
      !Number.isSafeInteger(values.pricePaise) ||
      values.pricePaise < 0 ||
      values.pricePaise > 10000000
    )
      fail(400, "pricePaise must be an integer between 0 and 10000000.");
    if (
      typeof values.vegetarian !== "boolean" ||
      typeof values.available !== "boolean"
    )
      fail(400, "Availability and vegetarian must be booleans.");
    const id = existing?.id ?? randomUUID();
    if (existing)
      db.prepare(
        "UPDATE menu_items SET name=?,description=?,category=?,price_paise=?,vegetarian=?,available=? WHERE id=? AND outlet_id=?",
      ).run(
        values.name.trim(),
        values.description.trim(),
        values.category.trim(),
        values.pricePaise,
        Number(values.vegetarian),
        Number(values.available),
        id,
        outlet.id,
      );
    else
      db.prepare(
        "INSERT INTO menu_items(id,outlet_id,name,description,category,price_paise,vegetarian,available) VALUES (?,?,?,?,?,?,?,?)",
      ).run(
        id,
        outlet.id,
        values.name.trim(),
        values.description.trim(),
        values.category.trim(),
        values.pricePaise,
        Number(values.vegetarian),
        Number(values.available),
      );
    extension.menuMetadata(id, body, outlet);
    if (body.extras !== undefined) {
      if (!Array.isArray(body.extras) || body.extras.length > MAX_MENU_EXTRAS)
        fail(400, "Use up to " + MAX_MENU_EXTRAS + " extras per dish.");
      const extras = body.extras.map(extra => {
        if (!isPlainObject(extra)) fail(400, "Enter a name and price for each extra.");
        const { pricePaise } = extra;
        const name = text(extra.name, "Extra name", 60);
        const extraId = extra.id === undefined ? randomUUID() : text(extra.id, "Extra ID", 100);
        if (!Number.isSafeInteger(pricePaise) || pricePaise < 0 || pricePaise > MAX_EXTRA_PRICE_PAISE)
          fail(400, "Enter an extra price between ₹0 and ₹10,000.");
        return { id: extraId, name, pricePaise };
      });
      if (new Set(extras.map(extra => extra.id)).size !== extras.length ||
          new Set(extras.map(extra => menuFilterKey(extra.name))).size !== extras.length)
        fail(400, "Give each extra a different name.");
      db.prepare("UPDATE menu_items SET extras_json=? WHERE id=?").run(JSON.stringify(extras), id);
    }
    if (body.photoJpeg !== undefined) {
      let photo = null;
      if (body.photoJpeg !== null) {
        if (typeof body.photoJpeg !== "string" || body.photoJpeg.length > 262144 ||
            !/^[A-Za-z0-9+/]+={0,2}$/.test(body.photoJpeg))
          fail(400, "Choose a valid item photo.");
        photo = Buffer.from(body.photoJpeg, "base64");
        const size = imageDimensions(photo, "image/jpeg");
        if (photo.toString("base64") !== body.photoJpeg || !size || size.some(value => value < 1 || value > 720))
          fail(400, "Choose a valid item photo.");
      }
      db.prepare("UPDATE menu_items SET photo_jpeg=?,photo_hash=? WHERE id=?")
        .run(photo, photo && createHash("sha256").update(photo).digest("hex"), id);
    }
    audit(
      user,
      outlet.id,
      existing ? "menu.updated" : "menu.created",
      id,
    );
    return {
      item: itemShape(
        db.prepare("SELECT * FROM menu_items WHERE id=?").get(id),
      ),
    };
  }
  function createRoutedTicket(orderId, lineIds, defer = false) {
    const needsWork = db.prepare("SELECT 1 FROM order_items WHERE id=? AND preparation_mode IN ('kitchen','packing','plating')");
    const kitchen = lineIds.filter(id => needsWork.get(id));
    if (kitchen.length && defer) db.prepare("UPDATE orders SET kitchen_status='pending' WHERE id=?").run(orderId);
    else if (kitchen.length) createKitchenTicket(db, orderId, kitchen);
    else if (!defer) updateAggregateKitchen(orderId, false);
  }
  function releasePrepaidKitchen(order) {
    if (!order.prepaid_service) return;
    const items = db.prepare("SELECT id FROM order_items WHERE order_id=? ORDER BY rowid").all(order.id);
    createRoutedTicket(order.id, items.map(item => item.id));
  }
  function recalculate(orderId, outlet) {
    extension.domain.recalculate(orderId);
  }
  function findOrder(id, outletId) {
    const row = db
      .prepare("SELECT * FROM orders WHERE id=? AND outlet_id=?")
      .get(id, outletId);
    if (!row) fail(404, "Order not found in this outlet.");
    return row;
  }
  const requireOpen = (row) => {
    if (row.status !== "open" || row.payment_status !== "unpaid")
      fail(409, "This order is already settled or cancelled.");
  };
  function createOrder(user, outlet, body, source = "pos", fulfillmentContext = {}) {
    const prepacked=fulfillmentContext.fulfillment==='prepacked';
    if(prepacked&&source!=='simulation')fail(400,'Prepared fulfillment is restricted to the delivery acceptance workflow.');
    const type =
      source === "simulation"
        ? "delivery"
        : enumValue(body.orderType, ["dine-in", "takeaway", "delivery"], "order type");
    const requestedPackagingRate = body.packagingFeePerItemPaise === undefined
      ? 0
      : extension.domain.integer(body.packagingFeePerItemPaise, "Packaging fee per item", 0, 1000000);
    if (body.packagingUsesMenu !== undefined && typeof body.packagingUsesMenu !== "boolean")
      fail(400, "Choose whether this bill uses menu packaging rates.");
    if ((requestedPackagingRate > 0 || body.packagingUsesMenu) && (source !== "pos" || type === "dine-in" || (type === "delivery" && !body.packagingUsesMenu)))
      fail(400, "Packaging fees are available for POS takeaway and delivery orders.");
    if (body.packagingUsesMenu && body.packagingFeePerItemPaise !== undefined)
      fail(400, "Choose menu packaging rates or enter a uniform rate.");
    const packagingUsesMenu = Boolean(outlet.takeaway_packaging_enabled && body.packagingUsesMenu);
    const packagingFeePerItemPaise = outlet.takeaway_packaging_enabled ? requestedPackagingRate : 0;
    const standardPricing = source === "pos" && body.standardPricing === true;
    const deliveryFeePaise = source === "pos" && type === "delivery" ? outlet.delivery_fee_paise : 0;
    const roundMode = body.roundMode === undefined ? (outlet.automatic_round_off ? "nearest" : "none")
      : enumValue(body.roundMode, ["nearest", "none"], "round-off mode");
    let manualDiscount = null;
    if (body.billDiscount !== undefined || body.roundMode !== undefined) {
      extension.permission(user, "discounts", true);
      if (body.roundMode !== undefined && !outlet.manual_round_off_enabled) fail(403, "Manual round-off is disabled for this outlet.");
      if (body.billDiscount !== undefined) {
        if (!outlet.manual_discount_enabled) fail(403, "Manual discounts are disabled for this outlet.");
        const discountType = enumValue(body.billDiscount?.type, ["percent", "fixed"], "discount type");
        const value = body.billDiscount.value;
        if (discountType === "fixed") extension.domain.money(value, "discount value");
        else if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) fail(400, "Percent discount must be between zero and 100.");
        manualDiscount = {type:discountType,value:Math.round(value * 100) / 100};
      }
    }
    if(body.fulfillment!==undefined && !['counter','kitchen','prepacked'].includes(body.fulfillment))fail(400,'Choose kitchen or counter fulfillment.');
    if(body.fulfillment==='counter' && (source!=='pos'||!['dine-in','takeaway'].includes(type)))fail(400,'Counter service is available for dine-in and takeaway orders.');
    let counter=source==='pos'&&((type==='takeaway'&&(body.fulfillment??outlet.takeaway_fulfillment)==='counter') || (type==='dine-in'&&body.fulfillment==='counter'));
    if (source === "pos" && ['dine-in','takeaway'].includes(type)) {
      if (outlet.service_workflow === 'kitchen') {
        if (body.fulfillment === 'counter') fail(400,'This outlet uses kitchen service.');
        counter = false;
      }
      if (usesCounterPickup(outlet.service_workflow)) counter = true;
      if (counter) plans.requireFeature(user,'counter_service');
    }
    if(body.newTableBill!==undefined&&typeof body.newTableBill!=='boolean')fail(400,'Choose whether to create a separate table bill.');
    const channel =
      source === "simulation"
        ? enumValue(
            body.channel ?? "delivery",
            ["delivery", "website", "swiggy", "zomato"],
            "channel",
          )
        : type;
    let tableId = null;
    if (type === "dine-in" && counter && body.tableId)
      fail(400, "Counter pickup uses a collection token without a table.");
    if (type === "dine-in" && !counter) {
      plans.requireFeature(user,'tables');
      tableId = text(body.tableId, "tableId", 160);
      if (
        db
          .prepare(
            "SELECT state FROM restaurant_tables WHERE id=? AND outlet_id=?",
          )
          .get(tableId, outlet.id)?.state === "maintenance"
      )
        fail(409, "This table is under maintenance. Choose another table.");
      if (
        !db
          .prepare("SELECT 1 FROM restaurant_tables WHERE id=? AND outlet_id=?")
          .get(tableId, outlet.id)
      )
        fail(400, "Select a table belonging to this outlet.");
      if (body.newTableBill!==true&&
        db
          .prepare("SELECT id FROM orders WHERE table_id=? AND status='open'")
          .get(tableId)
      )
        fail(
          409,
          "This table has open bills. Open the correct bill, or explicitly start a separate bill for another group.",
        );
    } else if (
      type !== "dine-in" && body.tableId !== null &&
      body.tableId !== undefined &&
      body.tableId !== ""
    )
      fail(400, "Only dine-in orders can have a table.");
    const lines = linesFor(outlet.id, body.items, channel, standardPricing),
      id = randomUUID(),
      number = `${outlet.code}-${outlet.next_order}`;
    const {features, workspace} = plans.accessFor(user);
    if(features.counter_service&&source==='pos'&&body.fulfillment===undefined&&outlet.service_workflow!=='kitchen'&&automaticReadyTakeaway(type,lines.map(line=>line.item)))counter=true;
    if(fulfillmentContext.quotedLines){
      if(source!=='simulation'||!Array.isArray(fulfillmentContext.quotedLines)||fulfillmentContext.quotedLines.length!==lines.length)fail(400,'Invalid delivery price snapshots.');
      lines.forEach((line,index)=>{const quote=fulfillmentContext.quotedLines[index];if(quote.menuItemId!==line.item.id||quote.quantity!==line.quantity)fail(400,'Delivery item snapshot does not match its order.');const price=extension.domain.money(quote.pricePaise,'quoted price'),tax=extension.domain.integer(quote.taxBps??line.item.tax_bps,'quoted tax rate',0,10000);line.item={...line.item,price_paise:price,tax_bps:tax,name:text(quote.name??line.item.name,'quoted item name',150)};});
    }
    if (lines.reduce((sum, line) => sum + line.quantity, 0) > 1000)
      fail(400, "Order quantity exceeds the supported limit.");
    db.prepare("UPDATE outlets SET next_order=next_order+1 WHERE id=?").run(
      outlet.id,
    );
    db.prepare(
      "INSERT INTO orders(id,outlet_id,number,order_type,table_id,customer_name,notes,source,created_at,packaging_fee_per_item_paise,packaging_uses_menu,round_off_mode) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
    ).run(
      id,
      outlet.id,
      number,
      type,
      tableId,
      text(body.customerName, "customer name", 120, true),
      text(body.notes, "order notes", 500, true),
      source,
      nowISO(),
      packagingFeePerItemPaise,
      Number(packagingUsesMenu),
      roundMode,
    );
    const foodCourtOrder = source === "pos" && outlet.service_workflow === "food-court" && ['dine-in','takeaway'].includes(type);
    const prepaidService = source === "pos" && !tableId && (foodCourtOrder || body.payBeforePreparation === true);
    db.prepare("UPDATE orders SET channel=?,delivery_fee_paise=?,packaging_default_paise=?,standard_pricing=?,discount_type=?,discount_value=?,discount_reason=?,prepaid_service=? WHERE id=?")
      .run(channel, deliveryFeePaise, outlet.default_packaging_paise ?? DEFAULT_TAKEAWAY_PACKAGING_PAISE, Number(standardPricing), manualDiscount?.type ?? null, manualDiscount?.value ?? 0, manualDiscount ? "POS bill discount" : "", Number(prepaidService), id);
    db.prepare("UPDATE orders SET tax_config_json=?,fulfillment_mode=?,service_workflow=?,tax_breakdown_source='configured' WHERE id=?")
      .run(JSON.stringify({...taxConfigFor(outlet),source:'configured'}),prepacked?'prepacked':counter?'counter':'kitchen',outlet.service_workflow,id);
    if (!features.counter_service && source === "pos")
      db.prepare("UPDATE orders SET collection_disabled=1 WHERE id=?").run(id);
    const counterOnly = workspace && usesCounterPickup(outlet.service_workflow) && source === "pos";
    const lineIds = insertLines(id, lines, features.cooking, counterOnly);
    if(prepacked)db.prepare("UPDATE orders SET kitchen_status='ready',fulfillment_mode='prepacked',fulfillment_reason=? WHERE id=?").run(text(fulfillmentContext.reason,'prepared fulfillment reason',500),id);
    else if (prepaidService) {
      db.prepare("UPDATE orders SET kitchen_status='ready' WHERE id=?").run(id);
      createRoutedTicket(id, lineIds, true);
    } else createRoutedTicket(id, lineIds);
    recalculate(id, outlet);
    staffActivity.recordCreated(user, findOrder(id, outlet.id), source === "simulation" ? fulfillmentContext.attributionKind === "acceptor" ? "acceptor" : "simulation" : "pos");
    audit(
      user,
      outlet.id,
      source === "simulation" ? "order.simulated" : "order.created",
      id,
    );
    return { order: orderShape(findOrder(id, outlet.id)) };
  }
  function reportsFor(outletId, params = new URLSearchParams()) {
    const from=params.has('from')?extension.domain.date(params.get('from'),'from'):localDate(Date.now()-6*86400000),to=params.has('to')?extension.domain.date(params.get('to'),'to'):localDate(Date.now());
    if(from>to || Date.parse(to)-Date.parse(from)>730*86400000)fail(400,'Choose an ordered period of up to 731 days.');
    const selected=params.has('from')||params.has('to');
    const orders = ordersFor(outletId),
      paid = orders.filter(
        (o) => o.status === "closed" && o.paymentStatus === "paid" && (!selected || (localDate(o.paidAt ?? o.createdAt)>=from && localDate(o.paidAt ?? o.createdAt)<=to)),
      );
    const daily = [];
    for (let at=Date.parse(from+'T00:00:00Z');at<=Date.parse(to+'T00:00:00Z');at+=86400000) {
      const date = new Date(at).toISOString().slice(0,10),
        subset = paid.filter(
          (o) => localDate(o.paidAt ?? o.createdAt) === date,
        );
      daily.push({
        date,
        grossSalesPaise:subset.reduce((s,o)=>s+o.totalPaise,0),
        creditedAmountPaise:Number(db.prepare('SELECT COALESCE(SUM(amount_paise),0) n FROM bill_credit_notes WHERE outlet_id=? AND credit_date=?').get(outletId,date).n),
        salesPaise: subset.reduce((s, o) => s + o.totalPaise, 0)-Number(db.prepare('SELECT COALESCE(SUM(amount_paise),0) n FROM bill_credit_notes WHERE outlet_id=? AND credit_date=?').get(outletId,date).n),
        orders: subset.length,
      });
    }
    const items = new Map(),
      payments = new Map();
    for (const o of paid) {
      const p = payments.get(o.paymentMethod) ?? {
        method: o.paymentMethod,
        totalPaise: 0,
        count: 0,
      };
      p.totalPaise += o.totalPaise;
      p.count++;
      payments.set(p.method, p);
      for (const i of o.items) {
        const v = items.get(i.name) ?? {
          name: i.name,
          quantity: 0,
          revenuePaise: 0,
        };
        v.quantity += i.quantity;
        v.revenuePaise += i.taxMode==='inclusive'?i.baseSubtotalPaise:i.pricePaise*i.quantity;
        items.set(v.name, v);
      }
    }
    return {
      summary: statsFor(outletId),
      period: {from,to},
      periodSummary: {salesPaise:daily.reduce((s,r)=>s+r.salesPaise,0),paidOrders:paid.filter(o=>localDate(o.paidAt ?? o.createdAt)>=from && localDate(o.paidAt ?? o.createdAt)<=to).length,createdOrders:orders.filter(o=>localDate(o.createdAt)>=from && localDate(o.createdAt)<=to).length,averageBillPaise:paid.length?Math.round(paid.reduce((s,o)=>s+o.totalPaise,0)/paid.length):0},
      daily,
      topItems: [...items.values()]
        .sort((a, b) => b.revenuePaise - a.revenuePaise)
        .slice(0, 10),
      byPayment: [...payments.values()],
      orders,
    };
  }
  const extension = createV02({
    taskOptions,
    taskRoutineAuthority(businessId) {
      const state=hub.status();
      if(state.enabled)return state.activated && state.businessId===businessId;
      return !db.prepare("SELECT 1 FROM registered_devices WHERE business_id=? AND kind='primary' AND revoked=0").get(businessId);
    },
    authorizeTaskRoutine(user,id) {
      const path='/api/tasks/workspace/tasks';
      hub.assertLocalWrite(user,path,'POST',{});
      cloudSync.assertCloudWrite(user,path,'POST');
      platform.assertTenantWrite(user,path,'POST',{});
      plans.assertRoute(user,new URL(path,'http://localhost'));
      extension.permission(user,'tasks',true);
      return outletFor(user,id);
    },
    taskRoutineChanged(businessId) {changeFeed.publish(businessId);hub.scheduleSync();},
    billHistoryGuard:(...args)=>billHistory?.assertMutationAllowed(...args),
    staffActivity,
    outletServiceShape,
    recordActivity: staffActivity.recordActivity,
    receiptOcr,
    reserveUsername:values=>hub.reserveUsername(values),
    db,
    fail,
    text,
    enumValue,
    positiveInt,
    localDate,
    transaction,
    command,
    audit,
    safeUser,
    outletFor,
    allowedOutlets,
    itemShape,
    createOrder,
    orderShape,
    findOrder,
    requireOpen,
    ticketShape,
    updateAggregateKitchen,
    releasePrepaidKitchen,
    bodyFor,
    respond,
  });
  upi=createUpiPayments({db,fail,permission:extension.permission,outletFor,transaction,audit,findOrder,orderShape,
    settleVerifiedPayment({order,actor,payment}) {
      requireOpen(order);
      if(order.total_paise!==payment.amountPaise)fail(409,"The verified payment does not match this bill.");
      extension.settle(order,{method:"upi"});
      staffActivity.recordSettled(actor,findOrder(order.id,order.outlet_id));
      audit(actor,order.outlet_id,"order.pay",order.id);
    }
  },{publicOrigin:platform.publicOrigin,...paymentOptions});
  billHistory=createBillHistory({db,fail,text,command,audit,outletFor,findOrder,orderShape,assertPaymentEditAllowed:(id,path)=>upi.assertFinancialEditAllowed(id,path.endsWith('/history-details')?'edit':path)},{now:billHistoryNow});
  async function bodyFor(req) {
    if(req.plateoraParsedBody!==undefined)return req.plateoraParsedBody;
    const bodyPath=req.url.split('?')[0];
    const menuItemBody = /^\/api\/menu(?:\/[^/]+)?$/.test(bodyPath) && bodyPath !== '/api/menu/import';
    const limit=bodyPath==='/api/purchase-bills/scan'?12*1024*1024:bodyPath==='/api/menu/import'?1024*1024:bodyPath==='/api/payment-settings'?768*1024:menuItemBody?320*1024:/^\/api\/tasks\/workspace\/tasks\/[^/]+\/proof$/.test(bodyPath)?450000:65536;
    let size = 0,
      chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) fail(413, "Request body is too large.");
      chunks.push(chunk);
    }
    if (!chunks.length) return req.plateoraParsedBody={};
    if (
      !String(req.headers["content-type"] ?? "")
        .toLowerCase()
        .startsWith("application/json")
    )
      fail(415, "Use application/json.");
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      fail(400, "Request body is not valid JSON.");
    }
    if (!isPlainObject(body)) fail(400, "Request body must be an object.");
    if (menuItemBody && size - (typeof body.photoJpeg === "string" ? body.photoJpeg.length : 0) > 65536)
      fail(413, "Request body is too large.");
    return req.plateoraParsedBody=body;
  }
  function respond(res, status, data, extra = {}) {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extra,
    });
    res.end(JSON.stringify(data));
  }
  function checkRequest(req) {
    let host;
    try {
      host = new URL(`http://${req.headers.host}`).hostname;
    } catch {
      fail(400, "Invalid Host header.");
    }
    const localHost = ["127.0.0.1", "localhost", "[::1]"].includes(host);
    const publicHost = platform.isPublicHost(req.headers.host);
    const lanHost = platform.isLanHost(req.headers.host);
    if (!localHost && !publicHost && !lanHost)
      fail(403, "Only local hosts are allowed in this pilot.");
    if (hostedBehindCaddy) {
      const localHealthCheck = localHost && req.method === "GET" && req.url === "/api/health" &&
        ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
      if (!localHealthCheck && (!publicHost || req.headers["x-forwarded-proto"] !== "https" ||
          typeof req.headers["x-real-ip"] !== "string" || !isIP(req.headers["x-real-ip"])))
        fail(403, "Use the configured HTTPS address.");
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      if (req.headers["sec-fetch-site"] === "cross-site")
        fail(403, "Cross-site requests are not allowed.");
      if (req.headers.origin) {
        const origins = new Set();
        if (publicHost) origins.add(platform.publicOrigin);
        if (lanHost) origins.add(platform.lanOrigin);
        if (localHost && !publicHost && !lanHost) {
          origins.add(`http://${req.headers.host}`);
          origins.add("http://127.0.0.1:5173");
          origins.add("http://localhost:5173");
        }
        if (!origins.has(req.headers.origin))
          fail(403, "Origin is not allowed.");
      }
    }
  }
  function recordLoginFailure(attempts, key, current, now) {
    if (current) {
      current.count++;
      return;
    }
    // Bound memory use even when sign-in attempts use many different identifiers.
    if (!attempts.has(key) && attempts.size >= 10000)
      attempts.delete(attempts.keys().next().value);
    attempts.set(key, { count: 1, until: now + 900000 });
  }
  async function api(req, res, url) {
    if (req.method === "GET" && url.pathname === "/api/health")
      return respond(res, 200, { ok: true, version: appPackage.version, businessTemplates: true, restaurantLicenceOptions: RESTAURANT_LICENCE_OPTIONS_VERSION });
    if(req.method==='GET'&&url.pathname==='/api/license/public-key')return respond(res,200,{publicKey:devices.publicKey});
    if (req.method === "POST" && url.pathname === "/api/login") {
      const body = await bodyFor(req),
        identifier = text(body.username ?? body.email, "username", 200).toLowerCase(),
        password = text(body.password, "password", 256),
        address = hostedBehindCaddy ? req.headers["x-real-ip"] : (req.socket.remoteAddress ?? "unknown"),
        key = `${address}:${identifier}`;
      const now = Date.now();
      const attempt = loginAttempts.get(key);
      const addressAttempt = loginAddressAttempts.get(address);
      const activeAttempt = attempt?.until > now ? attempt : null;
      const activeAddressAttempt = addressAttempt?.until > now ? addressAttempt : null;
      if (activeAttempt?.count >= 10 || activeAddressAttempt?.count >= 50)
        fail(429, "Too many login attempts. Try again in 15 minutes.");
      const candidates = body.username!==undefined
        ? db.prepare("SELECT * FROM users WHERE username=? COLLATE NOCASE").all(identifier)
        : db.prepare("SELECT * FROM users WHERE email=? COLLATE NOCASE").all(identifier);
      const user = candidates.length===1 ? candidates[0] : null,
        salt = user?.password_hash.split(":")[0] ?? "plateora-unknown-account",
        actual = scryptSync(password, salt, 64),
        expected = user
          ? Buffer.from(user.password_hash.split(":")[1], "hex")
          : Buffer.alloc(64);
      if (!user || !user.active || !timingSafeEqual(actual, expected)) {
        recordLoginFailure(loginAttempts, key, activeAttempt, now);
        recordLoginFailure(loginAddressAttempts, address, activeAddressAttempt, now);
        fail(401, "Username or password is incorrect.");
      }
      loginAttempts.delete(key);
      const {payload, cookie} = issueSession(user, req);
      return respond(res, 200, payload, {
        "Set-Cookie": cookie + platform.cookieSecurity(req),
      });
    }
    let auth = sessionFor(req);
    if (!auth) fail(401, "Please sign in to continue.");
    if (
      !["GET", "HEAD"].includes(req.method) &&
      req.headers["x-csrf-token"] !== auth.session.csrf_token
    )
      fail(
        403,
        "Your security token is missing or invalid. Refresh and try again.",
      );
    if(await operatorConsole.changeAccess(req,res,url,auth,bodyFor,respond))return;
    auth=operatorConsole.resolve(auth,req,url.pathname);
    if(!platform.acceptsAccount(auth.user)) fail(404,"Restaurant account not found.");
    req.plateoraUser=auth.user;
    if (url.pathname === "/api/me/sign-in-devices" && req.method === "GET") {
      return respond(res, 200, {devices: signInDevicesFor(db, auth.user.id, auth.session.id, Date.now())});
    }
    const signInDeviceAction = url.pathname.match(/^\/api\/me\/sign-in-devices\/([\da-f-]+)(\/sign-out)?$/i);
    if (signInDeviceAction && req.method === (signInDeviceAction[2] ? "POST" : "DELETE")) {
      const id = signInDeviceAction[1];
      transaction(db, () => {
        if (!db.prepare("SELECT 1 FROM sign_in_devices WHERE id=? AND user_id=?").get(id, auth.user.id))
          fail(404, "Remembered device not found.");
        if (db.prepare("SELECT 1 FROM session_sign_in_devices WHERE session_id=? AND device_id=?").get(auth.session.id, id))
          fail(409, "Use Sign out for the device you are currently using.");
        db.prepare("DELETE FROM sessions WHERE id IN (SELECT session_id FROM session_sign_in_devices WHERE device_id=?)").run(id);
        if (!signInDeviceAction[2]) db.prepare("DELETE FROM sign_in_devices WHERE id=?").run(id);
      });
      return respond(res, 200, {ok:true});
    }
    if(url.pathname==='/api/events'&&req.method==='GET'){
      if(auth.user.role!=='platform_admin')outletFor(auth.user,url.searchParams.get('outletId'));
      changeFeed.subscribe(req,res,auth.user.business_id,()=>!!sessionFor(req));return;
    }
    if(await backups.handle(req,res,url,auth,respond))return;
    if(await restaurantAccounts.handle(req,res,url,auth,bodyFor,respond))return;
    if(url.pathname.startsWith('/api/platform/')&&await restaurantProfile.handle(req,res,url,auth,bodyFor,respond))return;
    if(await operatorConsole.handle(req,res,url,auth,bodyFor,respond))return;
    if(await clientBilling.handle(req,res,url,auth,bodyFor,respond))return;
    if(await hub.handle(req,res,url,auth,respond))return;
    hub.assertLocalWrite(auth.user,url.pathname,req.method,url.pathname==='/api/team/me/attendance'&&req.method==='POST'?await bodyFor(req):undefined);
    if(await devices.handle(req,res,url,auth,bodyFor,respond))return;
    cloudSync.assertCloudWrite(auth.user,url.pathname,req.method);
    if(await platform.handle(req,res,url,auth,bodyFor,respond))return;
    const gateBody=platform.needsBodyForLicenseGate(auth.user,url.pathname,req.method)?await bodyFor(req):undefined;
    platform.assertTenantWrite(auth.user,url.pathname,req.method,gateBody);
    auth={...auth,user:plans.decorate(auth.user)};
    if (!(req.method==='POST' && /^[/]api[/]orders[/][^/]+[/]cashfree[/](verify|cancel)$/.test(url.pathname)))
      plans.assertRoute(auth.user,url,req.method);
    if(await restaurantProfile.handle(req,res,url,auth,bodyFor,respond))return;
    if(await outletAccounts.handle(req,res,url,auth,bodyFor,respond))return;
    if(await billHistory.handle(req,res,url,auth,bodyFor,respond))return;
    const menuPhoto = url.pathname.match(/^\/api\/menu\/([^/]+)\/photo$/);
    if (menuPhoto && req.method === "GET") {
      const rights = permissionsFor(auth.user);
      if (!rights.menu?.read && !rights.billing?.read) fail(403, "Menu access is required.");
      const outlet = outletFor(auth.user, url.searchParams.get("outletId"));
      const row = db.prepare("SELECT photo_jpeg FROM menu_items WHERE id=? AND outlet_id=? AND removed_at IS NULL")
        .get(decodeURIComponent(menuPhoto[1]), outlet.id);
      if (!row?.photo_jpeg) fail(404, "Item photo not found.");
      res.writeHead(200, {"Content-Type": "image/jpeg", "Cache-Control": "private, no-cache",
        "Content-Length": row.photo_jpeg.length, "X-Content-Type-Options": "nosniff"});
      return res.end(row.photo_jpeg);
    }
    if(url.pathname==='/api/payment-settings/qr'&&req.method==='GET') {
      const image=upi.getQrImage(auth.user,url.searchParams.get('outletId'));
      res.writeHead(200,{...image.headers,'Content-Type':image.mimeType,'Content-Length':image.bytes.length});res.end(image.bytes);return;
    }
    if(url.pathname==='/api/payment-settings'||/^\/api\/orders\/[^/]+\/(upi|cashfree)(\/|$)/.test(url.pathname)) {
      const body=req.method==='GET'?{}:await bodyFor(req);
      const result=await upi.route({method:req.method,path:url.pathname,body,user:auth.user,params:url.searchParams});
      if(result!==undefined)return respond(res,200,result);
    }
    const financial=url.pathname.match(/^\/api\/orders\/([^/]+)\/(items|line-quantity|pack-items|discount|roundoff|cancel|pay|move|merge|edit|delete|void|history-details|loyalty)$/);
    if(financial&&!['GET','HEAD'].includes(req.method)) {
      extension.permission(auth.user,'billing',true);
      const body=await bodyFor(req),outlet=outletFor(auth.user,body.outletId);
      findOrder(financial[1],outlet.id);
      upi.assertFinancialEditAllowed(financial[1], ['history-details','line-quantity','pack-items'].includes(financial[2])?'edit':financial[2]);
      if(financial[2]==='merge'&&typeof body.sourceOrderId==='string') {findOrder(body.sourceOrderId,outlet.id);upi.assertFinancialEditAllowed(body.sourceOrderId,'merge');}
    }
    if (req.method === "PATCH" && url.pathname === "/api/outlet-settings") {
      const body = await bodyFor(req);
      if (body.loyaltyEnabled === true) plans.requireFeature(auth.user,"loyalty");
    }
    if (req.method === "GET" && url.pathname === "/api/customers") {
      plans.requireFeature(auth.user,"loyalty");
      extension.permission(auth.user,"billing");
      const outlet = outletFor(auth.user,url.searchParams.get("outletId"));
      if (!outlet.loyalty_enabled && !["owner","manager"].includes(auth.user.role))
        fail(403,"Customer rewards are disabled for this outlet.");
      const phone = normalizeCustomerPhone(url.searchParams.get("phone"),fail);
      if (!phone) {
        if (!["owner","manager"].includes(auth.user.role)) fail(403,"Supervisor access is required for customer history.");
        const customers = db.prepare(`SELECT o.customer_phone AS phone, MAX(o.paid_at) AS lastPurchase,
          COUNT(*) FILTER (WHERE c.id IS NULL) AS purchases,
          COALESCE(SUM(o.total_paise) FILTER (WHERE c.id IS NULL),0) AS totalPaise
          FROM orders o LEFT JOIN bill_credit_notes c ON c.order_id=o.id WHERE o.outlet_id=?
          AND o.customer_phone<>'' AND o.status='closed' AND o.payment_status='paid' AND o.source='pos'
          GROUP BY o.customer_phone ORDER BY lastPurchase DESC`).all(outlet.id);
        return respond(res,200,{customers:customers.map(customer=>({...customer,
          name:customerOrders(db,outlet.id,customer.phone).find(order=>order.name)?.name||"",
          points:customerBalance(db,outlet.id,customer.phone)}))});
      }
      const orderId = url.searchParams.get("orderId");
      if (orderId) requireOpen(findOrder(orderId, outlet.id));
      const orders = customerOrders(db,outlet.id,phone);
      return respond(res,200,{phone,name:orders.find(order=>order.name)?.name||"",
        points:customerBalance(db,outlet.id,phone,orderId || ""),
        orders:["owner","manager"].includes(auth.user.role)?orders:[]});
    }
    extension.authorizeLegacy(auth.user, url.pathname, req.method);
    if (await extension.handle(req, res, url, auth)) return;
    if (req.method === "GET" && url.pathname === "/api/kitchen/tickets") {
      const outlet = outletFor(auth.user, url.searchParams.get("outletId"));
      const today = localDate(nowISO());
      const from = extension.domain.date(url.searchParams.get("from") ?? today, "start date");
      const to = extension.domain.date(url.searchParams.get("to") ?? from, "end date");
      const start = new Date(from + "T00:00:00+05:30");
      const end = new Date(to + "T00:00:00+05:30");
      if (localDate(start) !== from || localDate(end) !== to || start > end || end - start > 730 * 86400000)
        fail(400, "Choose a valid kitchen ticket date range of up to 731 days.");
      const nextDay = new Date(end.getTime() + 86400000);
      const tickets = db.prepare(
        "SELECT * FROM kitchen_tickets WHERE outlet_id=? AND created_at>=? AND created_at<? ORDER BY created_at,rowid",
      ).all(outlet.id, start.toISOString(), nextDay.toISOString()).map(ticketShape);
      return respond(res, 200, { tickets });
    }
    if (req.method === "GET" && url.pathname === "/api/session")
      return respond(res, 200, sessionPayload(auth));
    if (req.method === "POST" && url.pathname === "/api/logout") {
      db.prepare("DELETE FROM sessions WHERE id=?").run(auth.session.id);
      return respond(
        res,
        200,
        { ok: true },
        {
          "Set-Cookie":
            "malar_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0",
        },
      );
    }
    if (
      req.method === "GET" &&
      (url.pathname === "/api/bootstrap" || url.pathname === "/api/reports")
    ) {
      const outlet = outletFor(auth.user, url.searchParams.get("outletId"));
      if (url.pathname === "/api/reports")
        return respond(res, 200, reportsFor(outlet.id,url.searchParams));
      const tables = db
        .prepare(
          "SELECT * FROM restaurant_tables WHERE outlet_id=? ORDER BY rowid",
        )
        .all(outlet.id)
        .map(t=>tableWithBills(db,t));
      const portions=auth.user.planAccess.features.cooking ? extension.availablePortions(outlet.id) : new Map();
      const receiptIdentity = db.prepare(`
        SELECT NULLIF(p.display_name, '') AS brandName, p.phone, p.email, p.website
        FROM restaurant_profiles p WHERE p.business_id=?
      `).get(outlet.business_id);
      return respond(
        res,
        200,
        extension.filterBootstrap(
          {
            user: tenantUser(auth.user),
            license:platform.licenseFor(auth.user),
            outlets: allowedOutlets(auth.user),
            outlet: {
              ...outletServiceShape(outlet),
              loyaltyEnabled: !!outlet.loyalty_enabled && plans.accessFor(auth.user).features.loyalty,
              id: outlet.id,
              name: outlet.name,
              address: outlet.address,
              code: outlet.code,
              receiptIdentity: receiptIdentity ?? null,
              menuFilters: menuFilterCatalog(db, outlet),
            },
            menu: db
              .prepare(
                "SELECT * FROM menu_items WHERE outlet_id=? AND removed_at IS NULL ORDER BY rowid",
              )
              .all(outlet.id)
              .map(item=>({...itemShape(item),availablePortions:portions.get(item.id)??null})),
            tables,
            orders: ordersFor(outlet.id),
            kitchenTickets: ticketsForOutlet(outlet.id),
            stats: statsFor(outlet.id),
            subscription: subscriptionFor(outlet.id),
            integration: { mode: "simulation", provider: "Demo delivery" },
          },
          auth.user,
        ),
      );
    }
    if (req.method === "POST" && url.pathname === "/api/orders") {
      const body = await bodyFor(req),
        outlet = outletFor(auth.user, body.outletId);
      return respond(
        res,
        200,
        command(auth.user, outlet.id, "order.create", body, () =>
          createOrder(auth.user, outlet, body),
        ),
      );
    }
    const ticketMatch = url.pathname.match(/^\/api\/kitchen\/([^/]+)$/);
    if (req.method === "POST" && ticketMatch) {
      const body = await bodyFor(req),
        outlet = outletFor(auth.user, body.outletId),
        ticketId = ticketMatch[1];
      const result = command(
        auth.user,
        outlet.id,
        `kitchen.${ticketId}`,
        body,
        () => {
          const ticket = db
            .prepare("SELECT * FROM kitchen_tickets WHERE id=? AND outlet_id=?")
            .get(ticketId, outlet.id);
          if (!ticket) fail(404, "Kitchen ticket not found in this outlet.");
          const order = findOrder(ticket.order_id, outlet.id);
          if (
            order.status === "cancelled" ||
            ticket.kitchen_status === "cancelled"
          )
            fail(409, "Cancelled tickets cannot be prepared.");
          const status = enumValue(body.status, ["pending", "preparing", "ready"], "kitchen status");
          const level = {pending: 0, preparing: 1, ready: 2};
          if (status === "pending") {
            if (body.returnToNew !== true || ticket.kitchen_status !== "preparing")
              fail(409, "Only in-progress tickets can be returned to New.");
            db.prepare("UPDATE kitchen_tickets SET kitchen_status='pending',started_at=NULL WHERE id=?")
              .run(ticketId);
            audit(auth.user, outlet.id, "kitchen.ticket_returned", ticketId);
          } else {
            if (level[status] < level[ticket.kitchen_status])
              fail(409, "Kitchen status cannot move backwards.");
            if (status !== ticket.kitchen_status)
              staffActivity.recordActivity(auth.user, outlet.id, status === "preparing" ? "kitchen.started" : "kitchen.ready", ticketId);
            db.prepare("UPDATE kitchen_tickets SET kitchen_status=? WHERE id=?").run(status, ticketId);
          }
          if (status === "preparing" || status === "ready")
            db.prepare(
              "UPDATE kitchen_tickets SET started_at=COALESCE(started_at,?) WHERE id=?",
            ).run(nowISO(), ticketId);
          if (status === "ready") {
            const timestamp = nowISO();
            db.prepare(
              "UPDATE kitchen_tickets SET ready_at=COALESCE(ready_at,?) WHERE id=?",
            ).run(timestamp, ticketId);
            if (body.complete === true && !ticket.served_at) {
              db.prepare("UPDATE kitchen_tickets SET served_at=? WHERE id=?").run(timestamp, ticketId);
              staffActivity.recordActivity(auth.user, outlet.id, "kitchen.served", ticketId);
              audit(auth.user, outlet.id, "kitchen.served", ticketId);
            }
          }
          updateAggregateKitchen(order.id);
          audit(auth.user, outlet.id, "kitchen.ticket_updated", ticketId);
          return {
            ticket: ticketShape(
              db
                .prepare("SELECT * FROM kitchen_tickets WHERE id=?")
                .get(ticketId),
            ),
            order: orderShape(findOrder(order.id, outlet.id)),
          };
        },
      );
      return respond(res, 200, result);
    }
    const orderMatch = url.pathname.match(
      /^\/api\/orders\/([^/]+)\/(items|line-quantity|pack-items|kitchen|pay|cancel|delete|collect|loyalty)$/,
    );
    if (req.method === "POST" && orderMatch) {
      const body = await bodyFor(req),
        outlet = outletFor(auth.user, body.outletId),
        id = orderMatch[1],
        action = orderMatch[2];
      if (action === 'delete') {
        extension.permission(auth.user,'billing');
        extension.permission(auth.user,'order_delete',true);
      }
      if (action === "cancel" && !["owner", "manager"].includes(auth.user.role))
        fail(403, "Supervisor access is required to cancel orders.");
      if (action === "cancel")
        extension.permission(
          auth.user,
          url.pathname === "/api/subscription"
            ? "settings"
            : url.pathname.startsWith("/api/menu")
              ? "menu"
              : url.pathname.startsWith("/api/integrations")
                ? "integrations"
                : "billing",
          true,
        );
      const result = command(
        auth.user,
        outlet.id,
        `order.${id}.${action}`,
        body,
        () => {
          const row = findOrder(id, outlet.id);
          if(['items','line-quantity','pack-items','pay','cancel','delete','collect'].includes(action))billHistory.assertMutationAllowed(auth.user,row,url.pathname);
          if (action === "kitchen") {
            if(row.fulfillment_mode==='prepacked'||!db.prepare('SELECT 1 FROM kitchen_tickets WHERE order_id=?').get(row.id))fail(409,'This order has no kitchen preparation work.');
            if (row.status === "cancelled")
              fail(409, "Cancelled orders cannot be prepared.");
          } else if(action!=='collect') requireOpen(row);
          if(action==='collect'){
            if(!['owner','manager','cashier'].includes(auth.user.role))fail(403,'A cashier or supervisor must hand over the counter order.');
            if (!orderShape(row).collectionToken || row.status !== "closed" || row.payment_status !== "paid")
              fail(409, "Only a paid order with a collection token can be marked collected.");
            if (row.kitchen_status !== "ready")
              fail(409, "Wait until the kitchen marks the order ready.");
            if(!row.collected_at){db.prepare('UPDATE orders SET collected_at=?,collected_by_json=?,revision=revision+1 WHERE id=?').run(nowISO(),JSON.stringify({id:auth.user.id,name:auth.user.name,role:auth.user.role}),id);staffActivity.recordActivity(auth.user,outlet.id,'order.collected',id);}
          }
          if (action === "loyalty") {
            plans.requireFeature(auth.user,"loyalty");
            if (!outlet.loyalty_enabled || row.source !== "pos") fail(400,"Customer rewards are unavailable on this bill.");
            if (body.revision !== row.revision) fail(409,"Refresh the bill before applying rewards.");
            const phone = normalizeCustomerPhone(text(body.phone,"mobile number",30,true),fail);
            const name = text(body.name,"customer name",120,true);
            const points = extension.domain.integer(body.points,"points",0,10000000);
            const before = row.total_paise + row.loyalty_points * 100;
            if (points && (!phone || points > customerBalance(db,outlet.id,phone,row.id) || points * 100 > before))
              fail(409,"Choose points within the available balance and bill amount.");
            db.prepare("UPDATE orders SET customer_phone=?,customer_name=?,loyalty_points=?,total_paise=?,revision=revision+1 WHERE id=?")
              .run(phone,name,points,before-points*100,row.id);
          }
          if (action === "items") {
            if(row.fulfillment_mode==='prepacked')fail(409,'Do not add unprepared items to a fully prepared delivery. Create a separate order.');
            if (
              !Number.isSafeInteger(body.revision) ||
              body.revision !== row.revision
            )
              fail(409, "This order changed. Refresh it before adding items.");
            const lines = linesFor(
              outlet.id,
              body.items,
              row.channel === "pos" ? row.order_type : row.channel,
              Boolean(row.standard_pricing),
            );
            const count = db
              .prepare(
                "SELECT COALESCE(SUM(quantity),0) AS n FROM order_items WHERE order_id=?",
              )
              .get(id).n;
            if (count + lines.reduce((s, l) => s + l.quantity, 0) > 1000)
              fail(400, "Order quantity exceeds the supported limit.");
            const {features,workspace} = auth.user.planAccess;
            const lineIds = insertLines(id, lines, features.cooking, workspace && usesCounterPickup(row.service_workflow) && row.source === "pos");
            createRoutedTicket(id, lineIds, Boolean(row.prepaid_service));
            recalculate(id, outlet);
            if (!row.prepaid_service) updateAggregateKitchen(id);
          }
          if (action === "pack-items") packOrderItems(row, outlet, body);
          if (action === "line-quantity") {
            if (row.fulfillment_mode === "prepacked") fail(409, "Prepared deliveries cannot edit individual items.");
            if (body.revision !== row.revision) fail(409, "This bill changed. Refresh it before editing items.");
            const itemId = text(body.itemId, "itemId", 160);
            const quantity = extension.domain.integer(body.quantity, "quantity", 0, 100);
            const line = db.prepare("SELECT * FROM order_items WHERE id=? AND order_id=?").get(itemId, id);
            if (!line) fail(404, "Item not found on this bill.");
            if (line.quantity === quantity) return {order: orderShape(row)};
            const ticket = db.prepare(`SELECT t.id, t.kitchen_status FROM kitchen_tickets t
              JOIN kitchen_ticket_items k ON k.ticket_id=t.id WHERE k.order_item_id=?`).get(itemId);
            if (ticket && ticket.kitchen_status !== "pending")
              fail(409, "Preparation has started. Add a new line for extra portions.");
            const otherUnits = db.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM order_items WHERE order_id=? AND id<>?").get(id, itemId).n;
            if (!quantity && !otherUnits) fail(409, "Cancel this order to remove its last item.");
            if (quantity + otherUnits > 1000) fail(400, "Order quantity exceeds the supported limit.");
            const allocations = db.prepare("DELETE FROM cooking_allocations WHERE order_item_id=?").run(itemId);
            if (quantity) {
              db.prepare("UPDATE order_items SET quantity=? WHERE id=?").run(quantity, itemId);
              if (allocations.changes || plans.accessFor(auth.user).features.inventory)
                extension.reserveCooking(row, itemId, {id: line.menu_item_id, name: line.name}, quantity);
            } else {
              if (ticket) {
                db.prepare("DELETE FROM kitchen_ticket_items WHERE order_item_id=?").run(itemId);
                db.prepare(`UPDATE kitchen_tickets SET kitchen_status='cancelled' WHERE id=?
                  AND NOT EXISTS (SELECT 1 FROM kitchen_ticket_items WHERE ticket_id=?)`).run(ticket.id, ticket.id);
              }
              db.prepare("DELETE FROM order_items WHERE id=?").run(itemId);
            }
            recalculate(id, outlet);
            if (!row.prepaid_service) updateAggregateKitchen(id);
            else db.prepare("UPDATE orders SET revision=revision+1 WHERE id=?").run(id);
            billHistory.recordLineChange(auth.user, row, line, quantity);
          }
          if (action === "kitchen") {
            const status = enumValue(
              body.status,
              ["preparing", "ready"],
              "kitchen status",
            );
            const level = { pending: 0, preparing: 1, ready: 2 };
            if (level[status] < level[row.kitchen_status])
              fail(409, "Kitchen status cannot move backwards.");
            for (const ticket of db.prepare("SELECT * FROM kitchen_tickets WHERE order_id=? AND kitchen_status<>'cancelled'").all(id)) {
              if (status === "ready" && ticket.kitchen_status !== "ready") staffActivity.recordActivity(auth.user, outlet.id, "kitchen.ready", ticket.id);
              if (status === "preparing" && ticket.kitchen_status === "pending") staffActivity.recordActivity(auth.user, outlet.id, "kitchen.started", ticket.id);
            }
            if (status === "ready")
              db.prepare(
                "UPDATE kitchen_tickets SET kitchen_status='ready' WHERE order_id=? AND kitchen_status IN ('pending','preparing')",
              ).run(id);
            else
              db.prepare(
                "UPDATE kitchen_tickets SET kitchen_status='preparing' WHERE order_id=? AND kitchen_status='pending'",
              ).run(id);
            db.prepare(
              "UPDATE kitchen_tickets SET started_at=COALESCE(started_at,?),ready_at=CASE WHEN kitchen_status='ready' THEN COALESCE(ready_at,?) ELSE ready_at END WHERE order_id=? AND kitchen_status<>'cancelled'",
            ).run(nowISO(), nowISO(), id);
            updateAggregateKitchen(id);
          }
          if (action === "pay") {
            if (!["owner", "manager", "cashier"].includes(auth.user.role))
              fail(403, "A cashier or supervisor must settle the bill.");
            // Bind settlement to the bill the operator actually reviewed.
            // Successful command replays return before this callback executes.
            if (body.revision !== undefined) {
              extension.domain.integer(body.revision, "revision", 1);
              if (body.revision !== row.revision)
                fail(409, "This order changed. Refresh and review the bill before recording payment.");
            }
            if (body.expectedTotalPaise !== undefined) {
              extension.domain.money(body.expectedTotalPaise, "expectedTotalPaise");
              if (body.expectedTotalPaise !== row.total_paise)
                fail(409, "The bill total changed. Refresh and review the amount before recording payment.");
            }
            extension.settle(row, body);
            staffActivity.recordSettled(auth.user, findOrder(id, outlet.id));
          }
          if (action === 'delete') {
            const delivery = db.prepare('SELECT id,status FROM delivery_orders WHERE outlet_id=? AND order_id=?').get(outlet.id,id);
            if (delivery && !['accepted','ready','rejected'].includes(delivery.status))
              fail(409,'This delivery has already been handed over. Review it in Online orders.');
            billHistory.recordDeletion(auth.user,row,body);
            if (delivery && delivery.status !== 'rejected')
              db.prepare("UPDATE delivery_orders SET status='rejected' WHERE id=?").run(delivery.id);
          }
          if (action === "cancel" || action === 'delete') {
            db.prepare(
              "UPDATE orders SET status='cancelled',revision=revision+1 WHERE id=?",
            ).run(id);
            db.prepare(
              "UPDATE kitchen_tickets SET kitchen_status='cancelled' WHERE order_id=?",
            ).run(id);
          }
          audit(auth.user, outlet.id, `order.${action}`, id);
          return { order: orderShape(findOrder(id, outlet.id)) };
        },
      );
      return respond(res, 200, result);
    }
    if (
      req.method === "POST" &&
      url.pathname === "/api/integrations/simulate"
    ) {
      extension.permission(
        auth.user,
        url.pathname === "/api/subscription"
          ? "settings"
          : url.pathname.startsWith("/api/menu")
            ? "menu"
            : url.pathname.startsWith("/api/integrations")
              ? "integrations"
              : "billing",
        true,
      );
      const body = await bodyFor(req),
        outlet = outletFor(auth.user, body.outletId);
      return respond(
        res,
        200,
        command(auth.user, outlet.id, "integration.simulate", body, () => {
          const items = db
            .prepare(
              "SELECT id FROM menu_items WHERE outlet_id=? AND available=1 ORDER BY rowid LIMIT 2",
            )
            .all(outlet.id);
          if (!items.length)
            fail(409, "Make at least one menu item available first.");
          return createOrder(
            auth.user,
            outlet,
            {
              items: items.map((i) => ({
                menuItemId: i.id,
                quantity: 1,
                notes: "",
              })),
              customerName: "Demo delivery customer",
              notes:
                "Simulated order — no live delivery platform is connected.",
            },
            "simulation",
          );
        }),
      );
    }
    if (req.method === "DELETE" && /^\/api\/menu\/[^/]+$/.test(url.pathname)) {
      const body = await bodyFor(req);
      const outlet = outletFor(auth.user, body.outletId);
      const id = url.pathname.split("/").pop();
      const result = command(auth.user, outlet.id, "menu.remove", { ...body, itemId: id }, () => {
        const change = db.prepare("UPDATE menu_items SET removed_at=?,available=0 WHERE outlet_id=? AND id=? AND removed_at IS NULL")
          .run(nowISO(), outlet.id, id);
        if (!change.changes) fail(404, "Menu item not found in this outlet.");
        audit(auth.user, outlet.id, "menu.removed", id);
        return { removed: id };
      });
      return respond(res, 200, result);
    }
    if (req.method === "POST" && url.pathname === "/api/menu/filters") {
      const body = await bodyFor(req);
      const outlet = outletFor(auth.user, body.outletId);
      const action = enumValue(body.action ?? "create-tag",
        ["create-group", "rename-group", "remove-group", "create-tag", "rename-tag", "remove-tag"], "menu filter action");
      const label = action.startsWith("remove-") ? null : text(body.label, "Name", 40).replace(/\s+/g, " ");
      if (label && /[|,]/.test(label)) fail(400, "Names cannot contain commas or vertical bars.");
      const result = command(auth.user, outlet.id, "menu.filter.change", body, () => {
        const current = db.prepare("SELECT * FROM outlets WHERE id=?").get(outlet.id);
        const filters = menuFilterCatalog(db, current);
        const groups = filters.groups;
        const type = body.type;
        const group = groups.find(group => group.id === type);
        const builtIn = type === "tags" || type === "cuisines";
        let currentTag;
        let createdType;
        if (action.endsWith("-group")) {
          if (action !== "create-group" && !group) fail(404, "Custom filter type not found.");
          if (label && ["Tags", "Cuisines", "All items", ...groups.filter(entry => entry !== group).map(entry => entry.label)]
            .some(name => menuFilterKey(name) === menuFilterKey(label))) {
            fail(409, "This filter type already exists.");
          }
          if (action === "create-group") {
            if (groups.length >= 30) fail(400, "Use up to 30 custom filter types.");
            createdType = randomUUID();
            groups.push({ id: createdType, label, tags: [] });
          } else if (action === "rename-group") {
            group.label = label;
          } else {
            groups.splice(groups.indexOf(group), 1);
          }
        } else {
          const list = builtIn ? filters[type] : group?.tags;
          if (!list) fail(404, "Filter type not found.");
          const position = action === "create-tag" ? -1
            : list.findIndex(name => menuFilterKey(name) === menuFilterKey(text(body.previousLabel, "Current name", 40)));
          if (action !== "create-tag" && position < 0) fail(404, "Tag not found.");
          if (label && list.some((name, index) => index !== position && menuFilterKey(name) === menuFilterKey(label)))
            fail(409, "This name already exists in the list.");
          if (action === "create-tag") {
            if (list.length >= 500) fail(400, "Use up to 500 names per list.");
            list.push(label);
          } else {
            currentTag = list[position];
            if (label) list[position] = label;
            else list.splice(position, 1);
          }
        }
        if (currentTag || action === "remove-group") {
          const column = type === "tags" ? "tags_json" : type === "cuisines" ? "cuisines_json" : "custom_filters_json";
          const rows = db.prepare("SELECT id," + column + " FROM menu_items WHERE outlet_id=?").all(outlet.id);
          const update = db.prepare("UPDATE menu_items SET " + column + "=? WHERE id=?");
          for (const row of rows) {
            const stored = JSON.parse(row[column]);
            const values = builtIn ? stored : stored[type];
            if (!values) continue;
            if (action === "remove-group") {
              delete stored[type];
              update.run(JSON.stringify(stored), row.id);
              continue;
            }
            const key = menuFilterKey(currentTag);
            if (!values.some(value => menuFilterKey(value) === key)) continue;
            const revised = [...new Set(values.flatMap(value => menuFilterKey(value) === key ? (label ? [label] : []) : [value]))];
            if (!builtIn) {
              stored[type] = revised;
            }
            update.run(JSON.stringify(builtIn ? revised : stored), row.id);
          }
        }
        db.prepare("UPDATE outlets SET menu_filters_json=? WHERE id=?").run(JSON.stringify(filters), outlet.id);
        audit(auth.user, outlet.id, "menu.filter." + action, outlet.id);
        return { filters, createdType };
      });
      return respond(res, 200, result);
    }
    if (req.method === "POST" && url.pathname === "/api/menu/import") {
      const body = await bodyFor(req);
      const outlet = outletFor(auth.user, body.outletId);
      let records;
      try { records = parseMenuCsv(body.csv); }
      catch (error) { fail(400, error.message); }
      const findByCode = db.prepare("SELECT * FROM menu_items WHERE outlet_id=? AND code=? COLLATE NOCASE");
      const result = command(auth.user, outlet.id, "menu.import", body, () => {
        let created = 0, updated = 0;
        for (const { code, item, row, channelPrices } of records) {
          try {
            const matches = findByCode.all(outlet.id, code);
            if (matches.length > 1) fail(409, "This item code matches multiple existing dishes.");
            const existing = matches[0];
            if (existing?.removed_at) fail(409, "This code belongs to a removed menu item. Use a new code.");
            const prices = JSON.parse(existing?.channel_prices_json || "{}");
            for (const [channel, price] of Object.entries(channelPrices)) {
              if (price === null) delete prices[channel];
              else prices[channel] = price;
            }
            saveMenuItem(auth.user, outlet, { ...item, code: existing?.code || code, channelPrices: prices }, existing);
            if (existing) updated++;
            else created++;
          } catch (error) {
            if (error.status) fail(error.status, "Row " + row + ": " + error.message);
            throw error;
          }
        }
        return { created, updated };
      });
      return respond(res, 200, result);
    }
    if (
      (req.method === "POST" && url.pathname === "/api/menu") ||
      (req.method === "PATCH" && /^\/api\/menu\/[^/]+$/.test(url.pathname))
    ) {
      extension.permission(
        auth.user,
        url.pathname === "/api/subscription"
          ? "settings"
          : url.pathname.startsWith("/api/menu")
            ? "menu"
            : url.pathname.startsWith("/api/integrations")
              ? "integrations"
              : "billing",
        true,
      );
      const body = await bodyFor(req),
        outlet = outletFor(auth.user, body.outletId);
      const result = transaction(db, () => {
        const existing =
          req.method === "PATCH"
            ? db
                .prepare("SELECT * FROM menu_items WHERE id=? AND outlet_id=?")
                .get(url.pathname.split("/").pop(), outlet.id)
            : null;
        if (req.method === "PATCH" && (!existing || existing.removed_at))
          fail(404, "Menu item not found in this outlet.");
        return saveMenuItem(auth.user, outlet, body, existing);
      });
      return respond(res, 200, result);
    }
    if (req.method === "POST" && url.pathname === "/api/subscription") {
      extension.permission(
        auth.user,
        url.pathname === "/api/subscription"
          ? "settings"
          : url.pathname.startsWith("/api/menu")
            ? "menu"
            : url.pathname.startsWith("/api/integrations")
              ? "integrations"
              : "billing",
        true,
      );
      const body = await bodyFor(req),
        outlet = outletFor(auth.user, body.outletId);
      if (body.plan !== undefined && !standardPlanCode(body.plan)) fail(400, "Choose the Standard licence.");
      enumValue(body.status, ["active", "expired"], "subscription status");
      transaction(db, () => {
        db.prepare(
          "UPDATE subscriptions SET plan=?,status=? WHERE outlet_id=?",
        ).run(STANDARD_PLAN, body.status, outlet.id);
        audit(auth.user, outlet.id, "subscription.manually_updated", outlet.id);
      });
      return respond(res, 200, { subscription: subscriptionFor(outlet.id) });
    }
    fail(404, "API endpoint not found.");
  }
  async function serveStatic(req, res, url) {
    if (!assetsDir) fail(404, "Frontend assets have not been configured.");
    if (!["GET", "HEAD"].includes(req.method)) fail(405, "Method not allowed.");
    let decoded;
    try {
      decoded = decodeURIComponent(url.pathname);
    } catch {
      fail(400, "Invalid URL.");
    }
    if (decoded.includes("\0") || decoded.includes("\\") || !decoded.startsWith("/"))
      fail(400, "Invalid path.");
    if (decoded.split("/").some(segment => segment.startsWith(".")))
      fail(404, "Asset not found.");
    const publicAsset =
      /^\/plateora-(?:mark|symbol|wordmark(?:-dark)?)\.svg$/.test(decoded) ||
      /^\/assets\/[\w.-]+\.(?:js|css|svg|png|ico|woff2?)$/.test(decoded);
    const index = decoded === "/index.html" ||
      (!publicAsset && !extname(decoded) && decoded !== "/assets" && !decoded.startsWith("/assets/"));
    if (!index && !publicAsset) fail(404, "Asset not found.");
    let content;
    const name = index ? "/index.html" : decoded;
    try {
      const base = await realpath(assetsDir);
      const path = resolve(base, "." + name);
      if (await realpath(path) !== path) fail(404, "Asset not found.");
      content = await readFile(path);
    } catch (error) {
      if (error.status) throw error;
      if (!index) fail(404, "Asset not found.");
      fail(503, "Frontend build is missing. Run npm run build first.");
    }
    const types = {
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".svg": "image/svg+xml",
      ".png": "image/png",
      ".ico": "image/x-icon",
      ".woff": "font/woff",
      ".woff2": "font/woff2",
    };
    res.writeHead(200, {
      "Content-Type": types[extname(name)],
      "Cache-Control":
        index ? "no-cache" : "public, max-age=3600",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    });
    res.end(req.method === "HEAD" ? undefined : content);
  }
  const server = http.createServer(async (req, res) => {
    res.once?.('finish',()=>{
      if(res.statusCode>=200&&res.statusCode<300&&!['GET','HEAD','OPTIONS'].includes(req.method)&&req.plateoraUser&&req.url.startsWith('/api/')&&!/^\/api\/(login|logout|hub\/)/.test(req.url)){
        changeFeed.publish(req.plateoraUser.business_id);hub.scheduleSync();
      }
    });
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Permissions-Policy", "geolocation=(self)");
    try {
      checkRequest(req);
      const url = new URL(req.url, `http://${req.headers.host}`);
      if(await hub.publicHandle(req,res,url,bodyFor,respond))return;
      if(await cloudSync.handle(req,res,url,respond))return;
      const checkout=url.pathname.match(/^\/payments\/cashfree\/checkout\/([a-f0-9]{64})$/);
      if(checkout&&req.method==='GET') {const page=upi.checkoutPage(checkout[1],{returned:url.searchParams.has('returned')});res.writeHead(200,page.headers);res.end(page.html);return;}
      const webhook=url.pathname.match(/^\/api\/payments\/cashfree\/webhook\/([^/]+)$/);
      if(webhook&&req.method==='POST') {
        let length=0;const chunks=[];
        for await(const chunk of req) {length+=chunk.length;if(length>1024*1024)fail(413,'Webhook body is too large.');chunks.push(chunk);}
        return respond(res,200,await upi.handleWebhook(decodeURIComponent(webhook[1]),Buffer.concat(chunks),req.headers));
      }
      if (url.pathname.startsWith("/api/")) await api(req, res, url);
      else await serveStatic(req, res, url);
    } catch (error) {
      if (res.headersSent) {
        res.end();
        return;
      }
      const status = error.status ?? 500;
      if (status === 500) console.error("Plateora request failed:", error);
      respond(res, status, {
        error:
          status === 500
            ? "An unexpected server error occurred."
            : error.message,
      });
    }
  });
  const taskTimer=taskOptions.autoStart===false?null:setInterval(()=>extension.runTaskAutomation(),Math.max(1000,taskOptions.intervalMs||30000));
  taskTimer?.unref();
  server.once('listening',()=>{if(taskOptions.autoStart!==false)extension.runTaskAutomation();});
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    if(taskTimer)clearInterval(taskTimer);
    changeFeed.close();
    await hub.close();
    await backups.close();
    if (server.listening)
      await new Promise((resolveClose, reject) =>
        server.close((err) => (err ? reject(err) : resolveClose())),
      );
    db.close();
  }
  return { server, db, close, runTaskAutomation: extension.runTaskAutomation };
}
