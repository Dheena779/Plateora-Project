import {taxableForOrder} from './restaurant-service.mjs';
import {orderHasLocalCredit,localCreditsInRange,creditSnapshot} from './bill-history.mjs';
const DAY = 86_400_000;
const MAX_DAYS = 366;
const actionFields = {
  'kitchen.started': 'kitchenStarted',
  'kitchen.ready': 'kitchenReady',
  'kitchen.served': 'kitchenServed',
  'task.completed': 'tasksCompleted',
  'order.accepted': 'ordersAccepted',
};

export function createStaffActivity({ db, fail, localDate, allowedOutlets }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS order_actor_snapshots(
      order_id TEXT PRIMARY KEY REFERENCES orders(id),
      created_by_id TEXT,created_by_name TEXT,created_by_role TEXT,
      creation_kind TEXT NOT NULL DEFAULT 'legacy',created_source TEXT NOT NULL DEFAULT 'unknown',
      settled_by_id TEXT,settled_by_name TEXT,settled_by_role TEXT,settled_source TEXT NOT NULL DEFAULT 'unknown'
    );
    CREATE TABLE IF NOT EXISTS staff_activity_events(
      outlet_id TEXT NOT NULL REFERENCES outlets(id),action TEXT NOT NULL,entity_id TEXT NOT NULL,
      user_id TEXT NOT NULL,user_name TEXT NOT NULL,user_role TEXT NOT NULL,created_at TEXT NOT NULL,source_kind TEXT NOT NULL DEFAULT 'recorded',
      PRIMARY KEY(outlet_id,action,entity_id)
    );
    CREATE INDEX IF NOT EXISTS staff_events_period ON staff_activity_events(outlet_id,created_at);
    CREATE INDEX IF NOT EXISTS staff_audit_entity ON audit_log(outlet_id,record_id,action);
  `);
  if (!db.prepare('PRAGMA table_info(staff_activity_events)').all().some(column => column.name === 'source_kind')) db.exec("ALTER TABLE staff_activity_events ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'recorded'");
  function auditActor(order, action) {
    const actors = db.prepare('SELECT DISTINCT user_id FROM audit_log WHERE outlet_id=? AND record_id=? AND action=?').all(order.outlet_id, order.id, action);
    return actors.length === 1 && typeof actors[0].user_id === 'string' && actors[0].user_id ? actors[0].user_id : null;
  }
  // Old audit rows contain an actor ID, but no name or role snapshot. Preserve
  // that limited evidence without inventing historical names or cashier roles.
  const missing = db.prepare('SELECT o.* FROM orders o LEFT JOIN order_actor_snapshots a ON a.order_id=o.id WHERE a.order_id IS NULL').all();
  const insertLegacy = db.prepare('INSERT INTO order_actor_snapshots(order_id,created_by_id,creation_kind,created_source,settled_by_id,settled_source) VALUES (?,?,?,?,?,?)');
  for (const order of missing) {
    const creator = auditActor(order, order.source === 'simulation' ? 'order.simulated' : 'order.created');
    const collector = order.payment_status === 'paid' ? auditActor(order, 'order.pay') : null;
    const accepted = db.prepare('SELECT 1 FROM delivery_orders WHERE order_id=?').get(order.id);
    insertLegacy.run(order.id, creator, accepted ? 'acceptor' : order.source === 'simulation' ? 'simulation' : 'legacy', creator ? 'audit' : 'unknown', collector, collector ? 'audit' : 'unknown');
  }
  const actor = (row, prefix) => row?.[`${prefix}_by_id`] ? { id: row[`${prefix}_by_id`], name: row[`${prefix}_by_name`], role: row[`${prefix}_by_role`] } : null;
  function orderActors(orderId) {
    const row = db.prepare('SELECT * FROM order_actor_snapshots WHERE order_id=?').get(orderId);
    return {
      createdBy: actor(row, 'created'),
      settledBy: actor(row, 'settled'),
      attribution: { creationKind: row?.creation_kind ?? 'legacy', createdSource: row?.created_source ?? 'unknown', settledSource: row?.settled_source ?? 'unknown' },
    };
  }
  function recordActivity(user, outletId, action, entityId, timestamp = new Date().toISOString()) {
    const source = action.startsWith('kitchen.')
      ? db.prepare('SELECT o.source FROM kitchen_tickets t JOIN orders o ON o.id=t.order_id WHERE t.outlet_id=? AND t.id=?').get(outletId,entityId)?.source
      : action.startsWith('order.') ? db.prepare('SELECT source FROM orders WHERE outlet_id=? AND id=?').get(outletId,entityId)?.source : null;
    db.prepare('INSERT OR IGNORE INTO staff_activity_events(outlet_id,action,entity_id,user_id,user_name,user_role,created_at,source_kind) VALUES (?,?,?,?,?,?,?,?)').run(outletId, action, entityId, user.id, user.name, user.role, timestamp,source==='simulation'?'simulation':'recorded');
  }
  function recordCreated(user, order, kind) {
    db.prepare("INSERT INTO order_actor_snapshots(order_id,created_by_id,created_by_name,created_by_role,creation_kind,created_source) VALUES (?,?,?,?,?,'snapshot')").run(order.id, user.id, user.name, user.role, kind);
    recordActivity(user, order.outlet_id, kind === 'pos' ? 'order.created' : kind === 'acceptor' ? 'order.accepted' : 'order.simulated', order.id, order.created_at);
  }
  function recordSettled(user, order) {
    db.prepare('INSERT OR IGNORE INTO order_actor_snapshots(order_id) VALUES (?)').run(order.id);
    db.prepare("UPDATE order_actor_snapshots SET settled_by_id=?,settled_by_name=?,settled_by_role=?,settled_source='snapshot' WHERE order_id=? AND settled_source='unknown' AND settled_by_id IS NULL").run(user.id, user.name, user.role, order.id);
    recordActivity(user, order.outlet_id, 'order.paid', order.id, order.paid_at);
  }
  function date(value, field) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) fail(400, `${field} must be a valid YYYY-MM-DD date.`);
    return value;
  }
  function personal(user, outlet) {
    const day = localDate(Date.now());
    const from = new Date(`${day}T00:00:00+05:30`);
    const to = new Date(from.getTime() + DAY);
    const actions = ['task.completed', 'order.created', 'order.paid', 'order.collected', 'kitchen.started', 'kitchen.ready', 'kitchen.served'];
    const rows = db.prepare(`SELECT action, created_at AS createdAt FROM staff_activity_events
      WHERE outlet_id=? AND user_id=? AND created_at>=? AND created_at<? AND source_kind<>'simulation'
        AND action IN (${actions.map(() => '?').join(',')}) ORDER BY created_at DESC`)
      .all(outlet.id,user.id,from.toISOString(),to.toISOString(),...actions);
    const counts = Object.fromEntries(actions.map(action => [action,0]));
    for (const row of rows) counts[row.action]++;
    return {day,counts,recent:rows.slice(0,6)};
  }
  function report(user, outlet, params) {
    if (!['owner', 'manager'].includes(user.role)) fail(403, 'Only owners and managers can view staff activity reports.');
    const today = localDate(Date.now()), from = date(params.get('from') || today.slice(0, 7) + '-01', 'from'), to = date(params.get('to') || today, 'to');
    const start = Date.parse(`${from}T00:00:00+05:30`), end = Date.parse(`${to}T00:00:00+05:30`) + DAY;
    if (start >= end || end - start > MAX_DAYS * DAY) fail(400, `Choose an ordered date range of at most ${MAX_DAYS} days.`);
    const scope = outlet ? [outlet] : allowedOutlets(user), ids = scope.map(row => row.id), marks = ids.map(() => '?').join(',');
    const staff = new Map(), cashiers = new Map();
    const inPeriod = value => value && Date.parse(value) >= start && Date.parse(value) < end;
    function person(id, name, role, detailsAt = '') {
      if (!id) return null;
      let row = staff.get(id);
      if (!row) {
        row = { userId: id, name: name || 'Name not recorded', role: role || 'unknown', attendanceMinutes: 0, attendanceStatus: 'not_recorded', lastActivityAt: null, ordersTaken: 0, ordersAccepted: 0, kitchenStarted: 0, kitchenReady: 0, kitchenServed: 0, tasksCompleted: 0, paymentsRecorded: 0, _detailsAt: '', _attendance: [] };
        staff.set(id, row);
      }
      if (name && detailsAt >= row._detailsAt) { row.name = name; if (role) row.role = role; row._detailsAt = detailsAt; }
      return row;
    }
    function cashier(id, name, detailsAt = '') {
      if (!id) return null;
      let row = cashiers.get(id);
      if (!row) { row = { userId: id, name: name || 'Name not recorded', role: 'cashier', completedOrders: 0, openOrders: 0, cancelledOrders: 0, mergedOrders: 0, ordersTaken: 0, netSalesPaise: 0, paymentsRecorded: 0, collectedPaise: 0, voidedOrders:0, voidedSalesPaise:0, creditNotesIssued:0, creditedAmountPaise:0, creditedTaxablePaise:0, _detailsAt: '' }; cashiers.set(id, row); }
      if (name && detailsAt >= row._detailsAt) { row.name = name; row._detailsAt = detailsAt; }
      return row;
    }
    const last = (row, timestamp) => { if (row && inPeriod(timestamp) && (!row.lastActivityAt || timestamp > row.lastActivityAt)) row.lastActivityAt = timestamp; };
    if (ids.length) {
      const accounts = db.prepare(`SELECT DISTINCT u.id,u.name,u.role FROM users u LEFT JOIN user_outlets a ON a.user_id=u.id WHERE u.business_id=? AND (u.role='owner' OR a.outlet_id IN (${marks}))`).all(user.business_id, ...ids);
      for (const account of accounts) { person(account.id, account.name, account.role); if (account.role === 'cashier') cashier(account.id, account.name); }
    }
    let unattributedOrders = 0, unattributedPayments = 0;
    const orders = ids.length ? db.prepare(`SELECT o.*,a.*,m.target_order_id FROM orders o LEFT JOIN order_actor_snapshots a ON a.order_id=o.id LEFT JOIN merged_order_snapshots m ON m.source_order_id=o.id WHERE o.outlet_id IN (${marks}) AND ((o.created_at>=? AND o.created_at<?) OR (o.paid_at>=? AND o.paid_at<?))`).all(...ids, new Date(start).toISOString(), new Date(end).toISOString(), new Date(start).toISOString(), new Date(end).toISOString()) : [];
    for (const order of orders) {
      const creator = person(order.created_by_id, order.created_by_name, order.created_by_role, order.created_at);
      const collector = person(order.settled_by_id, order.settled_by_name, order.settled_by_role, order.paid_at || '');
      const pos = order.source !== 'simulation' && !['acceptor', 'simulation'].includes(order.creation_kind);
      if (inPeriod(order.created_at)) {
        if (creator) { if (pos) { creator.ordersTaken++; last(creator, order.created_at); } else if (order.creation_kind === 'acceptor') creator.ordersAccepted++; }
        if (pos && order.created_by_role === 'cashier') {
          const row = cashier(order.created_by_id, order.created_by_name, order.created_at);
          row.ordersTaken++;
          if (order.target_order_id) row.mergedOrders++;
          else if (order.status === 'cancelled') row.cancelledOrders++;
          else if (order.status === 'open') row.openOrders++;
        }
      }
      if (order.payment_status === 'paid' && order.status === 'closed' && inPeriod(order.paid_at)) {
        if (collector && pos) { collector.paymentsRecorded++; last(collector, order.paid_at); }
        if (pos) {
          if (!order.created_by_id || !order.created_by_name || !order.created_by_role) unattributedOrders++;
          if (!order.settled_by_id || !order.settled_by_name || !order.settled_by_role) unattributedPayments++;
          if (order.created_by_role === 'cashier') {
            const row = cashier(order.created_by_id, order.created_by_name, order.created_at);
            if(orderHasLocalCredit(db,order.id)){row.voidedOrders++;row.voidedSalesPaise+=taxableForOrder(order);}
            else {row.completedOrders++;row.netSalesPaise += taxableForOrder(order);}
          }
          if (order.settled_by_role === 'cashier') {
            const row = cashier(order.settled_by_id, order.settled_by_name, order.paid_at);
            row.paymentsRecorded++;
            row.collectedPaise += order.total_paise;
          }
        }
      }
    }
    const creditRows=localCreditsInRange(db,ids,from,to),unattributedCreditNotes=creditRows.filter(credit=>!creditSnapshot(credit).createdBy?.id).length;
    for(const credit of creditRows){const snapshot=creditSnapshot(credit),creator=snapshot.createdBy;if(creator?.id&&creator.role==='cashier'){const row=cashier(creator.id,creator.name,credit.created_at);row.creditNotesIssued++;row.creditedAmountPaise+=credit.amount_paise;row.creditedTaxablePaise+=credit.taxable_paise;}}
    const events = ids.length ? db.prepare(`SELECT * FROM staff_activity_events WHERE outlet_id IN (${marks}) AND created_at>=? AND created_at<? ORDER BY created_at`).all(...ids, new Date(start).toISOString(), new Date(end).toISOString()) : [];
    for (const event of events) {
      if (event.source_kind === 'simulation') continue;
      const row = person(event.user_id, event.user_name, event.user_role, event.created_at);
      const field = actionFields[event.action];
      // Accepted orders are already counted from their persisted order rows.
      if (field && field !== 'ordersAccepted') row[field]++;
      last(row, event.created_at);
    }
    const attendance = ids.length ? db.prepare(`SELECT a.*,h.user_id,u.name,u.role FROM attendance a JOIN employee_login_history h ON h.employee_id=a.employee_id AND h.outlet_id=a.outlet_id JOIN users u ON u.id=h.user_id WHERE a.outlet_id IN (${marks}) AND a.clock_in<? AND (a.clock_out IS NULL OR a.clock_out>?) ORDER BY a.clock_in`).all(...ids, new Date(end).toISOString(), new Date(start).toISOString()) : [];
    const now = Date.now();
    for (const attendanceRow of attendance) {
      const row = person(attendanceRow.user_id, attendanceRow.name, attendanceRow.role);
      const clockIn = Date.parse(attendanceRow.clock_in), clockEnd = Math.min(Date.parse(attendanceRow.clock_out || new Date(now).toISOString()), now);
      const workEnd = attendanceRow.break_started_at && !attendanceRow.clock_out ? Math.min(clockEnd, Date.parse(attendanceRow.break_started_at)) : clockEnd;
      const left = Math.max(start, clockIn), right = Math.min(end, workEnd);
      const duration = Math.max(0, workEnd - clockIn);
      const fraction = duration ? Math.max(0, 1 - attendanceRow.break_minutes * 60000 / duration) : 0;
      if (right > left) row._attendance.push({ start: left, end: right, fraction });
      if (!attendanceRow.clock_out) row.attendanceStatus = attendanceRow.break_started_at ? 'on_break' : row.attendanceStatus === 'on_break' ? 'on_break' : 'clocked_in';
      else if (row.attendanceStatus === 'not_recorded') row.attendanceStatus = 'completed';
      last(row, attendanceRow.clock_in); last(row, attendanceRow.clock_out); last(row, attendanceRow.break_started_at);
    }
    for (const row of staff.values()) {
      // Per-record break totals have no historical placement. Prorate them over
      // the clipped record. For simultaneous outlet records count each instant
      // once, using the greatest recorded work fraction rather than summing it.
      const points = [...new Set(row._attendance.flatMap(interval => [interval.start, interval.end]))].sort((a, b) => a - b);
      let milliseconds = 0;
      for (let index = 1; index < points.length; index++) {
        const left = points[index - 1], right = points[index];
        const fraction = Math.max(0, ...row._attendance.filter(interval => interval.start <= left && interval.end >= right).map(interval => interval.fraction));
        milliseconds += (right - left) * fraction;
      }
      row.attendanceMinutes = Math.floor(milliseconds / 60000 + 1e-8);
      delete row._attendance; delete row._detailsAt;
    }
    const ranked = [...cashiers.values()].sort((a, b) => b.completedOrders - a.completedOrders || b.netSalesPaise - a.netSalesPaise || a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId));
    let previousCount = null, rank = null;
    ranked.forEach((row, index) => { if (row.completedOrders !== previousCount) rank = index + 1; row.rank = row.completedOrders ? rank : null; previousCount = row.completedOrders; delete row._detailsAt; });
    const monthEnd = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)), 0)).toISOString().slice(0, 10);
    const isCurrentMonth = from === today.slice(0, 7) + '-01' && to.slice(0, 7) === today.slice(0, 7);
    const fullCompletedMonth = from.endsWith('-01') && to === monthEnd && to < today;
    return { period: { from, to, isCurrentMonth, partialMonth: !fullCompletedMonth }, outlets: scope.map(row => ({ id: row.id, name: row.name })), cashiers: ranked, staff: [...staff.values()].sort((a, b) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId)), unattributedOrders, unattributedPayments, creditNotesIssued:creditRows.length,creditedAmountPaise:creditRows.reduce((sum,row)=>sum+row.amount_paise,0),unattributedCreditNotes, attendancePolicy: 'Attendance is clipped to the India date window. Recorded completed break totals are prorated within each record; overlapping outlet intervals count once. Open breaks stop counted time at break start. These are recorded actions, not idle-time or productivity scores.', activityPolicy: 'POS order, kitchen and payment counters exclude simulated orders. Simulated delivery acceptance is shown separately in ordersAccepted. Completed tasks count once per task; cashier completion credit belongs to the final paid bill creator, with merged source bills shown separately. Currently credited/voided bills do not earn completion or creator-sales credit, including when reviewing a historical month. Credit amounts use their issuance dates. Payment collection remains gross because local credit records do not perform bank refunds.' };
  }
  return { orderActors, recordCreated, recordSettled, recordActivity, report, personal };
}
