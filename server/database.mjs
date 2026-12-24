import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes, randomUUID, scryptSync } from "node:crypto";

export function passwordHash(password, salt = randomBytes(16).toString("hex")) {
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

export function openDatabase(path, seed = true) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('owner','cashier')));
    CREATE TABLE IF NOT EXISTS outlets(id TEXT PRIMARY KEY,name TEXT NOT NULL,address TEXT NOT NULL,code TEXT NOT NULL UNIQUE,tax_bps INTEGER NOT NULL DEFAULT 500,next_order INTEGER NOT NULL DEFAULT 1001);
    CREATE TABLE IF NOT EXISTS user_outlets(user_id TEXT NOT NULL REFERENCES users(id),outlet_id TEXT NOT NULL REFERENCES outlets(id),PRIMARY KEY(user_id,outlet_id));
    CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),csrf_token TEXT NOT NULL,expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS restaurant_tables(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),name TEXT NOT NULL,seats INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS menu_items(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),name TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',category TEXT NOT NULL,price_paise INTEGER NOT NULL CHECK(price_paise>=0),available INTEGER NOT NULL DEFAULT 1,vegetarian INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),number TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,order_type TEXT NOT NULL,table_id TEXT REFERENCES restaurant_tables(id),customer_name TEXT NOT NULL DEFAULT '',notes TEXT NOT NULL DEFAULT '',source TEXT NOT NULL DEFAULT 'pos',status TEXT NOT NULL DEFAULT 'open',kitchen_status TEXT NOT NULL DEFAULT 'pending',payment_status TEXT NOT NULL DEFAULT 'unpaid',payment_method TEXT,subtotal_paise INTEGER NOT NULL DEFAULT 0,discount_paise INTEGER NOT NULL DEFAULT 0,tax_paise INTEGER NOT NULL DEFAULT 0,total_paise INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,paid_at TEXT,UNIQUE(outlet_id,number));
    DROP INDEX IF EXISTS one_open_order_per_table;
    CREATE INDEX IF NOT EXISTS open_orders_per_table ON orders(table_id) WHERE table_id IS NOT NULL AND status='open';
    CREATE INDEX IF NOT EXISTS outlet_orders ON orders(outlet_id,created_at);
    CREATE TABLE IF NOT EXISTS order_items(id TEXT PRIMARY KEY,order_id TEXT NOT NULL REFERENCES orders(id),menu_item_id TEXT NOT NULL REFERENCES menu_items(id),name TEXT NOT NULL,price_paise INTEGER NOT NULL,quantity INTEGER NOT NULL CHECK(quantity>0),notes TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS kitchen_tickets(id TEXT PRIMARY KEY,order_id TEXT NOT NULL REFERENCES orders(id),outlet_id TEXT NOT NULL REFERENCES outlets(id),batch_number INTEGER NOT NULL,kitchen_status TEXT NOT NULL CHECK(kitchen_status IN ('pending','preparing','ready','cancelled')),created_at TEXT NOT NULL,UNIQUE(order_id,batch_number));
    CREATE INDEX IF NOT EXISTS outlet_kitchen_tickets ON kitchen_tickets(outlet_id,created_at);
    CREATE INDEX IF NOT EXISTS kitchen_tickets_outlet_created ON kitchen_tickets(outlet_id,created_at);
    CREATE TABLE IF NOT EXISTS kitchen_ticket_items(ticket_id TEXT NOT NULL REFERENCES kitchen_tickets(id),order_item_id TEXT NOT NULL UNIQUE REFERENCES order_items(id),PRIMARY KEY(ticket_id,order_item_id));
    CREATE TABLE IF NOT EXISTS commands(user_id TEXT NOT NULL,outlet_id TEXT NOT NULL,action TEXT NOT NULL,command_id TEXT NOT NULL,payload_hash TEXT NOT NULL,response_json TEXT NOT NULL,PRIMARY KEY(user_id,outlet_id,action,command_id));
    CREATE TABLE IF NOT EXISTS subscriptions(outlet_id TEXT PRIMARY KEY REFERENCES outlets(id),plan TEXT NOT NULL,status TEXT NOT NULL,expires_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS audit_log(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id TEXT, outlet_id TEXT,action TEXT NOT NULL,record_id TEXT,created_at TEXT NOT NULL);
  `);
  if (seed && !db.prepare("SELECT id FROM users LIMIT 1").get())
    seedDatabase(db);
  backfillKitchenTickets(db);
  return db;
}

export function createKitchenTicket(
  db,
  orderId,
  lineIds,
  status = "pending",
  createdAt = new Date().toISOString(),
) {
  if (!lineIds.length)
    throw new Error("A kitchen ticket must contain new order lines.");
  const order = db
    .prepare("SELECT outlet_id FROM orders WHERE id=?")
    .get(orderId);
  const batch = db
    .prepare(
      "SELECT COALESCE(MAX(batch_number),0)+1 AS next FROM kitchen_tickets WHERE order_id=?",
    )
    .get(orderId).next;
  const id = randomUUID();
  db.prepare(
    "INSERT INTO kitchen_tickets(id,order_id,outlet_id,batch_number,kitchen_status,created_at) VALUES (?,?,?,?,?,?)",
  ).run(id, orderId, order.outlet_id, batch, status, createdAt);
  const link = db.prepare("INSERT INTO kitchen_ticket_items VALUES (?,?)");
  for (const lineId of lineIds) link.run(id, lineId);
  return id;
}

function backfillKitchenTickets(db) {
  // Each line can belong to only one ticket. This also makes repeated opens safe.
  const hasFulfillment=db.prepare("PRAGMA table_info(orders)").all().some(column=>column.name==='fulfillment_mode');
  const hasPrepaidService = db.prepare("PRAGMA table_info(orders)").all().some(column => column.name === "prepaid_service");
  const hasPreparation=db.prepare('PRAGMA table_info(order_items)').all().some(column=>column.name==='preparation_mode');
  const orders = db
    .prepare(
      "SELECT DISTINCT o.* FROM orders o JOIN order_items i ON i.order_id=o.id WHERE NOT EXISTS (SELECT 1 FROM kitchen_ticket_items k WHERE k.order_item_id=i.id)"+(hasFulfillment?" AND o.fulfillment_mode<>'prepacked'":"")+(hasPrepaidService ? " AND (o.prepaid_service=0 OR o.payment_status='paid')" : "")+(hasPreparation?" AND i.preparation_mode IN ('kitchen','packing','plating')":""),
    )
    .all();
  if (!orders.length) return;
  transaction(db, () => {
    for (const order of orders) {
      const lines = db
        .prepare(
          "SELECT i.id FROM order_items i WHERE i.order_id=? AND NOT EXISTS (SELECT 1 FROM kitchen_ticket_items k WHERE k.order_item_id=i.id)"+(hasPreparation?" AND i.preparation_mode IN ('kitchen','packing','plating')":"")+" ORDER BY i.rowid",
        )
        .all(order.id);
      if (lines.length)
        createKitchenTicket(
          db,
          order.id,
          lines.map((line) => line.id),
          order.status === "cancelled" ? "cancelled" : order.kitchen_status,
          order.created_at,
        );
    }
  });
}

export function transaction(db, callback) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = callback();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function seedDatabase(db) {
  transaction(db, () => {
    const userInsert = db.prepare(
      "INSERT INTO users(id,name,email,password_hash,role) VALUES (?,?,?,?,?)",
    );
    userInsert.run(
      "user-owner",
      "Aarav Shah",
      "owner@plateora.local",
      passwordHash("Plateora123!"),
      "owner",
    );
    userInsert.run(
      "user-cashier",
      "Priya Mehta",
      "cashier@plateora.local",
      passwordHash("Plateora123!"),
      "cashier",
    );
    const outletInsert = db.prepare(
      "INSERT INTO outlets(id,name,address,code) VALUES (?,?,?,?)",
    );
    outletInsert.run(
      "outlet-riverside",
      "Riverside Café",
      "12 River Walk · Bengaluru",
      "RV",
    );
    outletInsert.run(
      "outlet-market",
      "Market Street Kitchen",
      "48 Market Street · Bengaluru",
      "MS",
    );
    db.prepare("INSERT INTO user_outlets VALUES (?,?)").run(
      "user-cashier",
      "outlet-riverside",
    );
    const dishes = [
      [
        "paneer-tikka",
        "Paneer tikka",
        "Chargrilled cottage cheese, mint chutney",
        "Starters",
        26000,
        1,
      ],
      [
        "crispy-corn",
        "Crispy corn",
        "Golden corn, peppers and toasted spices",
        "Starters",
        18000,
        1,
      ],
      [
        "chicken-tikka",
        "Chicken tikka",
        "Tandoor-roasted chicken, house marinade",
        "Starters",
        32000,
        0,
      ],
      [
        "hara-bhara",
        "Hara bhara kebab",
        "Spinach and pea patties, coriander dip",
        "Starters",
        21000,
        1,
      ],
      [
        "butter-paneer",
        "Paneer butter masala",
        "Creamy tomato gravy, kasuri methi",
        "Mains",
        29000,
        1,
      ],
      [
        "dal-makhani",
        "Dal makhani",
        "Slow-cooked black lentils, cream",
        "Mains",
        24000,
        1,
      ],
      [
        "veg-biryani",
        "Vegetable biryani",
        "Fragrant basmati, seasonal vegetables",
        "Mains",
        25000,
        1,
      ],
      [
        "butter-chicken",
        "Butter chicken",
        "Tandoori chicken, rich tomato gravy",
        "Mains",
        36000,
        0,
      ],
      [
        "garlic-naan",
        "Garlic naan",
        "Tandoor bread, garlic and butter",
        "Breads",
        6500,
        1,
      ],
      [
        "butter-roti",
        "Butter roti",
        "Whole wheat, brushed with butter",
        "Breads",
        4000,
        1,
      ],
      [
        "lachha-paratha",
        "Lachha paratha",
        "Flaky layered whole-wheat bread",
        "Breads",
        7000,
        1,
      ],
      [
        "gulab-jamun",
        "Gulab jamun",
        "Warm milk dumplings, cardamom syrup",
        "Desserts",
        11000,
        1,
      ],
      [
        "brownie",
        "Chocolate brownie",
        "Warm dark chocolate, vanilla scoop",
        "Desserts",
        16000,
        1,
      ],
      [
        "kulfi",
        "Malai kulfi",
        "Traditional milk ice cream, pistachio",
        "Desserts",
        12000,
        1,
      ],
      [
        "masala-chai",
        "Masala chai",
        "House-blended spices and Assam tea",
        "Beverages",
        6500,
        1,
      ],
      [
        "cold-coffee",
        "Cold coffee",
        "Cold-brew coffee, milk and ice cream",
        "Beverages",
        15000,
        1,
      ],
      [
        "fresh-lime",
        "Fresh lime soda",
        "Freshly squeezed lime, sparkling soda",
        "Beverages",
        9500,
        1,
      ],
      [
        "mango-lassi",
        "Mango lassi",
        "Alphonso mango and cultured yoghurt",
        "Beverages",
        14000,
        1,
      ],
    ];
    const menuInsert = db.prepare(
      "INSERT INTO menu_items(id,outlet_id,name,description,category,price_paise,vegetarian) VALUES (?,?,?,?,?,?,?)",
    );
    const tableInsert = db.prepare(
      "INSERT INTO restaurant_tables VALUES (?,?,?,?)",
    );
    for (const outletId of ["outlet-riverside", "outlet-market"]) {
      for (const [
        slug,
        name,
        description,
        category,
        price,
        vegetarian,
      ] of dishes)
        menuInsert.run(
          `${outletId}-${slug}`,
          outletId,
          name,
          description,
          category,
          price,
          vegetarian,
        );
      for (let i = 1; i <= 10; i++)
        tableInsert.run(
          `${outletId}-table-${i}`,
          outletId,
          `T${String(i).padStart(2, "0")}`,
          i > 8 ? 6 : i % 3 === 0 ? 2 : 4,
        );
      const expires = new Date(Date.now() + 30 * 86400000).toISOString();
      db.prepare("INSERT INTO subscriptions VALUES (?,?,?,?)").run(
        outletId,
        "Growth",
        "active",
        expires,
      );
    }
    const openOrders = [
      {
        outlet: "outlet-riverside",
        table: 3,
        customer: "Meera",
        status: "preparing",
        minutes: 18,
        items: [
          ["paneer-tikka", 1],
          ["garlic-naan", 2],
          ["fresh-lime", 2],
        ],
      },
      {
        outlet: "outlet-riverside",
        table: 7,
        customer: "Rohan",
        status: "ready",
        minutes: 11,
        items: [
          ["dal-makhani", 1],
          ["butter-roti", 3],
          ["masala-chai", 2],
        ],
      },
      {
        outlet: "outlet-market",
        table: 2,
        customer: "Nisha",
        status: "pending",
        minutes: 6,
        items: [
          ["veg-biryani", 2],
          ["mango-lassi", 2],
        ],
      },
    ];
    for (const o of openOrders) {
      const id = randomUUID(),
        outlet = db.prepare("SELECT * FROM outlets WHERE id=?").get(o.outlet);
      db.prepare("UPDATE outlets SET next_order=next_order+1 WHERE id=?").run(
        o.outlet,
      );
      const createdAt = new Date(Date.now() - o.minutes * 60000).toISOString();
      db.prepare(
        "INSERT INTO orders(id,outlet_id,number,order_type,table_id,customer_name,kitchen_status,created_at) VALUES (?,?,?,?,?,?,?,?)",
      ).run(
        id,
        o.outlet,
        `${outlet.code}-${outlet.next_order}`,
        "dine-in",
        `${o.outlet}-table-${o.table}`,
        o.customer,
        o.status,
        createdAt,
      );
      let subtotal = 0;
      for (const [slug, quantity] of o.items) {
        const item = db
          .prepare("SELECT * FROM menu_items WHERE id=?")
          .get(`${o.outlet}-${slug}`);
        subtotal += item.price_paise * quantity;
        db.prepare(
          "INSERT INTO order_items(id,order_id,menu_item_id,name,price_paise,quantity,notes) VALUES (?,?,?,?,?,?,?)",
        ).run(
          randomUUID(),
          id,
          item.id,
          item.name,
          item.price_paise,
          quantity,
          "",
        );
      }
      const tax = Math.round((subtotal * outlet.tax_bps) / 10000);
      db.prepare(
        "UPDATE orders SET subtotal_paise=?,tax_paise=?,total_paise=? WHERE id=?",
      ).run(subtotal, tax, subtotal + tax, id);
    }
  });
}
