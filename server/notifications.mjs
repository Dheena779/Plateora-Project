import { randomUUID } from "node:crypto";
import { isBusinessSupervisor } from "./plan-features.mjs";
import { transaction } from "./database.mjs";

export function migrateAnnouncements(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS outlet_announcements (
    id TEXT PRIMARY KEY,
    outlet_id TEXT NOT NULL REFERENCES outlets(id),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    author_name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS notification_reads (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    outlet_id TEXT NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
    notification_id TEXT NOT NULL,
    PRIMARY KEY (user_id, outlet_id, notification_id)
  )`);
}

export function createNotifications(ctx, domain) {
  const { db, command, audit, text, fail, localDate } = ctx;

  function list(user, outletId, rights, lowMaterials) {
    const items = lowMaterials.map(material => ({
      id: `stock:${material.id}:${material.availableMilli}:${material.minimumMilli}`,
      kind: "stock",
      title: material.availableMilli <= 0 ? `Out of stock: ${material.name}` : `Low stock: ${material.name}`,
      availableMilli: material.availableMilli,
      minimumMilli: material.minimumMilli,
      unit: material.unit,
      destination: "inventory",
    }));

    const announcements = db.prepare(
      "SELECT * FROM outlet_announcements WHERE outlet_id=? ORDER BY created_at DESC, id DESC LIMIT 30",
    ).all(outletId).map(row => ({
      id: `announcement:${row.id}`, kind: "announcement", title: row.title, message: row.message,
      author: row.author_name, createdAt: row.created_at,
    }));

    const kitchenAlerts = rights.kitchen.read ? db.prepare(
      "SELECT t.id,t.batch_number,t.created_at,t.kitchen_status,o.number FROM kitchen_tickets t JOIN orders o ON o.id=t.order_id WHERE t.outlet_id=? AND t.kitchen_status IN ('pending','preparing') AND o.status<>'cancelled' ORDER BY t.created_at DESC,t.rowid DESC",
    ).all(outletId).map(row => ({
      id: "kitchen:" + row.id,
      kind: "kitchen",
      title: row.kitchen_status === "pending" ? "New kitchen ticket" : "Kitchen ticket in progress",
      message: row.number + " / KOT " + row.batch_number,
      createdAt: row.created_at,
      date: localDate(row.created_at),
      destination: "kitchen",
      actionRequired: true,
    })) : [];
    const updates = [];
    if (rights.purchases.read) {
      const purchases = db.prepare(
        "SELECT id,reference,total_paise,received_at FROM purchase_orders WHERE outlet_id=? AND status='received' ORDER BY received_at DESC, id DESC LIMIT 12",
      ).all(outletId);
      for (const row of purchases) updates.push({
        id: `purchase:${row.id}`, kind: "purchase", title: "Purchase received", message: row.reference || "Supplier purchase",
        amountPaise: row.total_paise, createdAt: row.received_at, destination: "purchases",
      });
    }

    if (rights.attendance.read) {
      const review = isBusinessSupervisor(user) && rights.attendance.write;
      const leaves = db.prepare(
        `SELECT l.id,l.status,l.from_date,l.to_date,l.created_at,e.name,
           EXISTS(SELECT 1 FROM employee_login_history h
             WHERE h.outlet_id=l.outlet_id AND h.employee_id=l.employee_id AND h.user_id=?) AS is_own
         FROM leaves l JOIN employees e ON e.id=l.employee_id AND e.outlet_id=l.outlet_id
         WHERE l.outlet_id=? AND (
           EXISTS(SELECT 1 FROM employee_login_history h
             WHERE h.outlet_id=l.outlet_id AND h.employee_id=l.employee_id AND h.user_id=?)
           OR (?=1 AND l.status='pending')
         ) ORDER BY l.created_at DESC, l.id DESC LIMIT 30`,
      ).all(user.id, outletId, user.id, Number(review));
      for (const row of leaves) updates.push({
        id: `leave:${row.id}:${row.status}`, kind: "leave",
        title: row.is_own ? `Your leave request is ${row.status}` : `Leave request from ${row.name}`,
        message: row.from_date === row.to_date ? row.from_date : `${row.from_date} to ${row.to_date}`,
        createdAt: row.created_at,
        destination: row.is_own && !review ? "my-attendance" : "team",
      });
    }

    const latestFirst = (a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
    updates.sort(latestFirst);
    const read = new Set(db.prepare("SELECT notification_id FROM notification_reads WHERE user_id=? AND outlet_id=?")
      .all(user.id, outletId).map(row => row.notification_id));
    return [...kitchenAlerts, ...items, ...[...updates.slice(0, 50), ...announcements].sort(latestFirst)]
      .map(item => ({...item, read: !item.actionRequired && read.has(item.id)}));
  }

  function markRead(user, outletId, ids, visible) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 500 ||
        ids.some(id => typeof id !== "string" || !id || id.length > 200))
      fail(400, "Choose between 1 and 500 notification IDs.");
    const allowed = new Set(visible.filter(item => !item.actionRequired).map(item => item.id));
    const readIds = [...new Set(ids)].filter(id => allowed.has(id));
    transaction(db, () => {
      const insert = db.prepare("INSERT OR IGNORE INTO notification_reads (user_id,outlet_id,notification_id) VALUES (?,?,?)");
      for (const id of readIds) insert.run(user.id, outletId, id);
    });
    return {readIds};
  }

  function announce(user, outletId, body) {
    if (!isBusinessSupervisor(user)) fail(403, "Only a restaurant owner or manager can publish an announcement.");
    return command(user, outletId, "announcements.publish", body, () => {
      const title = text(body.title, "Announcement title", 100);
      const message = text(body.message, "Announcement", 1000);
      const id = randomUUID();
      db.prepare("INSERT INTO outlet_announcements VALUES (?,?,?,?,?,?)")
        .run(id, outletId, title, message, user.name, domain.now());
      audit(user, outletId, "announcement.published", id);
      return { id };
    });
  }

  return { list, announce, markRead };
}
