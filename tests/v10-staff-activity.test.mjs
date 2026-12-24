import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createApp } from "../server/app.mjs";

const localDay = (value) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
const day = (offset) => localDay(Date.now() + offset * 86400000);
const ok = (response) => {
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body;
};
const denied = (response, status) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.equal(typeof response.body.error, "string");
};

async function fixture(t, dbPath = ":memory:") {
  const app = createApp({ dbPath });
  t.after(() => app.close());
  const request = (method, path, body, session) =>
    new Promise((resolve, reject) => {
      const req = Readable.from(
        body === undefined ? [] : [Buffer.from(JSON.stringify(body))],
      );
      Object.assign(req, {
        method,
        url: path,
        headers: {
          host: "127.0.0.1:4173",
          "content-type": "application/json",
          ...(session
            ? { cookie: session.cookie, "x-csrf-token": session.csrfToken }
            : {}),
        },
        socket: { remoteAddress: "127.0.0.1" },
      });
      const res = {
        headers: {},
        headersSent: false,
        status: 200,
        setHeader(name, value) {
          this.headers[name.toLowerCase()] = value;
        },
        writeHead(status, headers) {
          this.status = status;
          this.headersSent = true;
          for (const [name, value] of Object.entries(headers))
            this.setHeader(name, value);
        },
        end(data) {
          try {
            resolve({
              status: this.status,
              headers: this.headers,
              body: JSON.parse(String(data)),
            });
          } catch (error) {
            reject(error);
          }
        },
      };
      app.server.emit("request", req, res);
    });
  const login = async (email = "owner@plateora.local", password = "Plateora123!") => {
    const response = await request("POST", "/api/login", { email, password });
    return {
      ...ok(response),
      cookie: response.headers["set-cookie"].split(";")[0],
    };
  };
  const owner = await login(),
    outletId = owner.outlets[0].id,
    otherOutletId = owner.outlets[1].id;
  const get = (path, session = owner, params = {}) =>
    request(
      "GET",
      `${path}?${new URLSearchParams({ outletId, ...params })}`,
      undefined,
      session,
    );
  const write = (path, values = {}, session = owner, method = "POST") =>
    request(
      method,
      path,
      { outletId, commandId: randomUUID(), ...values },
      session,
    );
  const staff = async (values = {}) => {
    const email = `${randomUUID()}@plateora.local`,
      password = "Attendance123!";
    const user = ok(
      await write("/api/staff", {
        name: "Synthetic worker",
        email,
        password,
        role: "cashier",
        outletIds: [outletId],
        permissions: {},
        createEmployee: false,
        ...values,
      }),
    ).user;
    return { user, session: await login(email, password) };
  };
  const employee = async (values = {}) =>
    ok(
      await write("/api/team/employees", {
        name: "Synthetic employee",
        department: "Kitchen",
        jobTitle: "Chef",
        monthlySalaryPaise: 4567890,
        active: true,
        ...values,
      }),
    ).employee;
  const link = (employeeId, userId, session = owner) =>
    write(`/api/team/employees/${employeeId}`, { userId }, session, "PATCH");
  const clock = (
    action,
    session,
    values = {},
    path = "/api/team/me/attendance",
  ) => write(path, { action, ...values }, session);
  return {
    app,
    owner,
    outletId,
    otherOutletId,
    get,
    write,
    staff,
    employee,
    link,
    clock,
    login,
  };
}

async function salesFixture(t, dbPath=':memory:') {
  const f=await fixture(t,dbPath);
  const menu=ok(await f.get('/api/bootstrap')).menu.find(item=>item.available);
  f.order=async(session=f.owner,values={})=>ok(await f.write('/api/orders',{orderType:'takeaway',tableId:null,customerName:'Activity test',notes:'',items:[{menuItemId:menu.id,quantity:1,notes:''}],...values},session)).order;
  f.pay=async(order,session=f.owner,values={})=>ok(await f.write('/api/orders/'+order.id+'/pay',{method:'cash',...values},session)).order;
  f.activity=async(session=f.owner,params={})=>ok(await f.get('/api/staff-activity',session,{from:day(0),to:day(0),...params}));
  return f;
}

test('creator and collector are immutable authenticated snapshots, and retries never add sales or payment credit', async t => {
  const f=await salesFixture(t), creator=await f.staff({name:'Original cashier'}), collector=await f.staff({name:'Payment cashier'});
  const commandId=randomUUID();
  const order=await f.order(creator.session,{commandId,createdBy:{id:f.owner.user.id,name:'Forged',role:'owner'}});
  assert.deepEqual(order.createdBy,{id:creator.user.id,name:'Original cashier',role:'cashier'});
  assert.equal(order.settledBy,null);
  const retried=await f.order(creator.session,{commandId,createdBy:{id:f.owner.user.id,name:'Forged',role:'owner'}});
  assert.equal(retried.id,order.id);
  const paymentCommand=randomUUID();
  const paid=await f.pay(order,collector.session,{commandId:paymentCommand,settledBy:{id:creator.user.id,name:'Forged',role:'cashier'}});
  assert.deepEqual(paid.settledBy,{id:collector.user.id,name:'Payment cashier',role:'cashier'});
  assert.equal((await f.pay(order,collector.session,{commandId:paymentCommand,settledBy:{id:creator.user.id,name:'Forged',role:'cashier'}})).id,order.id);
  ok(await f.write(`/api/staff/${creator.user.id}`,{name:'Renamed manager',role:'manager'},f.owner,'PATCH'));
  ok(await f.write(`/api/staff/${collector.user.id}`,{name:'Deactivated cashier',active:false},f.owner,'PATCH'));
  const historical=ok(await f.get('/api/bootstrap')).orders.find(row=>row.id===order.id);
  assert.deepEqual(historical.createdBy,order.createdBy);
  assert.deepEqual(historical.settledBy,paid.settledBy);
  const report=await f.activity(), a=report.cashiers.find(row=>row.userId===creator.user.id), b=report.cashiers.find(row=>row.userId===collector.user.id);
  assert.equal(a.name,'Original cashier');
  assert.equal(a.completedOrders,1);
  assert.equal(a.paymentsRecorded,0);
  assert.equal(a.netSalesPaise,paid.subtotalPaise-paid.discountPaise);
  assert.equal(b.completedOrders,0);
  assert.equal(b.paymentsRecorded,1);
  assert.equal(b.collectedPaise,paid.totalPaise);
});

test('ranking credits the POS creator, excludes unpaid/cancelled/merged sources and keeps five cashiers visible with competition ties', async t => {
  const f=await salesFixture(t), cashiers=[];
  for(let index=0;index<5;index++)cashiers.push(await f.staff({name:`Cashier ${index+1}`}));
  const [a,b,c,d,e]=cashiers;
  for(let index=0;index<2;index++)await f.pay(await f.order(a.session),a.session);
  for(const person of [b,c])await f.pay(await f.order(person.session),person.session);
  const open=await f.order(d.session), cancelled=await f.order(e.session);
  ok(await f.write(`/api/orders/${cancelled.id}/cancel`,{reason:'Test cancellation'}));
  const source=await f.order(d.session),target=await f.order(a.session);
  const merged=ok(await f.write(`/api/orders/${target.id}/merge`,{sourceOrderId:source.id})).order;
  await f.pay(merged,b.session);
  const report=await f.activity(), row=id=>report.cashiers.find(person=>person.userId===id);
  assert.equal(row(a.user.id).completedOrders,3);
  assert.equal(row(b.user.id).rank,2);
  assert.equal(row(c.user.id).rank,2);
  assert.equal(row(d.user.id).rank,null);
  assert.equal(row(d.user.id).openOrders,1);
  assert.equal(row(d.user.id).mergedOrders,1);
  assert.equal(row(d.user.id).cancelledOrders,0);
  assert.equal(row(e.user.id).cancelledOrders,1);
  assert.equal(row(e.user.id).netSalesPaise,0);
  assert.equal(report.cashiers.filter(person=>cashiers.some(cashier=>cashier.user.id===person.userId)).length,5);
  assert.deepEqual(merged.createdBy,target.createdBy);
  const snapshot=JSON.parse(f.app.db.prepare('SELECT snapshot_json FROM merged_order_snapshots WHERE source_order_id=?').get(source.id).snapshot_json);
  assert.deepEqual(snapshot.createdBy,source.createdBy);
});

test('paidAt determines completed sales in inclusive India dates while creation metrics stay in their own period', async t => {
  const f=await salesFixture(t), cashier=await f.staff(), order=await f.order(cashier.session);
  await f.pay(order,cashier.session);
  f.app.db.prepare('UPDATE orders SET created_at=?,paid_at=? WHERE id=?').run('2026-11-30T18:29:59.000Z','2026-11-30T18:30:00.000Z',order.id);
  const november=await f.activity(f.owner,{from:'2026-11-30',to:'2026-11-30'}), december=await f.activity(f.owner,{from:'2026-12-01',to:'2026-12-01'});
  const before=november.cashiers.find(row=>row.userId===cashier.user.id),after=december.cashiers.find(row=>row.userId===cashier.user.id);
  assert.equal(before.ordersTaken,1);
  assert.equal(before.completedOrders,0);
  assert.equal(after.ordersTaken,0);
  assert.equal(after.completedOrders,1);
  assert.equal(after.paymentsRecorded,1);
});

test('split payments count one settled bill and net sales exclude tax and round-off', async t => {
  const f=await salesFixture(t),cashier=await f.staff(),order=await f.order(cashier.session);
  const discount=ok(await f.write(`/api/orders/${order.id}/discount`,{type:'fixed',value:50,reason:'Small promotion'})).order;
  const rounded=ok(await f.write(`/api/orders/${order.id}/roundoff`,{mode:'nearest'})).order;
  const paid=await f.pay(rounded,cashier.session,{payments:[{method:'cash',amountPaise:1},{method:'upi',amountPaise:rounded.totalPaise-1}]});
  const row=(await f.activity()).cashiers.find(row=>row.userId===cashier.user.id);
  assert.equal(row.paymentsRecorded,1);
  assert.equal(row.collectedPaise,paid.totalPaise);
  assert.equal(row.netSalesPaise,discount.subtotalPaise-discount.discountPaise);
});

test('simulated and accepted delivery work keeps actor snapshots but is excluded from competitive cashier totals', async t => {
  const f=await salesFixture(t),cashier=await f.staff({permissions:{integrations:{read:true,write:true}}});
  const direct=ok(await f.write('/api/integrations/simulate',{},cashier.session)).order;
  assert.equal(direct.attribution.creationKind,'simulation');
  assert.equal(direct.createdBy.id,cashier.user.id);
  await f.pay(direct,cashier.session);
  const incoming=ok(await f.write('/api/delivery/simulate',{provider:'website'},cashier.session)).deliveryOrder;
  const accepted=ok(await f.write(`/api/delivery/${incoming.id}/status`,{status:'accepted'},cashier.session)).order;
  assert.equal(accepted.attribution.creationKind,'acceptor');
  assert.equal(accepted.createdBy.id,cashier.user.id);
  await f.pay(accepted,cashier.session);
  const report=await f.activity(),row=report.cashiers.find(row=>row.userId===cashier.user.id),staff=report.staff.find(row=>row.userId===cashier.user.id);
  assert.equal(row.completedOrders,0);
  assert.equal(row.netSalesPaise,0);
  assert.equal(row.collectedPaise,0);
  assert.equal(staff.ordersAccepted,1);
});

test('kitchen batch transitions and serving credit only the first actual state changes despite repeats and new command keys', async t => {
  const f=await salesFixture(t),chef=await f.staff({role:'chef'}),order=await f.order(),ticket=order.kitchenTickets[0];
  const start=randomUUID();
  ok(await f.write(`/api/kitchen/${ticket.id}`,{status:'preparing',commandId:start},chef.session));
  ok(await f.write(`/api/kitchen/${ticket.id}`,{status:'preparing',commandId:start},chef.session));
  ok(await f.write(`/api/kitchen/${ticket.id}`,{status:'preparing'},chef.session));
  ok(await f.write(`/api/orders/${order.id}/kitchen`,{status:'ready'},chef.session));
  ok(await f.write(`/api/orders/${order.id}/kitchen`,{status:'ready'},chef.session));
  ok(await f.write(`/api/kitchen/${ticket.id}/serve`,{},chef.session));
  ok(await f.write(`/api/kitchen/${ticket.id}/serve`,{},chef.session));
  const row=(await f.activity()).staff.find(row=>row.userId===chef.user.id);
  assert.equal(row.kitchenStarted,1);
  assert.equal(row.kitchenReady,1);
  assert.equal(row.kitchenServed,1);
  assert.ok(row.lastActivityAt);
});

test('activity report requires supervisor reports permission and authorized outlet scopes including all', async t => {
  const f=await salesFixture(t),cashier=await f.staff(),manager=await f.staff({role:'manager'}),blocked=await f.staff({role:'manager',permissions:{reports:{read:false,write:false}}});
  await f.pay(await f.order(cashier.session),cashier.session);
  denied(await f.get('/api/staff-activity',cashier.session),403);
  denied(await f.get('/api/staff-activity',blocked.session),403);
  denied(await f.get('/api/staff-activity',manager.session,{outletId:f.otherOutletId}),403);
  const restricted=await f.activity(manager.session,{outletId:'all'});
  assert.deepEqual(restricted.outlets.map(row=>row.id),[f.outletId]);
  const all=await f.activity(f.owner,{outletId:'all'});
  assert.equal(all.outlets.length,2);
  denied(await f.get('/api/staff-activity',f.owner,{from:'2026-02-30',to:day(0)}),400);
  denied(await f.get('/api/staff-activity',f.owner,{from:'2026-12-02',to:'2026-12-01'}),400);
  denied(await f.get('/api/staff-activity',f.owner,{from:'2020-01-01',to:'2026-12-01'}),400);
});

test('attendance clips the report window, subtracts recorded breaks and deduplicates simultaneous outlet intervals', async t => {
  const f=await salesFixture(t),worker=await f.staff({role:'staff',outletIds:[f.outletId,f.otherOutletId]});
  const first=await f.employee({userId:worker.user.id}),second=await f.employee({userId:worker.user.id,outletId:f.otherOutletId});
  const add=(employee,outlet,inAt,outAt,breaks)=>{
    f.app.db.prepare('INSERT INTO attendance VALUES (?,?,?,?,?,?,?,?,?)').run(randomUUID(),outlet,employee.id,'2026-11-30',inAt,outAt,breaks,null,'completed');
    f.app.db.prepare('INSERT OR IGNORE INTO employee_login_history VALUES (?,?,?,?)').run(outlet,worker.user.id,employee.id,inAt);
  };
  add(first,f.outletId,'2026-11-30T16:30:00.000Z','2026-11-30T20:30:00.000Z',60);
  add(second,f.otherOutletId,'2026-11-30T18:30:00.000Z','2026-11-30T20:30:00.000Z',30);
  const one=await f.activity(f.owner,{from:'2026-12-01',to:'2026-12-01'}),all=await f.activity(f.owner,{outletId:'all',from:'2026-12-01',to:'2026-12-01'});
  assert.equal(one.staff.find(row=>row.userId===worker.user.id).attendanceMinutes,90);
  assert.equal(all.staff.find(row=>row.userId===worker.user.id).attendanceMinutes,90);
  assert.match(all.attendancePolicy,/prorated.*overlapping/i);
});

test('generic staff defaults provide self-attendance and explicit permission denials remain effective', async t => {
  const f=await salesFixture(t),worker=await f.staff({role:'staff'}),deniedAttendance=await f.staff({role:'staff',permissions:{attendance:{read:false,write:false}}});
  const own=await f.employee({userId:worker.user.id});
  assert.equal(worker.user.permissions.attendance.write,true);
  assert.equal(worker.user.permissions.tasks.write,false);
  assert.equal(worker.user.permissions.billing.read,false);
  assert.equal(worker.user.permissions.kitchen.write,false);
  assert.equal(ok(await f.get('/api/team',worker.session)).self.employee.id,own.id);
  ok(await f.clock('in',worker.session));
  denied(await f.write('/api/team/employees',{name:'No admin',department:'Service',jobTitle:'Cleaner'},worker.session),403);
  denied(await f.get('/api/team',deniedAttendance.session),403);
});

test('every individual role has default self-attendance while an explicit permission denial remains authoritative', async t => {
  const f=await salesFixture(t);
  assert.equal(f.owner.user.permissions.attendance.read,true);
  assert.equal(f.owner.user.permissions.attendance.write,true);
  for(const role of ['manager','cashier','waiter','chef','staff']){
    const account=await f.staff({role});
    assert.equal(account.user.permissions.attendance.read,true,role);
    assert.equal(account.user.permissions.attendance.write,true,role);
  }
  const chef=await f.staff({role:'chef',permissions:{attendance:{read:false,write:false}}});
  assert.equal(chef.user.permissions.attendance.read,false);
  denied(await f.get('/api/team',chef.session),403);
});

test('task completion records the acting staff member once, including retries and reopening a completed task', async t => {
  const f=await salesFixture(t),worker=await f.staff({role:'staff',permissions:{tasks:{read:true,write:true}}});
  const employee=await f.employee({userId:worker.user.id});
  const task=ok(await f.write('/api/tasks',{title:'Clean preparation area',department:'Kitchen',description:'Recorded work',kind:'task',status:'assigned',assigneeId:employee.id})).task;
  ok(await f.write(`/api/tasks/${task.id}`,{status:'in_progress'},worker.session,'PATCH'));
  ok(await f.write(`/api/tasks/${task.id}`,{status:'done'},worker.session,'PATCH'));
  ok(await f.write(`/api/tasks/${task.id}`,{status:'done'},worker.session,'PATCH'));
  ok(await f.write(`/api/tasks/${task.id}`,{status:'in_progress'},f.owner,'PATCH'));
  ok(await f.write(`/api/tasks/${task.id}`,{status:'done'},worker.session,'PATCH'));
  const row=(await f.activity()).staff.find(row=>row.userId===worker.user.id);
  assert.equal(row.tasksCompleted,1);
  assert.equal(row.kitchenReady,0);
});

test('report period marks partial past months and multi-month selections honestly', async t => {
  const f=await salesFixture(t);
  assert.equal((await f.activity(f.owner,{from:'2026-09-01',to:'2026-09-30'})).period.partialMonth,false);
  assert.equal((await f.activity(f.owner,{from:'2026-09-02',to:'2026-09-30'})).period.partialMonth,true);
  assert.equal((await f.activity(f.owner,{from:'2026-09-01',to:'2026-09-29'})).period.partialMonth,true);
  assert.equal((await f.activity(f.owner,{from:'2026-09-01',to:'2026-10-31'})).period.partialMonth,true);
});

test('staff role migration preserves existing logins, explicit permission denials, employee links, attendance and actor snapshots', async t => {
  const directory=await mkdtemp(join(tmpdir(),'plateora-staff-role-migration-'));
  let f,reopened;
  t.after(async()=>{await f?.app.close();await reopened?.app.close();await rm(directory,{recursive:true,force:true});});
  const dbPath=join(directory,'roles.sqlite');f=await salesFixture(t,dbPath);
  const chef=await f.staff({role:'chef',permissions:{attendance:{read:false,write:false}}}),employee=await f.employee({userId:chef.user.id}),cashier=await f.staff();
  ok(await f.clock('in',f.owner,{employeeId:employee.id},'/api/team/attendance'));
  ok(await f.clock('out',f.owner,{employeeId:employee.id},'/api/team/attendance'));
  const paid=await f.pay(await f.order(cashier.session),cashier.session);
  const sessions=f.app.db.prepare('SELECT id FROM sessions ORDER BY id').all().map(row=>row.id);
  f.app.db.exec(`PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE;
    CREATE TABLE users_legacy_v09(id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('owner','manager','cashier','waiter','chef')),active INTEGER NOT NULL DEFAULT 1,permissions_json TEXT NOT NULL DEFAULT '{}',business_id TEXT NOT NULL DEFAULT 'malar-business');
    INSERT INTO users_legacy_v09(id,name,email,password_hash,role,active,permissions_json,business_id) SELECT id,name,email,password_hash,role,active,permissions_json,business_id FROM users;
    DROP TABLE users; ALTER TABLE users_legacy_v09 RENAME TO users;
    COMMIT; PRAGMA foreign_keys=ON;`);
  await f.app.close();reopened=await salesFixture(t,dbPath);
  const session=await reopened.login(chef.user.email,'Attendance123!');
  assert.equal(session.user.permissions.attendance.read,false);
  assert.equal(reopened.app.db.prepare('SELECT employee_id FROM employee_logins WHERE user_id=?').get(chef.user.id).employee_id,employee.id);
  assert.equal(reopened.app.db.prepare('SELECT COUNT(*) AS n FROM employee_login_history WHERE user_id=?').get(chef.user.id).n,1);
  assert.equal(reopened.app.db.prepare('SELECT COUNT(*) AS n FROM attendance WHERE employee_id=?').get(employee.id).n,1);
  assert.deepEqual(ok(await reopened.get('/api/bootstrap')).orders.find(row=>row.id===paid.id).createdBy,paid.createdBy);
  for(const id of sessions)assert.ok(reopened.app.db.prepare('SELECT id FROM sessions WHERE id=?').get(id));
  const generic=await reopened.staff({role:'staff'});assert.equal(generic.user.role,'staff');
  assert.equal(reopened.app.db.prepare('PRAGMA foreign_key_check').all().length,0);
});

test('legacy attribution recovers only unambiguous audit IDs without guessing old names or cashier roles', async t => {
  const directory=await mkdtemp(join(tmpdir(),'plateora-legacy-attribution-'));
  let f,reopened;
  t.after(async()=>{await f?.app.close();await reopened?.app.close();await rm(directory,{recursive:true,force:true});});
  const dbPath=join(directory,'actors.sqlite');f=await salesFixture(t,dbPath);
  const first=await f.staff({name:'Legacy cashier'}),second=await f.staff({name:'Other cashier'});
  const known=await f.pay(await f.order(first.session),second.session),ambiguous=await f.pay(await f.order(first.session),second.session);
  f.app.db.prepare('DELETE FROM order_actor_snapshots WHERE order_id IN (?,?)').run(known.id,ambiguous.id);
  f.app.db.prepare('DELETE FROM staff_activity_events WHERE entity_id IN (?,?)').run(known.id,ambiguous.id);
  f.app.db.prepare('INSERT INTO audit_log(user_id,outlet_id,action,record_id,created_at) VALUES (?,?,?,?,?)').run(second.user.id,f.outletId,'order.created',ambiguous.id,new Date().toISOString());
  ok(await f.write(`/api/staff/${first.user.id}`,{name:'Renamed after historical bill',role:'manager'},f.owner,'PATCH'));
  await f.app.close();reopened=await salesFixture(t,dbPath);
  const rows=ok(await reopened.get('/api/bootstrap')).orders,a=rows.find(row=>row.id===known.id),b=rows.find(row=>row.id===ambiguous.id);
  assert.deepEqual(a.createdBy,{id:first.user.id,name:null,role:null});
  assert.deepEqual(a.settledBy,{id:second.user.id,name:null,role:null});
  assert.equal(a.attribution.createdSource,'audit');
  assert.equal(b.createdBy,null);
  assert.equal(b.attribution.createdSource,'unknown');
  const report=await reopened.activity();
  assert.equal(report.unattributedOrders,2);
  assert.equal(report.unattributedPayments,2);
  assert.equal(report.cashiers.reduce((sum,row)=>sum+row.completedOrders,0),0);
});
