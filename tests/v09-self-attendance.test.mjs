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

test("unlinked staff see no other attendance, salary or login accounts, cannot manage profiles, and GET never creates a profile", async (t) => {
  const f = await fixture(t),
    chef = await f.staff({ name: "Same visible name" });
  await f.employee({ name: "Same visible name" });
  await f.employee({ name: "Private payroll marker" });
  const before = f.app.db
    .prepare("SELECT COUNT(*) AS n FROM employees")
    .get().n;
  const team = ok(await f.get("/api/team", chef.session));
  assert.deepEqual(team.employees, []);
  assert.deepEqual(team.attendance, []);
  assert.deepEqual(team.leaves, []);
  assert.deepEqual(team.capabilities, {
    manageTeam: false,
    viewTeam: false,
    clockSelf: false,
    linkLogins: false,
    locationRequired: false,
  });
  assert.equal(team.self.userId, chef.user.id);
  assert.equal(team.self.employee, null);
  assert.equal(team.self.attendance, null);
  assert.equal(team.self.todayAttendance, null);
  assert.equal(team.self.openAttendance, null);
  assert.ok(!("loginAccounts" in team));
  assert.ok(!JSON.stringify(team).includes("monthlySalaryPaise"));
  assert.ok(!JSON.stringify(team).includes("Private payroll marker"));
  const unlinked = await f.clock("in", chef.session);
  denied(unlinked, 409);
  assert.match(unlinked.body.error, /owner.*link/i);
  denied(
    await f.write(
      "/api/team/employees",
      { name: "Forged profile", department: "Kitchen", jobTitle: "Chef" },
      chef.session,
    ),
    403,
  );
  denied(
    await f.write(
      "/api/team/shifts",
      { name: "Forged shift", startTime: "09:00", endTime: "18:00" },
      chef.session,
    ),
    403,
  );
  assert.equal(
    f.app.db.prepare("SELECT COUNT(*) AS n FROM employees").get().n,
    before,
  );
  assert.equal(
    f.app.db.prepare("SELECT COUNT(*) AS n FROM attendance").get().n,
    0,
  );
});

test("owner explicitly binds an account and linked staff receive only their own employee and selected-date records", async (t) => {
  const f = await fixture(t),
    chef = await f.staff(),
    own = await f.employee({ userId: chef.user.id });
  const other = await f.employee({ name: "Other private staff" });
  ok(
    await f.clock(
      "in",
      f.owner,
      { employeeId: other.id },
      "/api/team/attendance",
    ),
  );
  assert.equal(own.userId, chef.user.id);
  const team = ok(await f.get("/api/team", chef.session));
  assert.deepEqual(
    team.employees.map((employee) => employee.id),
    [own.id],
  );
  assert.equal(team.self.employee.id, own.id);
  assert.equal(team.self.employee.userId, chef.user.id);
  assert.ok(!("monthlySalaryPaise" in team.self.employee));
  assert.ok(!("monthlySalaryPaise" in team.summary));
  assert.ok(!JSON.stringify(team).includes(other.id));
  assert.equal(team.capabilities.clockSelf, true);
  const ownerTeam = ok(await f.get("/api/team"));
  assert.equal(ownerTeam.capabilities.manageTeam, true);
  assert.equal(ownerTeam.capabilities.linkLogins, true);
  assert.equal(
    ownerTeam.loginAccounts.find((account) => account.id === chef.user.id)
      .employeeId,
    own.id,
  );
  assert.equal(
    ownerTeam.employees.find((employee) => employee.id === own.id)
      .monthlySalaryPaise,
    4567890,
  );
});

test("self clocking uses server identity, deduplicates retries, preserves break chronology and cannot target others", async (t) => {
  const f = await fixture(t),
    chef = await f.staff(),
    own = await f.employee({ userId: chef.user.id }),
    other = await f.employee();
  const commandId = randomUUID();
  denied(await f.clock("out", chef.session), 409);
  const entered = ok(
    await f.clock("in", chef.session, { commandId }),
  ).attendance;
  assert.equal(entered.employeeId, own.id);
  assert.equal(entered.date, day(0));
  assert.equal(
    ok(await f.clock("in", chef.session, { commandId })).attendance.id,
    entered.id,
  );
  denied(await f.clock("out", chef.session, { commandId }), 409);
  denied(await f.clock("in", chef.session), 409);
  for (const field of ["employeeId", "staffId", "userId"])
    denied(await f.clock("out", chef.session, { [field]: other.id }), 400);
  denied(
    await f.clock(
      "out",
      chef.session,
      { employeeId: other.id },
      "/api/team/attendance",
    ),
    403,
  );
  ok(await f.clock("break-start", chef.session));
  denied(await f.clock("out", chef.session), 409);
  denied(await f.clock("break-start", chef.session), 409);
  ok(await f.clock("break-end", chef.session));
  const ended = ok(await f.clock("out", chef.session)).attendance;
  assert.equal(ended.id, entered.id);
  assert.equal(ended.status, "completed");
  assert.ok(ended.clockOut);
  assert.equal(
    f.app.db.prepare("SELECT COUNT(*) AS n FROM attendance").get().n,
    1,
  );
});

test("legacy staff attendance is own-only while managers retain manual clocks and team management but cannot link accounts", async (t) => {
  const f = await fixture(t),
    chef = await f.staff(),
    manager = await f.staff({ role: "manager", permissions: {} });
  const own = await f.employee({ userId: chef.user.id }),
    other = await f.employee();
  denied(
    await f.write(
      `/api/team/employees/${own.id}`,
      { name: "Forged rename" },
      chef.session,
      "PATCH",
    ),
    403,
  );
  ok(
    await f.clock(
      "in",
      chef.session,
      { employeeId: own.id },
      "/api/team/attendance",
    ),
  );
  denied(
    await f.clock(
      "in",
      chef.session,
      { employeeId: other.id },
      "/api/team/attendance",
    ),
    403,
  );
  ok(
    await f.clock(
      "in",
      manager.session,
      { employeeId: other.id },
      "/api/team/attendance",
    ),
  );
  ok(
    await f.write(
      "/api/team/employees",
      { name: "Managed staff", department: "Service", jobTitle: "Server" },
      manager.session,
    ),
  );
  ok(
    await f.write(
      "/api/team/shifts",
      { name: "Managed shift", startTime: "09:00", endTime: "18:00" },
      manager.session,
    ),
  );
  denied(await f.link(other.id, manager.user.id, manager.session), 403);
  const team = ok(await f.get("/api/team", manager.session));
  assert.equal(team.capabilities.viewTeam, true);
  assert.equal(team.capabilities.manageTeam, true);
  assert.ok(!("loginAccounts" in team));
  assert.equal(team.employees.length, 3);
});

test("owner link validation enforces explicit active same-business outlet membership and one profile per account/outlet", async (t) => {
  const f = await fixture(t),
    chef = await f.staff(),
    employee = await f.employee();
  ok(await f.link(employee.id, chef.user.id));
  const other = await f.employee();
  denied(await f.link(other.id, chef.user.id), 409);
  denied(await f.link(other.id, 123), 400);
  denied(await f.link(other.id, ""), 400);
  const foreignOutlet = await f.staff({ outletIds: [f.otherOutletId] });
  denied(await f.link(other.id, foreignOutlet.user.id), 400);
  const inactive = await f.staff();
  ok(
    await f.write(
      `/api/staff/${inactive.user.id}`,
      { active: false },
      f.owner,
      "PATCH",
    ),
  );
  denied(await f.link(other.id, inactive.user.id), 400);
  const stranger = await f.staff();
  f.app.db
    .prepare("UPDATE users SET business_id=? WHERE id=?")
    .run("other-business", stranger.user.id);
  denied(await f.link(other.id, stranger.user.id), 400);
  const count = f.app.db.prepare("SELECT COUNT(*) AS n FROM employees").get().n;
  denied(
    await f.write("/api/team/employees", {
      name: "No partial profile",
      department: "Kitchen",
      jobTitle: "Chef",
      userId: foreignOutlet.user.id,
    }),
    400,
  );
  assert.equal(
    f.app.db.prepare("SELECT COUNT(*) AS n FROM employees").get().n,
    count,
  );
});

test("open punches block unlink/deactivation and closed history cannot transfer through an unlink or command replay", async (t) => {
  const f = await fixture(t),
    chef = await f.staff(),
    otherLogin = await f.staff(),
    own = await f.employee({ userId: chef.user.id });
  const commandId = randomUUID();
  const entered = ok(
    await f.clock("in", chef.session, { commandId }),
  ).attendance;
  denied(await f.link(own.id, null), 409);
  denied(await f.link(own.id, otherLogin.user.id), 409);
  denied(
    await f.write(
      `/api/team/employees/${own.id}`,
      { active: false },
      f.owner,
      "PATCH",
    ),
    409,
  );
  ok(await f.clock("out", chef.session));
  ok(await f.link(own.id, null));
  denied(await f.clock("in", chef.session, { commandId }), 409);
  denied(await f.link(own.id, otherLogin.user.id), 409);
  const newProfile = await f.employee();
  denied(await f.link(newProfile.id, chef.user.id), 409);
  ok(await f.link(own.id, chef.user.id));
  assert.equal(
    ok(await f.get("/api/team", chef.session)).self.todayAttendance.id,
    entered.id,
  );
  assert.equal(
    f.app.db.prepare("SELECT COUNT(*) AS n FROM attendance").get().n,
    1,
  );
  ok(
    await f.write(
      `/api/team/employees/${own.id}`,
      { active: false },
      f.owner,
      "PATCH",
    ),
  );
  assert.equal(
    ok(await f.get("/api/team", chef.session)).capabilities.clockSelf,
    false,
  );
  denied(await f.clock("in", chef.session, { commandId }), 409);
  denied(
    await f.write(
      "/api/team/leaves",
      {
        employeeId: own.id,
        from: day(2),
        to: day(3),
        reason: "Inactive request",
      },
      chef.session,
    ),
    409,
  );
});

test("overnight open attendance stays independent of date selection and clock-out completes yesterday without creating today", async (t) => {
  const f = await fixture(t),
    chef = await f.staff(),
    own = await f.employee({ userId: chef.user.id });
  const id = randomUUID(),
    yesterday = day(-1),
    timestamp = new Date(Date.now() - 86400000).toISOString();
  f.app.db
    .prepare("INSERT INTO attendance VALUES (?,?,?,?,?,?,?,?,?)")
    .run(
      id,
      f.outletId,
      own.id,
      yesterday,
      timestamp,
      null,
      0,
      null,
      "present",
    );
  const historical = ok(
    await f.get("/api/team", chef.session, { date: day(-7) }),
  );
  assert.equal(historical.self.attendance, null);
  assert.equal(historical.self.todayAttendance, null);
  assert.equal(historical.self.openAttendance.id, id);
  assert.equal(historical.self.openAttendance.date, yesterday);
  assert.deepEqual(historical.attendance, []);
  const ended = ok(await f.clock("out", chef.session)).attendance;
  assert.equal(ended.id, id);
  assert.equal(ended.date, yesterday);
  assert.ok(ended.clockOut);
  assert.equal(
    ok(await f.get("/api/team", chef.session)).self.todayAttendance,
    null,
  );
  assert.equal(
    f.app.db.prepare("SELECT COUNT(*) AS n FROM attendance").get().n,
    1,
  );
});

test("staff leave requests are own-only, supervisors cannot review their own leave, and another supervisor can approve", async (t) => {
  const f = await fixture(t),
    chef = await f.staff(),
    manager = await f.staff({ role: "manager", permissions: {} });
  const own = await f.employee({ userId: chef.user.id }),
    management = await f.employee({ userId: manager.user.id }),
    other = await f.employee();
  const values = { from: day(2), to: day(3), reason: "Synthetic family leave" };
  denied(
    await f.write(
      "/api/team/leaves",
      { employeeId: other.id, ...values },
      chef.session,
    ),
    403,
  );
  const leave = ok(
    await f.write(
      "/api/team/leaves",
      { employeeId: own.id, ...values },
      chef.session,
    ),
  ).leave;
  denied(
    await f.write(
      `/api/team/leaves/${leave.id}`,
      { status: "approved" },
      chef.session,
      "PATCH",
    ),
    403,
  );
  ok(
    await f.write(
      `/api/team/leaves/${leave.id}`,
      { status: "approved" },
      manager.session,
      "PATCH",
    ),
  );
  const managersLeave = ok(
    await f.write(
      "/api/team/leaves",
      { employeeId: management.id, ...values },
      manager.session,
    ),
  ).leave;
  denied(
    await f.write(
      `/api/team/leaves/${managersLeave.id}`,
      { status: "approved" },
      manager.session,
      "PATCH",
    ),
    403,
  );
  ok(await f.link(management.id, null));
  denied(
    await f.write(
      `/api/team/leaves/${managersLeave.id}`,
      { status: "approved" },
      manager.session,
      "PATCH",
    ),
    403,
  );
  ok(
    await f.write(
      `/api/team/leaves/${managersLeave.id}`,
      { status: "approved" },
      f.owner,
      "PATCH",
    ),
  );
  const ownTeam = ok(await f.get("/api/team", chef.session));
  assert.deepEqual(
    ownTeam.leaves.map((row) => row.id),
    [leave.id],
  );
  assert.equal(
    ownTeam.summary.onLeave,
    0,
    "selected current day is before the leave",
  );
});

test("read-only staff can view self but cannot clock and task directory never contains payroll or login links", async (t) => {
  const f = await fixture(t),
    chef = await f.staff({
      permissions: { attendance: { read: true, write: false } },
    });
  const own = await f.employee({ userId: chef.user.id });
  const team = ok(await f.get("/api/team", chef.session));
  assert.equal(team.self.employee.id, own.id);
  assert.equal(team.capabilities.clockSelf, false);
  denied(await f.clock("in", chef.session), 403);
  const tasks = ok(await f.get("/api/tasks", chef.session));
  assert.deepEqual(
    Object.keys(tasks.employees[0]).sort(),
    ["id", "name", "department", "jobTitle", "active"].sort(),
  );
  assert.ok(!JSON.stringify(tasks).includes("monthlySalaryPaise"));
  assert.ok(!JSON.stringify(tasks.employees).includes(chef.user.id));
});

test("link migration preserves legacy employee rows and attendance, persists across restart, and does not infer a link from names", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "plateora-attendance-v09-"));
  let f, reopened;
  t.after(async () => {
    await f?.app.close();
    await reopened?.app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const dbPath = join(directory, "attendance.sqlite");
  f = await fixture(t, dbPath);
  const chef = await f.staff({ name: "Historical matching name" });
  const employeeId = randomUUID(),
    attendanceId = randomUUID();
  f.app.db
    .prepare("INSERT INTO employees VALUES (?,?,?,?,?,?,?)")
    .run(employeeId, f.outletId, chef.user.name, "Kitchen", "Chef", 9999900, 1);
  f.app.db
    .prepare("INSERT INTO attendance VALUES (?,?,?,?,?,?,?,?,?)")
    .run(
      attendanceId,
      f.outletId,
      employeeId,
      day(-1),
      new Date(Date.now() - 86400000).toISOString(),
      new Date(Date.now() - 82800000).toISOString(),
      0,
      null,
      "completed",
    );
  assert.equal(ok(await f.get("/api/team", chef.session)).self.employee, null);
  ok(await f.link(employeeId, chef.user.id));
  await f.app.close();
  reopened = await fixture(t, dbPath);
  const session = await reopened.login(chef.user.email, "Attendance123!");
  const team = ok(await reopened.get("/api/team", session, { date: day(-1) }));
  assert.equal(team.self.employee.id, employeeId);
  assert.equal(team.self.attendance.id, attendanceId);
  assert.equal(team.self.attendance.date, day(-1));
  assert.equal(
    reopened.app.db.prepare("PRAGMA foreign_key_check").all().length,
    0,
  );
});

test("typed half-day leave and bulk corrections respect working schedules, privacy and approval", async t => {
  const f=await fixture(t), worker=await f.staff(), other=await f.staff();
  const employee=await f.employee();
  ok(await f.link(employee.id,worker.user.id));
  const another=await f.employee({name:"Another employee"});
  ok(await f.link(another.id,other.user.id));
  const schedule={effectiveFrom:day(-10),startTime:"09:00",endTime:"17:00",days:[0,1,2,3,4,5,6]};
  denied(await f.write("/api/team/schedule",schedule,worker.session),403);
  ok(await f.write("/api/team/schedule",schedule));
  const request={employeeId:employee.id,from:day(2),to:day(2),type:"sick",portion:"first-half",reason:"Appointment"};
  const leave=ok(await f.write("/api/team/leaves",request,worker.session)).leave;
  assert.equal(leave.units,0.5);
  assert.equal(leave.type,"sick");
  denied(await f.write("/api/team/leaves",request,worker.session),409);
  assert.equal(ok(await f.write("/api/team/leaves",{...request,portion:"second-half"},worker.session)).leave.units,0.5);
  denied(await f.write("/api/team/leaves",{...request,to:day(3)},worker.session),400);
  assert.equal(ok(await f.write("/api/team/leaves/"+leave.id,{status:"approved"},f.owner,"PATCH")).leave.status,"approved");
  const punches={from:day(-3),to:day(-2),clockIn:"09:00",clockOut:"17:00",reason:"Missed both punches"};
  const path="/api/team/me/corrections";
  const correction=ok(await f.write(path,punches,worker.session)).correction;
  denied(await f.write(path,punches,worker.session),409);
  assert.deepEqual(ok(await f.get("/api/team",other.session)).corrections,[]);
  const review="/api/team/corrections/"+correction.id;
  denied(await f.write(review,{status:"approved"},worker.session,"PATCH"),403);
  const history=()=>f.get("/api/team",worker.session,{date:punches.from,to:punches.to});
  assert.equal(ok(await history()).attendance.length,0);
  assert.equal(ok(await f.write(review,{status:"approved"},f.owner,"PATCH")).correction.status,"approved");
  assert.equal(ok(await history()).attendance.length,2);
  assert.ok(ok(await history()).attendance.every(row=>row.clockOut && row.status==="completed"));
  denied(await f.write(path,punches,worker.session),409);
});

test("outlet location gates self punches and mapped machine records import without duplicates", async t => {
  const f=await fixture(t), worker=await f.staff(), employee=await f.employee();
  ok(await f.link(employee.id,worker.user.id));
  const outletLocation={enabled:true,latitude:13.04,longitude:80.24,radius:100};
  denied(await f.write("/api/team/location",outletLocation,worker.session),403);
  ok(await f.write("/api/team/location",outletLocation));
  assert.equal(ok(await f.get("/api/team",worker.session)).capabilities.locationRequired,true);
  const onSite={latitude:13.04,longitude:80.24,accuracy:10,capturedAt:Date.now()};
  denied(await f.clock("in",worker.session),400);
  denied(await f.clock("in",worker.session,{location:{...onSite,latitude:13.05}}),403);
  denied(await f.clock("in",worker.session,{location:{...onSite,accuracy:80}}),422);
  ok(await f.clock("in",worker.session,{location:onSite}));
  denied(await f.clock("out",worker.session,{location:{...onSite,latitude:13.05}}),403);
  ok(await f.clock("out",worker.session,{location:onSite}));

  const path="/api/team/punches/import";
  const events=[
    {code:"0012",timestamp:day(-2)+"T09:00:00+05:30",direction:"in"},
    {code:"0012",timestamp:day(-2)+"T17:00:00+05:30",direction:"out"},
  ];
  denied(await f.write(path,{terminal:"Entrance",events},worker.session),403);
  assert.equal(ok(await f.write(path,{terminal:"Entrance",events})).review,2);
  ok(await f.write("/api/team/punches/link",{employeeId:employee.id,code:"0012"}));
  assert.equal(ok(await f.write(path,{terminal:"Entrance",events:[...events].reverse()})).applied,2);
  assert.equal(ok(await f.write(path,{terminal:"Entrance",events})).duplicate,2);
  const record=ok(await f.get("/api/team",worker.session,{date:day(-2)})).attendance[0];
  assert.equal(record.employeeId,employee.id);
  assert.equal(record.clockOut,day(-2)+"T11:30:00.000Z");
  const register=ok(await f.get("/api/team/punches"));
  assert.equal(register.events.filter(event=>event.source==="terminal" && event.status==="applied").length,2);
  assert.equal(register.events.filter(event=>event.source==="app" && event.detail.includes("Within outlet")).length,2);
});
