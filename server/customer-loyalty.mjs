export function normalizeCustomerPhone(value, fail) {
  if (!value) return "";
  const digits = value.trim().replace(/[ ()-]/g, "");
  const phone = digits.replace(/^(?:\+91|91|0)(?=\d{10}$)/, "");
  if (!/^\d{10}$/.test(phone)) fail(400, "Enter a 10-digit mobile number.");
  return phone;
}

export function customerOrders(db, outletId, phone) {
  return db.prepare(`SELECT o.id, o.number, o.customer_name AS name, o.customer_phone AS phone,
    o.paid_at AS paidAt, o.total_paise AS totalPaise, o.loyalty_points AS redeemed,
    CAST(o.total_paise / 2500 AS INTEGER) AS earned,
    EXISTS(SELECT 1 FROM bill_credit_notes c WHERE c.order_id=o.id) AS credited
    FROM orders o WHERE o.outlet_id=? AND o.customer_phone=? AND o.status='closed'
    AND o.payment_status='paid' AND o.source='pos' ORDER BY o.paid_at DESC, o.rowid DESC`).all(outletId, phone);
}

export function customerBalance(db, outletId, phone, exceptOrderId = "") {
  const balance = customerOrders(db, outletId, phone)
    .reduce((sum, order) => order.credited ? sum : sum + order.earned - order.redeemed, 0);
  const reserved = db.prepare(`SELECT COALESCE(SUM(loyalty_points),0) AS points FROM orders
    WHERE outlet_id=? AND customer_phone=? AND status='open' AND id<>?`).get(outletId,phone,exceptOrderId).points;
  return Math.max(0, balance - reserved);
}
