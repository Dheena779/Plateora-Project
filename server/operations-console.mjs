import { randomUUID } from "node:crypto";
export function migrateOperationsConsole(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS cash_sessions(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),opened_at TEXT NOT NULL,opened_by TEXT NOT NULL,opening_paise INTEGER NOT NULL,closed_at TEXT,closed_by TEXT,counted_paise INTEGER,expected_paise INTEGER,note TEXT NOT NULL DEFAULT '');
CREATE UNIQUE INDEX IF NOT EXISTS cash_one_open ON cash_sessions(outlet_id) WHERE closed_at IS NULL;
CREATE TABLE IF NOT EXISTS cash_movements(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),session_id TEXT NOT NULL REFERENCES cash_sessions(id),kind TEXT NOT NULL,amount_paise INTEGER NOT NULL,reason TEXT NOT NULL,actor_name TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cash_receipts(id TEXT PRIMARY KEY REFERENCES order_payments(id),outlet_id TEXT NOT NULL REFERENCES outlets(id),session_id TEXT NOT NULL REFERENCES cash_sessions(id));
CREATE TABLE IF NOT EXISTS service_labels(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),name TEXT NOT NULL,color TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS order_service_details(id TEXT PRIMARY KEY REFERENCES orders(id),outlet_id TEXT NOT NULL REFERENCES outlets(id),label_id TEXT REFERENCES service_labels(id),held INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);
`);
}
export function createOperationsConsole(ctx, d) {
  const { db, fail, text, command, audit } = ctx;
  const cashRole = (user) => {
    if (!["owner", "manager", "cashier"].includes(user.role))
      fail(403, "Only authorized counter staff can manage the cash drawer.");
  };
  const receipts = (session) =>
    db
      .prepare(
        `SELECT p.id,p.amount_paise FROM order_payments p JOIN orders o ON o.id=p.order_id WHERE o.outlet_id=? AND p.method='cash' AND p.created_at>=? AND NOT EXISTS(SELECT 1 FROM cash_receipts r WHERE r.id=p.id)`,
      )
      .all(session.outlet_id, session.opened_at);
  function state(session) {
    if (!session) return null;
    const movements = db
        .prepare(
          "SELECT * FROM cash_movements WHERE session_id=? ORDER BY created_at",
        )
        .all(session.id),
      cash = receipts(session),
      received = cash.reduce((s, r) => s + r.amount_paise, 0),
      ins = movements
        .filter((m) => m.kind === "topup")
        .reduce((s, m) => s + m.amount_paise, 0),
      outs = movements
        .filter((m) => m.kind === "withdrawal")
        .reduce((s, m) => s + m.amount_paise, 0);
    return {
      ...session,
      receiptsPaise: received,
      topupsPaise: ins,
      withdrawalsPaise: outs,
      expectedPaise: session.closed_at
        ? session.expected_paise
        : session.opening_paise + received + ins - outs,
      movements,
      receiptIds: cash.map((p) => p.id),
    };
  }
  const active = (outlet) =>
    db
      .prepare(
        "SELECT * FROM cash_sessions WHERE outlet_id=? AND closed_at IS NULL",
      )
      .get(outlet.id);
  return function route({ method, path, user, outlet, body }) {
    if (!path.startsWith("/api/operations")) return;
    if (path === "/api/operations" && method === "GET") {
      const cashAllowed = ["owner", "manager", "cashier"].includes(user.role),
        open = active(outlet);
      return {
        cashAllowed,
        session: cashAllowed ? state(open) : null,
        history: cashAllowed
          ? db
              .prepare(
                "SELECT * FROM cash_sessions WHERE outlet_id=? AND closed_at IS NOT NULL ORDER BY closed_at DESC LIMIT 60",
              )
              .all(outlet.id)
          : [],
        labels: db
          .prepare(
            "SELECT * FROM service_labels WHERE outlet_id=? ORDER BY name",
          )
          .all(outlet.id),
        details: db
          .prepare("SELECT * FROM order_service_details WHERE outlet_id=?")
          .all(outlet.id),
        basis:
          "Cash receipts recorded on this server since opening, plus top-ups minus withdrawals. Record actual cash expenses and refunds as withdrawals. Credits do not automatically refund cash. Reconcile late synced receipts separately.",
      };
    }
    if (path === "/api/operations/cash/open" && method === "POST") {
      cashRole(user);
      return command(user, outlet.id, "cash.open", body, () => {
        if (active(outlet)) fail(409, "A drawer session is already open.");
        const opening = d.money(body.openingPaise),
          id = randomUUID();
        db.prepare(
          "INSERT INTO cash_sessions(id,outlet_id,opened_at,opened_by,opening_paise,note) VALUES (?,?,?,?,?,?)",
        ).run(
          id,
          outlet.id,
          d.now(),
          user.name,
          opening,
          text(body.note || "", "note", 500, true),
        );
        audit(user, outlet.id, "cash.opened", id);
        return { session: state(active(outlet)) };
      });
    }
    if (
      ["/api/operations/cash/movement", "/api/operations/cash/close"].includes(
        path,
      ) &&
      method === "POST"
    ) {
      cashRole(user);
      return command(
        user,
        outlet.id,
        path.endsWith("/close") ? "cash.close" : "cash.movement",
        body,
        () => {
          const row = active(outlet);
          if (!row || row.id !== body.sessionId)
            fail(409, "Refresh the active cash session.");
          const current = state(row);
          if (path.endsWith("/movement")) {
            const kind = ctx.enumValue(
                body.kind,
                ["topup", "withdrawal"],
                "kind",
              ),
              value = d.money(body.amountPaise);
            if (value <= 0) fail(400, "Enter a positive amount.");
            if (kind === "withdrawal" && value > current.expectedPaise)
              fail(409, "Withdrawal exceeds the expected drawer balance.");
            db.prepare(
              "INSERT INTO cash_movements VALUES (?,?,?,?,?,?,?,?)",
            ).run(
              randomUUID(),
              outlet.id,
              row.id,
              kind,
              value,
              text(body.reason, "reason", 500),
              user.name,
              d.now(),
            );
            audit(user, outlet.id, "cash." + kind, row.id);
            return { session: state(row) };
          }
          const counted = d.money(body.countedPaise);
          if (
            !Array.isArray(body.receiptIds) ||
            body.receiptIds.some((id) => typeof id !== "string") ||
            !Number.isSafeInteger(body.movementCount) ||
            body.movementCount < 0
          )
            fail(400, "Include the reviewed receipt list and movement count.");
          if (
            body.expectedPaise !== current.expectedPaise ||
            JSON.stringify([...(body.receiptIds || [])].sort()) !==
              JSON.stringify([...current.receiptIds].sort()) ||
            body.movementCount !== current.movements.length
          )
            fail(
              409,
              "Receipts or cash movements changed. Refresh and review the closing balance.",
            );
          db.prepare(
            "UPDATE cash_sessions SET closed_at=?,closed_by=?,counted_paise=?,expected_paise=?,note=? WHERE id=?",
          ).run(
            d.now(),
            user.name,
            counted,
            current.expectedPaise,
            text(body.note || "", "note", 500, true),
            row.id,
          );
          for (const id of current.receiptIds)
            db.prepare("INSERT INTO cash_receipts VALUES (?,?,?)").run(
              id,
              outlet.id,
              row.id,
            );
          audit(user, outlet.id, "cash.closed", row.id);
          return {
            closed: true,
            variancePaise: counted - current.expectedPaise,
          };
        },
      );
    }
    if (path === "/api/operations/labels" && method === "POST") {
      if (!["owner", "manager"].includes(user.role))
        fail(403, "Only owners and managers can configure service labels.");
      return command(user, outlet.id, "service.label", body, () => {
        const old = body.id
            ? d.scoped("service_labels", body.id, outlet.id)
            : null,
          id = old?.id || randomUUID(),
          name = text(body.name, "label", 60),
          color = ctx.enumValue(
            body.color || "blue",
            ["blue", "green", "amber", "purple"],
            "color",
          );
        if (
          db
            .prepare("SELECT COUNT(*) n FROM service_labels WHERE outlet_id=?")
            .get(outlet.id).n >= 30 &&
          !old
        )
          fail(409, "Use at most 30 service labels.");
        if (old)
          db.prepare(
            "UPDATE service_labels SET name=?,color=?,active=? WHERE id=?",
          ).run(name, color, body.active === false ? 0 : 1, id);
        else
          db.prepare("INSERT INTO service_labels VALUES (?,?,?,?,1)").run(
            id,
            outlet.id,
            name,
            color,
          );
        audit(user, outlet.id, "service.label.saved", id);
        return { id };
      });
    }
    if (path === "/api/operations/order" && method === "POST")
      return command(user, outlet.id, "service.order", body, () => {
        const order = d.scoped("orders", body.orderId, outlet.id);
        if (order.status !== "open")
          fail(409, "Only open orders can change their service details.");
        if (
          body.labelId &&
          !d.scoped("service_labels", body.labelId, outlet.id).active
        )
          fail(409, "This service label is archived.");
        const held = body.held === true;
        db.prepare(
          "INSERT INTO order_service_details VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET label_id=excluded.label_id,held=excluded.held,updated_at=excluded.updated_at",
        ).run(order.id, outlet.id, body.labelId || null, +held, d.now());
        audit(user, outlet.id, "service.order.updated", order.id);
        return { saved: true };
      });
  };
}
