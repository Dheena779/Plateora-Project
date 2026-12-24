import { randomUUID } from "node:crypto";
import {BUSINESS_ONLY_MODULES,hasPlanFeature,isBusinessSupervisor} from './plan-features.mjs';

export const MODULES = [
  "billing",
  "order_delete",
  "kitchen",
  "tables",
  "menu",
  "inventory",
  "purchases",
  "discounts",
  "reports",
  "expenses",
  "staff",
  "attendance",
  "tasks",
  "head_office",
  "integrations",
  "settings",
];
export const ROLES = ["owner", "manager", "cashier", "waiter", "chef", "staff"];

export function permissionsFor(user) {
  const grants = ["owner", "manager"].includes(user.role)
    ? MODULES
    : user.role === "cashier"
      ? ["billing", "tables", "menu", "kitchen", "attendance", "tasks"]
      : user.role === "waiter"
        ? ["billing", "tables", "menu", "kitchen", "tasks", "attendance"]
        : user.role === "chef"
          ? ["kitchen", "menu", "tasks", "attendance"]
          : ["attendance"];
  const base = Object.fromEntries(
    MODULES.map((id) => [
      id,
      { read: grants.includes(id), write: grants.includes(id) },
    ]),
  );
  const applyPlan = () => Object.fromEntries(Object.entries(base).map(([id, rights]) => [
    id, hasPlanFeature(user, id)
      ? rights : {read:false, write:false},
  ]));
  if (user.role === "owner") return applyPlan();
  base.order_delete = { read: false, write: false };
  if (user.role !== "manager") {
    base.menu.write = false;
    base.reports.write = false;
  }
  try {
    const custom = JSON.parse(user.permissions_json || "{}");
    for (const id of MODULES)
      if (custom[id])
        base[id] = {
          read: custom[id].read === true,
          write: custom[id].write === true,
        };
  } catch {}
  if (!isBusinessSupervisor(user)) for (const id of BUSINESS_ONLY_MODULES) base[id] = {read:false, write:false};
  return applyPlan();
}

const hasColumn = (db, table, name) =>
  db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .some((c) => c.name === name);
function column(db, table, name, sql) {
  if (!hasColumn(db, table, name))
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${sql}`);
}

export function migrateV02(db) {
  if (!hasColumn(db, "users", "active")) {
    db.exec("PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE");
    try {
      db.exec(`CREATE TABLE users_v02(id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('owner','manager','cashier','waiter','chef')),active INTEGER NOT NULL DEFAULT 1,permissions_json TEXT NOT NULL DEFAULT '{}',business_id TEXT NOT NULL DEFAULT 'malar-business');
        INSERT INTO users_v02(id,name,email,password_hash,role) SELECT id,name,email,password_hash,role FROM users;
        DROP TABLE users; ALTER TABLE users_v02 RENAME TO users; COMMIT;`);
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    } finally {
      db.exec("PRAGMA foreign_keys=ON");
    }
  }
  if (!/['"]staff['"]/.test(db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get().sql)) {
    const foreignKeys = db.prepare("PRAGMA foreign_keys").get().foreign_keys;
    db.exec("PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE");
    try {
      db.exec(`CREATE TABLE users_roles_v10(id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('owner','manager','cashier','waiter','chef','staff')),active INTEGER NOT NULL DEFAULT 1,permissions_json TEXT NOT NULL DEFAULT '{}',business_id TEXT NOT NULL DEFAULT 'malar-business');
        INSERT INTO users_roles_v10(id,name,email,password_hash,role,active,permissions_json,business_id) SELECT id,name,email,password_hash,role,active,permissions_json,business_id FROM users;
        DROP TABLE users;
        ALTER TABLE users_roles_v10 RENAME TO users;`);
      if (db.prepare("PRAGMA foreign_key_check").all().length) throw new Error("Staff role migration foreign-key validation failed.");
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    } finally {
      db.exec(`PRAGMA foreign_keys=${foreignKeys ? "ON" : "OFF"}`);
    }
  }
  column(
    db,
    "outlets",
    "business_id",
    "TEXT NOT NULL DEFAULT 'malar-business'",
  );
  column(db, "menu_items", "code", "TEXT NOT NULL DEFAULT ''");
  column(db, "menu_items", "tax_bps", "INTEGER NOT NULL DEFAULT 500");
  column(db, "menu_items", "publish_at", "TEXT");
  column(db, "menu_items", "archive_at", "TEXT");
  column(db, "menu_items", "channel_prices_json", "TEXT NOT NULL DEFAULT '{}'");
  column(db, "menu_items", "production_cost_paise", "INTEGER");
  column(db, "outlets", "menu_filters_json", "TEXT NOT NULL DEFAULT '{}'");
  column(db, "menu_items", "cuisines_json", "TEXT NOT NULL DEFAULT '[]'");
  column(db, "menu_items", "custom_filters_json", "TEXT NOT NULL DEFAULT '{}'");
  column(db, "menu_items", "removed_at", "TEXT");
  column(db, "menu_items", "tags_json", "TEXT NOT NULL DEFAULT '[]'");
  column(db, "order_items", "estimated_unit_cost_paise", "INTEGER");
  column(db, "order_items", "tax_bps", "INTEGER NOT NULL DEFAULT 500");
  column(db, "order_items", "tax_paise", "INTEGER NOT NULL DEFAULT 0");
  column(db, "order_items", "discount_paise", "INTEGER NOT NULL DEFAULT 0");
  column(db, "orders", "discount_type", "TEXT");
  column(db, "orders", "discount_value", "INTEGER NOT NULL DEFAULT 0");
  column(db, "orders", "discount_reason", "TEXT NOT NULL DEFAULT ''");
  column(db, "orders", "round_off_paise", "INTEGER NOT NULL DEFAULT 0");
  column(db, "orders", "round_off_mode", "TEXT NOT NULL DEFAULT 'none'");
  column(db, "orders", "round_off_target_paise", "INTEGER");
  column(db, "orders", "round_off_basis_paise", "INTEGER");
  column(db, "orders", "round_off_reason", "TEXT NOT NULL DEFAULT ''");
  column(db, "orders", "channel", "TEXT NOT NULL DEFAULT 'pos'");
  db.exec(
    "UPDATE orders SET channel=CASE WHEN source='simulation' THEN 'delivery' ELSE order_type END WHERE channel='pos'",
  );
  column(db, "orders", "inventory_consumed", "INTEGER NOT NULL DEFAULT 0");
  column(db, "orders", "cogs_paise", "INTEGER NOT NULL DEFAULT 0");
  column(db, "orders", "fulfillment_mode", "TEXT NOT NULL DEFAULT 'kitchen'");
  column(db, "orders", "fulfillment_reason", "TEXT NOT NULL DEFAULT ''");
  column(db, "restaurant_tables", "area", "TEXT NOT NULL DEFAULT 'Main floor'");
  column(db, "outlets", "floor_areas_json", 'TEXT NOT NULL DEFAULT \'["Main floor"]\'');
  column(db, "restaurant_tables", "state", "TEXT NOT NULL DEFAULT 'available'");
  for (const [name, type] of [
    ["started_at", "TEXT"],
    ["ready_at", "TEXT"],
    ["served_at", "TEXT"],
    ["target_minutes", "INTEGER NOT NULL DEFAULT 15"],
  ])
    column(db, "kitchen_tickets", name, type);
  db.exec(`
    CREATE TABLE IF NOT EXISTS materials(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),name TEXT NOT NULL,unit TEXT NOT NULL,minimum_milli INTEGER NOT NULL DEFAULT 0,unit_cost_paise INTEGER NOT NULL DEFAULT 0,active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS stock_movements(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),material_id TEXT NOT NULL REFERENCES materials(id),type TEXT NOT NULL,quantity_milli INTEGER NOT NULL,cost_paise INTEGER NOT NULL DEFAULT 0,note TEXT NOT NULL DEFAULT '',order_id TEXT REFERENCES orders(id),reference_id TEXT,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS stock_material ON stock_movements(material_id,created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS one_order_consumption ON stock_movements(order_id,material_id) WHERE type='consumption';
    CREATE TABLE IF NOT EXISTS recipes(menu_item_id TEXT NOT NULL REFERENCES menu_items(id),material_id TEXT NOT NULL REFERENCES materials(id),quantity_milli INTEGER NOT NULL CHECK(quantity_milli>0),PRIMARY KEY(menu_item_id,material_id));
    CREATE TABLE IF NOT EXISTS suppliers(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),name TEXT NOT NULL,phone TEXT NOT NULL DEFAULT '',gstin TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS purchase_orders(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),supplier_id TEXT NOT NULL REFERENCES suppliers(id),reference TEXT NOT NULL,due_date TEXT,status TEXT NOT NULL DEFAULT 'ordered',subtotal_paise INTEGER NOT NULL,tax_paise INTEGER NOT NULL,total_paise INTEGER NOT NULL,paid_paise INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,received_at TEXT);
    CREATE TABLE IF NOT EXISTS purchase_order_items(id TEXT PRIMARY KEY,purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id),material_id TEXT NOT NULL REFERENCES materials(id),quantity_milli INTEGER NOT NULL,unit_cost_paise INTEGER NOT NULL,tax_bps INTEGER NOT NULL,total_paise INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS expense_bill_types(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),name TEXT NOT NULL COLLATE NOCASE,UNIQUE(outlet_id,name));
    CREATE TABLE IF NOT EXISTS expenses(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),date TEXT NOT NULL,category TEXT NOT NULL,description TEXT NOT NULL,payee TEXT NOT NULL DEFAULT '',amount_paise INTEGER NOT NULL,tax_paise INTEGER NOT NULL DEFAULT 0,paid_paise INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'unpaid',void_reason TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS invoices(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),number TEXT NOT NULL,customer_name TEXT NOT NULL,date TEXT NOT NULL,due_date TEXT,subtotal_paise INTEGER NOT NULL,tax_paise INTEGER NOT NULL,total_paise INTEGER NOT NULL,paid_paise INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'unpaid',created_at TEXT NOT NULL,UNIQUE(outlet_id,number));
    CREATE TABLE IF NOT EXISTS invoice_items(id TEXT PRIMARY KEY,invoice_id TEXT NOT NULL REFERENCES invoices(id),name TEXT NOT NULL,quantity INTEGER NOT NULL,price_paise INTEGER NOT NULL,tax_bps INTEGER NOT NULL,tax_paise INTEGER NOT NULL,total_paise INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS invoice_payments(id TEXT PRIMARY KEY,invoice_id TEXT NOT NULL REFERENCES invoices(id),amount_paise INTEGER NOT NULL,method TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS order_payments(id TEXT PRIMARY KEY,order_id TEXT NOT NULL REFERENCES orders(id),method TEXT NOT NULL,amount_paise INTEGER NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS delivery_orders(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),provider TEXT NOT NULL,external_id TEXT NOT NULL,customer_name TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',total_paise INTEGER NOT NULL,items_json TEXT NOT NULL,created_at TEXT NOT NULL,order_id TEXT REFERENCES orders(id),UNIQUE(outlet_id,provider,external_id));
    CREATE TABLE IF NOT EXISTS catalog_publications(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),target_outlet_id TEXT,channel TEXT NOT NULL,item_ids_json TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS employees(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),name TEXT NOT NULL,department TEXT NOT NULL,job_title TEXT NOT NULL,monthly_salary_paise INTEGER NOT NULL DEFAULT 0,active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS employee_logins(outlet_id TEXT NOT NULL REFERENCES outlets(id),user_id TEXT NOT NULL REFERENCES users(id),employee_id TEXT NOT NULL UNIQUE REFERENCES employees(id),created_at TEXT NOT NULL,PRIMARY KEY(outlet_id,user_id));
    CREATE TABLE IF NOT EXISTS employee_login_history(outlet_id TEXT NOT NULL REFERENCES outlets(id),user_id TEXT NOT NULL REFERENCES users(id),employee_id TEXT NOT NULL REFERENCES employees(id),created_at TEXT NOT NULL,PRIMARY KEY(outlet_id,user_id,employee_id));
    CREATE TABLE IF NOT EXISTS shifts(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),name TEXT NOT NULL,start_time TEXT NOT NULL,end_time TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS attendance(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),employee_id TEXT NOT NULL REFERENCES employees(id),date TEXT NOT NULL,clock_in TEXT NOT NULL,clock_out TEXT,break_minutes INTEGER NOT NULL DEFAULT 0,break_started_at TEXT,status TEXT NOT NULL DEFAULT 'present',UNIQUE(employee_id,date));
    CREATE TABLE IF NOT EXISTS leaves(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),employee_id TEXT NOT NULL REFERENCES employees(id),from_date TEXT NOT NULL,to_date TEXT NOT NULL,reason TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS attendance_holidays(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),date TEXT NOT NULL,name TEXT NOT NULL,UNIQUE(outlet_id,date));
    CREATE TABLE IF NOT EXISTS attendance_locations(outlet_id TEXT PRIMARY KEY REFERENCES outlets(id),enabled INTEGER NOT NULL,latitude REAL NOT NULL,longitude REAL NOT NULL,radius_m INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS attendance_terminal_links(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),employee_id TEXT NOT NULL REFERENCES employees(id),device_code TEXT NOT NULL,UNIQUE(outlet_id,device_code),UNIQUE(outlet_id,employee_id));
    CREATE TABLE IF NOT EXISTS attendance_punches(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),employee_id TEXT REFERENCES employees(id),source TEXT NOT NULL,terminal TEXT NOT NULL,device_code TEXT NOT NULL,punched_at TEXT NOT NULL,direction TEXT NOT NULL,status TEXT NOT NULL,detail TEXT NOT NULL,attendance_id TEXT REFERENCES attendance(id));
    CREATE UNIQUE INDEX IF NOT EXISTS attendance_machine_punch ON attendance_punches(outlet_id,terminal,device_code,punched_at,direction) WHERE source='terminal';
    CREATE INDEX IF NOT EXISTS attendance_punches_outlet ON attendance_punches(outlet_id,punched_at);
    CREATE TABLE IF NOT EXISTS attendance_schedules(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),effective_from TEXT NOT NULL,start_time TEXT NOT NULL,end_time TEXT NOT NULL,days_json TEXT NOT NULL,UNIQUE(outlet_id,effective_from));
    CREATE TABLE IF NOT EXISTS attendance_corrections(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),employee_id TEXT NOT NULL REFERENCES employees(id),from_date TEXT NOT NULL,to_date TEXT NOT NULL,clock_in TEXT,clock_out TEXT,reason TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL,reviewed_at TEXT);
    CREATE INDEX IF NOT EXISTS attendance_corrections_outlet ON attendance_corrections(outlet_id,employee_id,created_at);
    CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),title TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',kind TEXT NOT NULL,department TEXT NOT NULL,assignee_id TEXT REFERENCES employees(id),due_at TEXT,status TEXT NOT NULL DEFAULT 'assigned',created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS reservations(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),table_id TEXT NOT NULL REFERENCES restaurant_tables(id),customer_name TEXT NOT NULL,party_size INTEGER NOT NULL,start_at TEXT NOT NULL,end_at TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'confirmed',created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS merged_order_snapshots(source_order_id TEXT PRIMARY KEY,target_order_id TEXT NOT NULL,snapshot_json TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY,applied_at TEXT NOT NULL);
  `);
  column(
    db,
    "delivery_orders",
    "fulfillment",
    "TEXT NOT NULL DEFAULT 'kitchen'",
  );
  column(
    db,
    "delivery_orders",
    "fulfillment_reason",
    "TEXT NOT NULL DEFAULT ''",
  );
  column(db, "delivery_orders", "accepted_at", "TEXT");
  column(db, "leaves", "leave_type", "TEXT NOT NULL DEFAULT 'other'");
  column(db, "leaves", "portion", "TEXT NOT NULL DEFAULT 'full'");
  column(db, "leaves", "units", "REAL");
  column(db, "leaves", "reviewed_at", "TEXT");
  column(db, "materials", "tracking_mode", "TEXT NOT NULL DEFAULT 'automatic' CHECK(tracking_mode IN ('automatic','manual'))");
  if (
    !db
      .prepare("SELECT 1 FROM schema_migrations WHERE version='v02-snapshots'")
      .get()
  ) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(
        "UPDATE menu_items SET code=CASE WHEN id LIKE outlet_id||'-%' THEN substr(id,length(outlet_id)+2) ELSE id END WHERE code=''; UPDATE orders SET channel=CASE WHEN source='simulation' THEN 'simulation' ELSE 'pos' END;",
      );
      for (const order of db.prepare("SELECT * FROM orders").all()) {
        const lines = db
          .prepare("SELECT * FROM order_items WHERE order_id=? ORDER BY rowid")
          .all(order.id);
        let allocatedTax = 0,
          allocatedDiscount = 0;
        lines.forEach((line, i) => {
          const last = i === lines.length - 1,
            ratio = order.subtotal_paise
              ? (line.price_paise * line.quantity) / order.subtotal_paise
              : 0;
          const tax = last
              ? order.tax_paise - allocatedTax
              : Math.floor(order.tax_paise * ratio),
            discount = last
              ? order.discount_paise - allocatedDiscount
              : Math.floor(order.discount_paise * ratio);
          allocatedTax += tax;
          allocatedDiscount += discount;
          db.prepare(
            "UPDATE order_items SET tax_bps=?,tax_paise=?,discount_paise=? WHERE id=?",
          ).run(
            db
              .prepare("SELECT tax_bps FROM outlets WHERE id=?")
              .get(order.outlet_id).tax_bps,
            tax,
            discount,
            line.id,
          );
        });
        if (order.payment_status === "paid")
          db.prepare("INSERT INTO order_payments VALUES (?,?,?,?,?)").run(
            randomUUID(),
            order.id,
            order.payment_method ?? "cash",
            order.total_paise,
            order.paid_at ?? order.created_at,
          );
      }
      db.prepare("INSERT INTO schema_migrations VALUES (?,?)").run(
        "v02-snapshots",
        new Date().toISOString(),
      );
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  if (db.prepare("PRAGMA foreign_key_check").all().length)
    throw new Error("Migration foreign-key validation failed.");
}
