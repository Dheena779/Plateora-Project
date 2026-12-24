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
        role: "chef",
        outletIds: [outletId],
        permissions: { attendance: { read: true, write: true } },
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

const setup = {mode: "new", department: "Service", jobTitle: "Cashier"};
const countRows = (f, table) => Number(f.app.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
const profiles = f => f.app.db.prepare("SELECT * FROM employee_logins ORDER BY outlet_id,user_id").all();
const ownEmployee = async (f, worker) => ok(await f.get("/api/team", worker.session)).self.employee;

test("attendance setup creates one linked profile per assigned outlet and duplicate submissions never duplicate employees", async t => {
  const f = await fixture(t), before = countRows(f,"employees"), commandId = randomUUID();
  const body = {name:"Five cashiers member", email:`${randomUUID()}@plateora.local`, password:"Attendance123!", role:"cashier", outletIds:[f.outletId,f.otherOutletId,f.outletId], employeeSetup:setup};
  const user = ok(await f.write("/api/staff",{...body,commandId})).user;
  denied(await f.write("/api/staff",{...body,commandId}),409);
  assert.equal(countRows(f,"employees"),before+2);
  assert.equal(user.employeeLinks.length,2);
  assert.equal(new Set(user.employeeLinks.map(row=>row.employeeId)).size,2);
  const linked = profiles(f).filter(row=>row.user_id===user.id);
  assert.equal(linked.length,2);
  assert.deepEqual(new Set(linked.map(row=>row.outlet_id)),new Set([f.outletId,f.otherOutletId]));
  const worker = {user,session:await f.login(body.email,body.password)};
  for(const outletId of [f.outletId,f.otherOutletId]) {
    const team=ok(await f.get("/api/team",worker.session,{outletId}));
    assert.equal(team.self.employee.userId,user.id);
    assert.equal(team.self.employee.department,"Service");
    assert.equal(team.capabilities.clockSelf,true);
    assert.equal(team.capabilities.viewTeam,false);
    assert.ok(!JSON.stringify(team).includes("monthlySalaryPaise"));
  }
});

test("adding setup to an existing login preserves its explicit employee link and attendance while adding only a missing outlet", async t => {
  const f = await fixture(t), worker = await f.staff({role:"cashier",outletIds:[f.outletId,f.otherOutletId]});
  const explicit = await f.employee({name:"Different employee display name",userId:worker.user.id});
  const entered=ok(await f.clock("in",worker.session)).attendance;
  ok(await f.clock("out",worker.session));
  const before = countRows(f,"employees"), historyBefore = f.app.db.prepare("SELECT * FROM employee_login_history WHERE user_id=? AND outlet_id=?").get(worker.user.id,f.outletId);
  const updated=ok(await f.write(`/api/staff/${worker.user.id}`,{employeeSetup:setup},f.owner,"PATCH")).user;
  assert.equal(updated.employeeLinks.length,2);
  assert.equal(countRows(f,"employees"),before+1);
  assert.equal(updated.employeeLinks.find(row=>row.outletId===f.outletId).employeeId,explicit.id);
  const saved=f.app.db.prepare("SELECT * FROM employees WHERE id=?").get(explicit.id);
  assert.equal(saved.name,"Different employee display name");
  assert.equal(saved.monthly_salary_paise,4567890);
  assert.deepEqual(f.app.db.prepare("SELECT * FROM employee_login_history WHERE user_id=? AND outlet_id=?").get(worker.user.id,f.outletId),historyBefore);
  assert.equal(f.app.db.prepare("SELECT employee_id FROM attendance WHERE id=?").get(entered.id).employee_id,explicit.id);
  const again=ok(await f.write(`/api/staff/${worker.user.id}`,{employeeSetup:setup},f.owner,"PATCH")).user;
  assert.deepEqual(again.employeeLinks,updated.employeeLinks);
  assert.equal(countRows(f,"employees"),before+1);
});

test("duplicate display names create distinct login profiles and never claim a same-name manual employee", async t => {
  const f=await fixture(t), manual=await f.employee({name:"Common name"});
  const one=await f.staff({name:"Common name",role:"cashier",employeeSetup:setup});
  const two=await f.staff({name:"Common name",role:"cashier",employeeSetup:setup});
  const a=await ownEmployee(f,one), b=await ownEmployee(f,two);
  assert.notEqual(one.user.id,two.user.id); assert.notEqual(a.id,b.id);
  assert.notEqual(a.id,manual.id); assert.notEqual(b.id,manual.id);
  assert.equal(a.userId,one.user.id); assert.equal(b.userId,two.user.id);
  assert.equal(f.app.db.prepare("SELECT COUNT(*) AS n FROM employee_logins WHERE employee_id=?").get(manual.id).n,0);
});

test("omitting attendance setup keeps legacy logins unlinked and never creates profiles through reads or clock attempts", async t => {
  const f=await fixture(t), before=countRows(f,"employees"), worker=await f.staff({name:"Existing account"});
  const team=ok(await f.get("/api/team",worker.session));
  assert.equal(team.self.employee,null); assert.equal(team.capabilities.clockSelf,false);
  assert.deepEqual(worker.user.employeeLinks,[]);
  denied(await f.clock("in",worker.session),409);
  assert.equal(countRows(f,"employees"),before);
});

test("invalid or inactive attendance setup rolls back the account, assignments and any profile writes atomically", async t => {
  const f=await fixture(t), before=Object.fromEntries(["users","user_outlets","employees","employee_logins"].map(table=>[table,countRows(f,table)]));
  for(const values of [
    {active:false,employeeSetup:setup},
    {employeeSetup:{...setup,mode:"guess"}},
    {employeeSetup:{...setup,department:""}},
    {employeeSetup:null},
  ]) {
    const email=`${randomUUID()}@plateora.local`;
    denied(await f.write("/api/staff",{name:"Must roll back",email,password:"Attendance123!",role:"cashier",outletIds:[f.outletId,f.otherOutletId],...values}),400);
    assert.equal(f.app.db.prepare("SELECT id FROM users WHERE email=?").get(email),undefined);
    for(const [table,expected] of Object.entries(before)) assert.equal(countRows(f,table),expected,`${table} must roll back`);
  }
});

test("every operational role has default own attendance while employee administration and another employee's punches stay denied", async t => {
  const f=await fixture(t), other=await f.employee({name:"Private payroll"});
  for(const role of ["cashier","waiter","chef","staff"]) {
    const worker=await f.staff({role,permissions:{},employeeSetup:{...setup,jobTitle:role}});
    assert.deepEqual(worker.user.permissions.attendance,{read:true,write:true});
    const employee=await ownEmployee(f,worker);
    assert.equal(employee.userId,worker.user.id);
    assert.ok(!("monthlySalaryPaise" in employee));
    const team=ok(await f.get("/api/team",worker.session));
    assert.equal(team.employees.length,1); assert.equal(team.employees[0].id,employee.id);
    assert.equal(team.capabilities.manageTeam,false);
    denied(await f.write("/api/team/employees",{name:"Forbidden hire",department:"Service",jobTitle:"Helper"},worker.session),403);
    denied(await f.write(`/api/team/employees/${other.id}`,{name:"Forbidden edit"},worker.session,"PATCH"),403);
    denied(await f.write("/api/team/attendance",{action:"in",employeeId:other.id},worker.session),403);
    denied(await f.get("/api/staff",worker.session),403);
    const punch=ok(await f.clock("in",worker.session)).attendance;
    assert.equal(punch.employeeId,employee.id);
    ok(await f.clock("out",worker.session));
  }
  assert.equal(f.app.db.prepare("SELECT COUNT(*) AS n FROM attendance WHERE employee_id=?").get(other.id).n,0);
});

test("explicit attendance read-only or denied rights remain authoritative over role defaults and setup", async t => {
  const f=await fixture(t);
  const viewer=await f.staff({role:"staff",permissions:{attendance:{read:true,write:false}},employeeSetup:setup});
  assert.equal(ok(await f.get("/api/team",viewer.session)).self.employee.userId,viewer.user.id);
  denied(await f.clock("in",viewer.session),403);
  const blocked=await f.staff({role:"cashier",permissions:{attendance:{read:false,write:false}},employeeSetup:setup});
  denied(await f.get("/api/team",blocked.session),403);
  denied(await f.clock("in",blocked.session),403);
  assert.equal(countRows(f,"attendance"),0);
});

test("general staff role defaults to self-attendance and requires an explicit grant for tasks", async t => {
  const f=await fixture(t), worker=await f.staff({role:"staff",permissions:{},employeeSetup:setup});
  assert.deepEqual(worker.user.permissions.attendance,{read:true,write:true});
  for(const module of ["tasks","billing","kitchen","inventory","purchases","reports","staff"]) assert.deepEqual(worker.user.permissions[module],{read:false,write:false});
  denied(await f.get("/api/tasks",worker.session),403);
  for(const path of ["/api/orders","/api/kitchen/blocked/status","/api/inventory","/api/purchases","/api/analytics","/api/staff-activity"]) denied(await f.get(path,worker.session),403);
  const boot=ok(await f.get("/api/bootstrap",worker.session));
  assert.deepEqual(boot.orders,[]); assert.deepEqual(boot.kitchenTickets,[]);
});

test("staff task lists and progress are limited to their own explicit employee assignment", async t => {
  const f=await fixture(t), one=await f.staff({role:"chef",permissions:{},employeeSetup:setup}), two=await f.staff({role:"staff",permissions:{},employeeSetup:setup});
  const employee=await ownEmployee(f,one), other=await ownEmployee(f,two);
  const create=(title,assigneeId)=>f.write("/api/tasks",{title,kind:"task",department:"Kitchen",assigneeId});
  const task=ok(await create("Prepare my station",employee.id)).task, foreign=ok(await create("Other confidential task",other.id)).task;
  ok(await create("Unassigned supervisor task",null));
  const own=ok(await f.get("/api/tasks",one.session));
  assert.deepEqual(own.tasks.map(row=>row.id),[task.id]);
  assert.deepEqual(own.employees.map(row=>row.id),[employee.id]);
  assert.equal(own.capabilities.manageTasks,false);
  assert.equal(own.capabilities.workOwnTasks,true);
  assert.ok(!JSON.stringify(own).includes(foreign.id));
  assert.ok(!JSON.stringify(own).includes("monthlySalaryPaise"));
  denied(await f.write("/api/tasks",{title:"I assign work",assigneeId:employee.id},one.session),403);
  denied(await f.write(`/api/tasks/${foreign.id}`,{status:"in_progress"},one.session,"PATCH"),403);
  denied(await f.write(`/api/tasks/${task.id}`,{status:"done"},one.session,"PATCH"),409);
  for(const edit of [{title:"Changed"},{assigneeId:other.id},{department:"Management"},{description:"Changed"},{dueAt:null}]) denied(await f.write(`/api/tasks/${task.id}`,edit,one.session,"PATCH"),403);
  assert.equal(ok(await f.write(`/api/tasks/${task.id}`,{status:"in_progress"},one.session,"PATCH")).task.status,"in_progress");
  assert.equal(ok(await f.write(`/api/tasks/${task.id}`,{status:"done"},one.session,"PATCH")).task.status,"done");
  denied(await f.write(`/api/tasks/${task.id}`,{status:"assigned"},one.session,"PATCH"),409);
  denied(await f.write(`/api/tasks/${task.id}`,{status:"verified"},one.session,"PATCH"),403);
  assert.equal(ok(await f.write(`/api/tasks/${task.id}`,{status:"verified"},f.owner,"PATCH")).task.status,"verified");
  const events=f.app.db.prepare("SELECT * FROM staff_activity_events WHERE action='task.completed' AND entity_id=?").all(task.id);
  assert.equal(events.length,1); assert.equal(events[0].user_id,one.user.id);
});

test("an unlinked login sees no assigned tasks and cannot claim a task through an employee or assignee payload", async t => {
  const f=await fixture(t), worker=await f.staff({role:"chef",permissions:{}}), employee=await f.employee({name:worker.user.name});
  const task=ok(await f.write("/api/tasks",{title:"Manual employee assignment",assigneeId:employee.id,department:"Kitchen"})).task;
  const own=ok(await f.get("/api/tasks",worker.session));
  assert.deepEqual(own.tasks,[]); assert.deepEqual(own.employees,[]);
  assert.equal(own.capabilities.workOwnTasks,false);
  denied(await f.write(`/api/tasks/${task.id}`,{status:"in_progress",employeeId:employee.id},worker.session,"PATCH"),403);
  denied(await f.write(`/api/tasks/${task.id}`,{status:"in_progress",assigneeId:employee.id},worker.session,"PATCH"),403);
  assert.equal(f.app.db.prepare("SELECT status FROM tasks WHERE id=?").get(task.id).status,"assigned");
});

