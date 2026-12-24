import { randomUUID } from "node:crypto";
import { passwordHash } from "./database.mjs";
import { MODULES, ROLES, permissionsFor } from "./v02-schema.mjs";
import {usernameValue,contactEmail,generatedUsername,assertUsernameAvailable} from './usernames.mjs';

const dayMs = 86400000;
const addDays = (date, days) => new Date(Date.parse(date) + days * dayMs).toISOString().slice(0,10);
const validTime = value => typeof value === "string" && /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value);
const stamp = (date,time) => new Date(date + "T" + time + ":00+05:30").toISOString();

import { createPunches } from "./attendance-punches.mjs";

export function createPeopleRoutes(ctx, d) {
  const {
    db,
    fail,
    text,
    enumValue,
    command,
    audit,
    transaction,
    localDate,
    outletFor,
  } = ctx;
  const staffShape = (u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    username: u.username,
    role: u.role,
    active: Boolean(u.active),
    outletIds: db
      .prepare("SELECT outlet_id FROM user_outlets WHERE user_id=?")
      .all(u.id)
      .map((o) => o.outlet_id),
    permissions: permissionsFor(u),
    employeeLinks: db.prepare("SELECT l.outlet_id AS outletId,l.employee_id AS employeeId,e.name FROM employee_logins l JOIN employees e ON e.id=l.employee_id WHERE l.user_id=? ORDER BY l.outlet_id").all(u.id),
  });
  const attendanceShape = (a) => ({
    id: a.id,
    employeeId: a.employee_id,
    date: a.date,
    clockIn: a.clock_in,
    clockOut: a.clock_out,
    breakMinutes: a.break_minutes,
    breakStartedAt: a.break_started_at,
    status: a.status,
  });
  const leaveShape = (l) => ({
    id: l.id,
    employeeId: l.employee_id,
    type:l.leave_type,
    portion:l.portion,
    units:l.units ?? (Date.parse(l.to_date)-Date.parse(l.from_date))/dayMs+1,
    reviewedAt:l.reviewed_at,
    from: l.from_date,
    to: l.to_date,
    reason: l.reason,
    status: l.status,
    createdAt: l.created_at,
  });
  const schedulesFor = outletId => db.prepare("SELECT * FROM attendance_schedules WHERE outlet_id=? ORDER BY effective_from DESC")
    .all(outletId).map(row=>({effectiveFrom:row.effective_from,startTime:row.start_time,endTime:row.end_time,days:JSON.parse(row.days_json)}));
  const correctionShape = row => ({
    id:row.id, employeeId:row.employee_id, from:row.from_date, to:row.to_date, clockIn:row.clock_in,
    clockOut:row.clock_out, reason:row.reason, status:row.status, createdAt:row.created_at, reviewedAt:row.reviewed_at,
  });
  function dates(fromValue,toValue,max,last) {
    const from=d.date(fromValue,"start date"), to=d.date(toValue,"end date");
    const count=(Date.parse(to)-Date.parse(from))/dayMs+1;
    if (count<1 || count>max || (last && to>last))
      fail(400, "Choose up to " + max + " days" + (last ? " through today." : "."));
    return Array.from({length:count},(_,index)=>addDays(from,index));
  }
  function correctionEntries(outletId,employeeId,days,clockIn,clockOut) {
    const find=db.prepare("SELECT * FROM attendance WHERE outlet_id=? AND employee_id=? AND date=?");
    const overlap=db.prepare("SELECT 1 FROM attendance WHERE outlet_id=? AND employee_id=? AND date<>? AND clock_in<? AND COALESCE(clock_out,?)>?");
    const now=d.now(), entries=[];
    for (const date of days) {
      const row=find.get(outletId,employeeId,date);
      const start=row?.clock_in || (clockIn && stamp(date,clockIn));
      const outDate=start && clockOut && stamp(date,clockOut)<start ? addDays(date,1) : date;
      const end=clockOut && stamp(outDate,clockOut);
      if (row?.clock_out || row?.break_started_at || !start || !end || start>=end || end>now || Date.parse(end)-Date.parse(start)>dayMs)
        fail(409,"Cannot correct "+date+". Enter both times for a missing record or a clock-out for an unfinished shift.");
      if (row?.clock_in && clockIn)
        fail(409,"Leave clock-in blank for "+date+" to keep the recorded punch.");
      if (overlap.get(outletId,employeeId,date,end,now,start) || entries.at(-1)?.end>start)
        fail(409,"The requested shift overlaps another attendance record on "+date+".");
      entries.push({date,start,end,row});
    }
    return entries;
  }
  const taskShape = (t) => ({
    id: t.id,
    title: t.title,
    description: t.description,
    kind: t.kind,
    department: t.department,
    assigneeId: t.assignee_id,
    assigneeName: t.assignee_id
      ? db.prepare("SELECT name FROM employees WHERE id=?").get(t.assignee_id)
          ?.name
      : null,
    dueAt: t.due_at,
    status: t.status,
    createdAt: t.created_at,
  });
  const supervisor = (user) => ["owner", "manager"].includes(user.role);
  const teamWriter = (user) =>
    supervisor(user) && permissionsFor(user).attendance.write;
  const punches=createPunches(ctx,d,{teamWriter,supervisor,rememberEmployeeIdentity});
  const employeeForUser = (user, outletId, required = false) => {
    const employee = db
      .prepare(
        `SELECT e.* FROM employee_logins l
      JOIN employees e ON e.id=l.employee_id AND e.outlet_id=l.outlet_id
      JOIN users u ON u.id=l.user_id AND u.active=1
      JOIN outlets o ON o.id=l.outlet_id AND o.business_id=u.business_id
      JOIN user_outlets a ON a.user_id=u.id AND a.outlet_id=l.outlet_id
      WHERE l.outlet_id=? AND l.user_id=? AND u.business_id=?`,
      )
      .get(outletId, user.id, user.business_id);
    if (!employee && required)
      fail(
        409,
        "Your login is not linked to an employee profile in this outlet. Ask the owner to link your login in Team.",
      );
    return employee ?? null;
  };
  const employeeForSelf = (employee, user) => {
    if (!employee) return null;
    const shape = d.employeeShape(employee);
    if (!supervisor(user)) delete shape.monthlySalaryPaise;
    return shape;
  };
  const attendanceFor = (employeeId, outletId, date) => {
    if (!employeeId) return null;
    const row = db
      .prepare(
        "SELECT * FROM attendance WHERE outlet_id=? AND employee_id=? AND date=?",
      )
      .get(outletId, employeeId, date);
    return row ? attendanceShape(row) : null;
  };
  const openAttendanceFor = (employeeId, outletId) => {
    if (!employeeId) return null;
    return (
      db
        .prepare(
          "SELECT * FROM attendance WHERE outlet_id=? AND employee_id=? AND clock_out IS NULL ORDER BY clock_in DESC LIMIT 1",
        )
        .get(outletId, employeeId) ?? null
    );
  };
  const hasEmployeeHistory = (employee) =>
    Boolean(
      db
        .prepare(
          "SELECT 1 FROM attendance WHERE outlet_id=? AND employee_id=? UNION ALL SELECT 1 FROM leaves WHERE outlet_id=? AND employee_id=? UNION ALL SELECT 1 FROM attendance_corrections WHERE outlet_id=? AND employee_id=? LIMIT 1",
        )
        .get(employee.outlet_id, employee.id, employee.outlet_id, employee.id, employee.outlet_id, employee.id),
    );
  function rememberEmployeeIdentity(employee) {
    const link = db
      .prepare(
        "SELECT * FROM employee_logins WHERE outlet_id=? AND employee_id=?",
      )
      .get(employee.outlet_id, employee.id);
    if (link && hasEmployeeHistory(employee))
      db.prepare(
        "INSERT OR IGNORE INTO employee_login_history(outlet_id,user_id,employee_id,created_at) VALUES (?,?,?,?)",
      ).run(link.outlet_id, link.user_id, link.employee_id, d.now());
  }
  function setEmployeeLogin(employee, user, requested, provisionNewProfile = false) {
    if (user.role !== "owner" && !(user.role === "manager" && provisionNewProfile))
      fail(403, "Only owners can link or unlink employee logins.");
    const userId = requested === null ? null : text(requested, "userId", 160);
    const current = db
      .prepare(
        "SELECT * FROM employee_logins WHERE outlet_id=? AND employee_id=?",
      )
      .get(employee.outlet_id, employee.id);
    if (userId) {
      const account = db
        .prepare(
          "SELECT u.id FROM users u JOIN user_outlets a ON a.user_id=u.id WHERE u.id=? AND u.business_id=? AND u.active=1 AND a.outlet_id=?",
        )
        .get(userId, user.business_id, employee.outlet_id);
      if (!account)
        fail(
          400,
          "Choose an active login assigned to this outlet in your business.",
        );
    }
    if ((current?.user_id ?? null) === userId) return;
    if (openAttendanceFor(employee.id, employee.outlet_id))
      fail(
        409,
        "Finish this employee’s open attendance before changing the login link.",
      );
    rememberEmployeeIdentity(employee);
    if (userId) {
      const occupied = db
        .prepare(
          "SELECT employee_id FROM employee_logins WHERE outlet_id=? AND user_id=?",
        )
        .get(employee.outlet_id, userId);
      if (occupied && occupied.employee_id !== employee.id)
        fail(
          409,
          "This login is already linked to another employee in this outlet.",
        );
      const otherOwner = db
        .prepare(
          "SELECT user_id FROM employee_login_history WHERE outlet_id=? AND employee_id=? AND user_id<>? LIMIT 1",
        )
        .get(employee.outlet_id, employee.id, userId);
      if (otherOwner)
        fail(
          409,
          "This employee has attendance or leave history linked to another login. Keep that employee’s original login and create a separate profile for another person.",
        );
      const otherProfile = db
        .prepare(
          "SELECT employee_id FROM employee_login_history WHERE outlet_id=? AND user_id=? AND employee_id<>? LIMIT 1",
        )
        .get(employee.outlet_id, userId, employee.id);
      if (otherProfile)
        fail(
          409,
          "This login already has attendance or leave history on another employee profile in this outlet. Restore its original employee link.",
        );
    }
    db.prepare(
      "DELETE FROM employee_logins WHERE outlet_id=? AND employee_id=?",
    ).run(employee.outlet_id, employee.id);
    if (userId) {
      db.prepare(
        "INSERT INTO employee_logins(outlet_id,user_id,employee_id,created_at) VALUES (?,?,?,?)",
      ).run(employee.outlet_id, userId, employee.id, d.now());
      rememberEmployeeIdentity(employee);
    }
    audit(
      user,
      employee.outlet_id,
      userId ? "employee.login.linked" : "employee.login.unlinked",
      employee.id,
    );
  }
  return async function people({ method, path, body, user, outlet, params }) {
    if (path === "/api/staff" && method === "GET") {
      if (!["owner", "manager"].includes(user.role))
        fail(403, "Only restaurant owners and authorized managers can administer staff access.");
      return {
        users: db
          .prepare(
            "SELECT DISTINCT u.* FROM users u LEFT JOIN user_outlets a ON a.user_id=u.id WHERE u.business_id=? AND (u.role='owner' OR a.outlet_id=?) ORDER BY u.name",
          )
          .all(user.business_id, outlet.id)
          .filter(row => user.role === "owner" || (!["owner", "manager"].includes(row.role) && db.prepare("SELECT outlet_id FROM user_outlets WHERE user_id=?").all(row.id).every(link => db.prepare("SELECT 1 FROM user_outlets WHERE user_id=? AND outlet_id=?").get(user.id,link.outlet_id))))
          .map(staffShape),
        modules: MODULES.map((id) => ({
          id,
          label: id === 'order_delete' ? 'Delete orders' : id.replaceAll("_", " ").replace(/^./, (v) => v.toUpperCase()),
        })),
      };
    }
    if (
      (path === "/api/staff" && method === "POST") ||
      (/^\/api\/staff\/[^/]+$/.test(path) && method === "PATCH")
    ) {
      if (!["owner", "manager"].includes(user.role))
        fail(403, "Only restaurant owners and authorized managers can administer staff access.");
      const before=method==='PATCH'?db.prepare('SELECT * FROM users WHERE id=? AND business_id=?').get(path.split('/').pop(),user.business_id):null;
      if(method==='PATCH'&&!before)fail(404,'User not found.');
      if(user.role==='manager'&&before&&['owner','manager'].includes(before.role))fail(403,'Managers cannot change owner or manager accounts.');
      const proposedId=before?.id||(typeof body.commandId==='string'&&/^[a-f0-9-]{36}$/i.test(body.commandId)?body.commandId:randomUUID());
      if(!before&&db.prepare('SELECT 1 FROM users WHERE id=?').get(proposedId))fail(409,'This account request ID has already been used.');
      if(body.username!==undefined){
        const requested=usernameValue(body.username,fail);assertUsernameAvailable(db,requested,proposedId,fail);
        text(body.name??before?.name,'name',120);contactEmail(body.email??before?.email,fail);
        const requestedRole=enumValue(body.role??before?.role,ROLES,'role');if(user.role==='manager'&&['owner','manager'].includes(requestedRole))fail(403,'Only the restaurant owner can create or promote managers.');
        if(!before&&(typeof body.password!=='string'||body.password.trim().length<8))fail(400,'Password must contain at least eight characters.');
        if(requested!==before?.username)await ctx.reserveUsername?.({username:requested,userId:proposedId});
      }
      return transaction(db, () => {
        const existing =
          method === "PATCH"
            ? db
                .prepare("SELECT * FROM users WHERE id=? AND business_id=?")
                .get(path.split("/").pop(), user.business_id)
            : null;
        if (method === "PATCH" && !existing) fail(404, "User not found.");
        if (user.role === "manager" && existing) {
          if (["owner", "manager"].includes(existing.role)) fail(403, "Managers cannot change owner or manager accounts.");
          for (const link of db.prepare("SELECT outlet_id FROM user_outlets WHERE user_id=?").all(existing.id)) outletFor(user,link.outlet_id);
        }
        const name = text(body.name ?? existing?.name, "name", 120),
          email = contactEmail(body.email ?? existing?.email,fail),
          role = enumValue(body.role ?? existing?.role, ROLES, "role"),
          active = body.active ?? Boolean(existing?.active ?? true);
        if (user.role === "manager" && ["owner", "manager"].includes(role)) fail(403, "Only the restaurant owner can create or promote managers.");
        if (
          typeof active !== "boolean"
        )
          fail(400, "Provide a valid email and active flag.");
        const staffLimit = user.planAccess?.limits?.staff;
        if (staffLimit != null && active && role !== "owner" && (!existing?.active || existing.role === "owner")) {
          const {count} = db.prepare("SELECT COUNT(*) AS count FROM users WHERE business_id=? AND active=1 AND role<>'owner'").get(user.business_id);
          if (count >= staffLimit) fail(409, "The restaurant has reached its active staff login limit.");
        }
        if (
          body.username===undefined && email && db
            .prepare("SELECT id FROM users WHERE email=? AND id<>?")
            .get(email, existing?.id ?? "")
        )
          fail(409, "This email is already in use.");
        const ids =
          body.outletIds ??
          (existing ? staffShape(existing).outletIds : [outlet.id]);
        if (
          !Array.isArray(ids) ||
          ids.length > 100 ||
          (role !== "owner" && !ids.length)
        )
          fail(400, "Choose one or more staff outlets.");
        for (const id of ids) {
          // A downgrade hides extra outlets but must not erase an existing staff
          // assignment when the owner edits that person's login details.
          const retained = existing && user.role==='owner' && staffShape(existing).outletIds.includes(id)
            && db.prepare('SELECT 1 FROM outlets WHERE id=? AND business_id=?').get(id,user.business_id);
          if(!retained)outletFor(user, id);
        }
        const permissions =
          body.permissions ??
          (existing ? JSON.parse(existing.permissions_json) : {});
        if (
          !permissions ||
          typeof permissions !== "object" ||
          Array.isArray(permissions)
        )
          fail(400, "Invalid permissions.");
        for (const [key, value] of Object.entries(permissions))
          if (
            !MODULES.includes(key) ||
            !value ||
            typeof value.read !== "boolean" ||
            typeof value.write !== "boolean"
          )
            fail(400, "Invalid permission matrix.");
        if (user.role === "manager") {
          const managerRights = permissionsFor(user), targetRights = permissionsFor({role,permissions_json:JSON.stringify(permissions),planAccess:user.planAccess});
          for (const module of MODULES) for (const right of ["read","write"]) if (targetRights[module][right] && !managerRights[module][right]) fail(403, "Managers can grant only module rights they already hold.");
        }
        if (
          existing?.role === "owner" &&
          (!active || role !== "owner") &&
          !db
            .prepare(
              "SELECT id FROM users WHERE business_id=? AND role='owner' AND active=1 AND id<>?",
            )
            .get(user.business_id, existing.id)
        )
          fail(409, "The business must retain an active owner.");
        const password =
          body.password === undefined
            ? null
            : text(body.password, "password", 256);
        if ((!existing && !password) || (password && password.length < 8))
          fail(400, "Password must contain at least eight characters.");
        const id = existing?.id ?? proposedId;
        const username=body.username===undefined ? existing?.username||generatedUsername(db,email,id) : usernameValue(body.username,fail);
        assertUsernameAvailable(db,username,id,fail);
        if (existing)
          db.prepare(
            "UPDATE users SET name=?,email=?,role=?,active=?,permissions_json=?,password_hash=?,username=? WHERE id=?",
          ).run(
            name,
            email,
            role,
            Number(active),
            JSON.stringify(permissions),
            password ? passwordHash(password) : existing.password_hash,
            username,
            id,
          );
        else
          db.prepare(
            "INSERT INTO users(id,name,email,password_hash,role,active,permissions_json,business_id,username) VALUES (?,?,?,?,?,?,?,?,?)",
          ).run(
            id,
            name,
            email,
            passwordHash(password),
            role,
            Number(active),
            JSON.stringify(permissions),
            user.business_id,
            username,
          );
        db.prepare("DELETE FROM user_outlets WHERE user_id=?").run(id);
        for (const outletId of new Set(ids))
          db.prepare("INSERT INTO user_outlets VALUES (?,?)").run(id, outletId);
        if (body.employeeSetup !== undefined) {
          d.permission(user,'attendance',true);
          const setup = body.employeeSetup;
          if (!setup || typeof setup !== "object" || Array.isArray(setup) || setup.mode !== "new") fail(400, "Choose new employee profile setup, or link an existing employee in Team.");
          if (!active || !ids.length) fail(400, "An active login and an assigned outlet are required for attendance setup.");
          const department = text(setup.department, "employee department", 100), jobTitle = text(setup.jobTitle, "employee job title", 100);
          for (const assignedOutlet of new Set(ids)) {
            if (db.prepare("SELECT employee_id FROM employee_logins WHERE outlet_id=? AND user_id=?").get(assignedOutlet,id)) continue;
            const employeeId = randomUUID();
            db.prepare("INSERT INTO employees(id,outlet_id,name,department,job_title,monthly_salary_paise,active) VALUES (?,?,?,?,?,0,1)").run(employeeId,assignedOutlet,name,department,jobTitle);
            setEmployeeLogin(d.scoped("employees",employeeId,assignedOutlet),user,id,true);
            audit(user,assignedOutlet,"employee.created",employeeId);
          }
        }
        db.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
        if (existing && body.password) db.prepare("DELETE FROM sign_in_devices WHERE user_id=?").run(id);
        audit(
          user,
          outlet.id,
          existing ? "staff.updated" : "staff.created",
          id,
        );
        return {
          user: staffShape(
            db.prepare("SELECT * FROM users WHERE id=?").get(id),
          ),
        };
      });
    }
    if (path === "/api/team" && method === "GET") {
      const today = localDate(Date.now());
      const date = d.date(params.get("date") || today);
      const viewTeam = supervisor(user) && params.get("self") !== "1";
      const end = d.date(params.get("to") || date, "end date");
      if (date > end || Date.parse(end) - Date.parse(date) > 730 * 86400000 ||
          localDate(date + "T00:00:00+05:30") !== date || localDate(end + "T00:00:00+05:30") !== end)
        fail(400, "Choose a valid attendance range of up to 731 days.");
      const
        ownEmployee = employeeForUser(user, outlet.id),
        ownShape = employeeForSelf(ownEmployee, user),
        employees = viewTeam
          ? d.employees(outlet.id)
          : ownShape
            ? [ownShape]
            : [],
        attendance = viewTeam
          ? db
              .prepare(
                "SELECT * FROM attendance WHERE outlet_id=? AND date BETWEEN ? AND ? ORDER BY date DESC,clock_in",
              )
              .all(outlet.id, date, end)
              .map(attendanceShape)
          : ownEmployee
            ? db
                .prepare(
                  "SELECT * FROM attendance WHERE outlet_id=? AND employee_id=? AND date BETWEEN ? AND ? ORDER BY date DESC,clock_in",
                )
                .all(outlet.id, ownEmployee.id, date, end)
                .map(attendanceShape)
            : [],
        leaves = viewTeam
          ? db
              .prepare(
                "SELECT * FROM leaves WHERE outlet_id=? ORDER BY created_at DESC",
              )
              .all(outlet.id)
              .map(leaveShape)
          : ownEmployee
            ? db
                .prepare(
                  "SELECT * FROM leaves WHERE outlet_id=? AND employee_id=? ORDER BY created_at DESC",
                )
                .all(outlet.id, ownEmployee.id)
                .map(leaveShape)
            : [],
        shifts = db
          .prepare("SELECT * FROM shifts WHERE outlet_id=? ORDER BY start_time")
          .all(outlet.id)
          .map((s) => ({
            id: s.id,
            name: s.name,
            startTime: s.start_time,
            endTime: s.end_time,
          }));
      return {
        employees,
        shifts,
        attendance,
        leaves,
        schedules:schedulesFor(outlet.id),
        holidays:db.prepare("SELECT id,date,name FROM attendance_holidays WHERE outlet_id=? ORDER BY date DESC").all(outlet.id),
        corrections:(viewTeam
          ? db.prepare("SELECT * FROM attendance_corrections WHERE outlet_id=? ORDER BY created_at DESC").all(outlet.id)
          : ownEmployee ? db.prepare("SELECT * FROM attendance_corrections WHERE outlet_id=? AND employee_id=? ORDER BY created_at DESC").all(outlet.id,ownEmployee.id) : []
        ).map(correctionShape),
        capabilities: {
          manageTeam: teamWriter(user),
          viewTeam,
          clockSelf:
            Boolean(ownEmployee?.active) &&
            permissionsFor(user).attendance.write,
          linkLogins: user.role === "owner",
          locationRequired:punches.required(outlet.id),
        },
        self: {
          userId: user.id,
          name: user.name,
          employee: ownShape,
          attendance: attendanceFor(ownEmployee?.id, outlet.id, date),
          todayAttendance: attendanceFor(ownEmployee?.id, outlet.id, today),
          openAttendance: (() => {
            const open = openAttendanceFor(ownEmployee?.id, outlet.id);
            return open ? attendanceShape(open) : null;
          })(),
        },
        ...(user.role === "owner"
          ? {
              loginAccounts: db
                .prepare(
                  "SELECT u.id,u.name,u.email,u.role,l.employee_id FROM users u JOIN user_outlets a ON a.user_id=u.id LEFT JOIN employee_logins l ON l.user_id=u.id AND l.outlet_id=a.outlet_id WHERE u.business_id=? AND u.active=1 AND a.outlet_id=? ORDER BY u.name",
                )
                .all(user.business_id, outlet.id)
                .map((account) => ({
                  id: account.id,
                  name: account.name,
                  email: account.email,
                  role: account.role,
                  employeeId: account.employee_id ?? null,
                })),
            }
          : {}),
        summary: {
          employees: employees.filter((e) => e.active).length,
          present: attendance.length,
          clockedIn: attendance.filter((a) => !a.clockOut).length,
          onLeave: leaves.filter(
            (l) => l.status === "approved" && l.from <= date && l.to >= date,
          ).length,
          ...(viewTeam
            ? {
                monthlySalaryPaise: employees
                  .filter((e) => e.active)
                  .reduce((s, e) => s + e.monthlySalaryPaise, 0),
              }
            : {}),
        },
      };
    }
    if (
      (path === "/api/team/employees" && method === "POST") ||
      (/^\/api\/team\/employees\/[^/]+$/.test(path) && method === "PATCH")
    )
      return transaction(db, () => {
        if (!teamWriter(user))
          fail(
            403,
            "Only owners and managers with attendance write access can manage employees.",
          );
        if (body.userId !== undefined && user.role !== "owner")
          fail(403, "Only owners can link or unlink employee logins.");
        const existing =
            method === "PATCH"
              ? d.scoped("employees", path.split("/").pop(), outlet.id)
              : null,
          id = existing?.id ?? randomUUID(),
          name = text(body.name ?? existing?.name, "name", 120),
          department = text(
            body.department ?? existing?.department,
            "department",
            100,
          ),
          job = text(body.jobTitle ?? existing?.job_title, "jobTitle", 100),
          salary = d.money(
            body.monthlySalaryPaise ?? existing?.monthly_salary_paise ?? 0,
            "monthlySalaryPaise",
          ),
          active = body.active ?? Boolean(existing?.active ?? true);
        if (typeof active !== "boolean") fail(400, "active must be a boolean.");
        if (existing && !active && openAttendanceFor(existing.id, outlet.id))
          fail(
            409,
            "Finish this employee’s open attendance before deactivating the profile.",
          );
        if (existing)
          db.prepare(
            "UPDATE employees SET name=?,department=?,job_title=?,monthly_salary_paise=?,active=? WHERE id=?",
          ).run(name, department, job, salary, Number(active), id);
        else
          db.prepare("INSERT INTO employees VALUES (?,?,?,?,?,?,?)").run(
            id,
            outlet.id,
            name,
            department,
            job,
            salary,
            Number(active),
          );
        if (body.userId !== undefined)
          setEmployeeLogin(
            d.scoped("employees", id, outlet.id),
            user,
            body.userId,
          );
        audit(
          user,
          outlet.id,
          existing ? "employee.updated" : "employee.created",
          id,
        );
        return {
          employee: d.employeeShape(d.scoped("employees", id, outlet.id)),
        };
      });
    if (path === "/api/team/shifts" && method === "POST")
      return transaction(db, () => {
        if (!teamWriter(user))
          fail(
            403,
            "Only owners and managers with attendance write access can manage shifts.",
          );
        const id = randomUUID(),
          name = text(body.name, "name", 100),
          start = text(body.startTime, "startTime", 5),
          end = text(body.endTime, "endTime", 5);
        if (
          !/^([01]\d|2[0-3]):[0-5]\d$/.test(start) ||
          !/^([01]\d|2[0-3]):[0-5]\d$/.test(end) ||
          start === end
        )
          fail(400, "Provide distinct valid shift start and end times.");
        db.prepare("INSERT INTO shifts VALUES (?,?,?,?,?)").run(
          id,
          outlet.id,
          name,
          start,
          end,
        );
        audit(user, outlet.id, "shift.created", id);
        return { shift: { id, name, startTime: start, endTime: end } };
      });
    if (
      ["/api/team/attendance", "/api/team/me/attendance"].includes(path) &&
      method === "POST"
    ) {
      const ownRoute = path === "/api/team/me/attendance";
      if (
        ownRoute &&
        ["employeeId", "staffId", "userId"].some(
          (field) => body[field] !== undefined,
        )
      )
        fail(
          400,
          "Do not supply an employee or login identity for self attendance. Your linked profile is selected automatically.",
        );
      let employee;
      if (ownRoute || !supervisor(user)) {
        employee = employeeForUser(user, outlet.id, true);
        if (!ownRoute && body.employeeId !== employee.id)
          fail(
            403,
            "You can clock attendance only for your own linked employee profile.",
          );
      } else employee = d.scoped("employees", body.employeeId, outlet.id);
      if (!employee.active)
        fail(409, "Inactive employees cannot clock attendance.");
      // Resolve and authorize before replaying a command. A changed binding must
      // never reveal or mutate the previous employee's attendance response.
      return command(
        user,
        outlet.id,
        ownRoute ? "attendance.self.clock" : "attendance.clock",
        { ...body, employeeId: employee.id },
        () => {
          const action = enumValue(
              body.action,
              ["in", "out", "break-start", "break-end"],
              "clock action",
            ),
            timestamp = d.now(),
            today = localDate(timestamp);
          const isPunch=action==="in" || action==="out";
          const selfPunch=ownRoute || !supervisor(user) || employeeForUser(user,outlet.id)?.id===employee.id;
          const locationNote=isPunch && selfPunch ? punches.verifyLocation(outlet.id,body.location,timestamp) : "";
          let current = openAttendanceFor(employee.id, outlet.id);
          if (action === "in") {
            if (current) fail(409, "Employee is already clocked in.");
            if (
              db
                .prepare(
                  "SELECT id FROM attendance WHERE employee_id=? AND date=?",
                )
                .get(employee.id, today)
            )
              fail(409, "Attendance has already been recorded for this date.");
            const id = randomUUID();
            db.prepare("INSERT INTO attendance VALUES (?,?,?,?,?,?,?,?,?)").run(
              id,
              outlet.id,
              employee.id,
              today,
              timestamp,
              null,
              0,
              null,
              "present",
            );
            current = d.scoped("attendance", id, outlet.id);
          } else {
            if (!current) fail(409, "Clock in before this action.");
            if (action === "break-start") {
              if (current.break_started_at)
                fail(409, "A break is already in progress.");
              db.prepare(
                "UPDATE attendance SET break_started_at=? WHERE id=?",
              ).run(timestamp, current.id);
            } else if (action === "break-end") {
              if (!current.break_started_at)
                fail(409, "No break is in progress.");
              const minutes = Math.max(
                0,
                Math.floor(
                  (Date.parse(timestamp) -
                    Date.parse(current.break_started_at)) /
                    60000,
                ),
              );
              db.prepare(
                "UPDATE attendance SET break_minutes=break_minutes+?,break_started_at=NULL WHERE id=?",
              ).run(minutes, current.id);
            } else {
              if (current.break_started_at)
                fail(409, "End the break before clocking out.");
              db.prepare(
                "UPDATE attendance SET clock_out=?,status='completed' WHERE id=?",
              ).run(timestamp, current.id);
            }
          }
          rememberEmployeeIdentity(employee);
          if (isPunch) punches.recordApp(outlet.id,employee.id,selfPunch,timestamp,action,locationNote,current.id);
          audit(user, outlet.id, `attendance.${action}`, current.id);
          return {
            attendance: attendanceShape(
              d.scoped("attendance", current.id, outlet.id),
            ),
          };
        },
      );
    }
    const punchResult=punches.handle({method,path,body,user,outlet});
    if (punchResult!==undefined) return punchResult;
    if (path === "/api/team/holidays" && method === "POST")
      return transaction(db,()=>{
        if (!teamWriter(user)) fail(403,"Supervisor access is required to manage holidays.");
        const date=d.date(body.date),name=text(body.name,"holiday name",100);
        const row=db.prepare("SELECT id FROM attendance_holidays WHERE outlet_id=? AND date=?").get(outlet.id,date);
        if (row && row.id!==body.id) fail(409,"There is already a holiday on this date.");
        if (body.id) {
          const existing=d.scoped("attendance_holidays",body.id,outlet.id);
          db.prepare("UPDATE attendance_holidays SET date=?,name=? WHERE id=?").run(date,name,existing.id);
        } else db.prepare("INSERT INTO attendance_holidays VALUES (?,?,?,?)").run(randomUUID(),outlet.id,date,name);
        audit(user,outlet.id,"attendance.holiday.saved",date);
        return {date,name};
      });
    if (path.startsWith("/api/team/holidays/") && method === "DELETE")
      return transaction(db,()=>{
        if (!teamWriter(user)) fail(403,"Supervisor access is required to manage holidays.");
        const holiday=d.scoped("attendance_holidays",path.split("/").at(-1),outlet.id);
        db.prepare("DELETE FROM attendance_holidays WHERE id=?").run(holiday.id);
        audit(user,outlet.id,"attendance.holiday.removed",holiday.id);
        return {ok:true};
      });
    if (path === "/api/team/schedule" && method === "POST")
      return transaction(db,()=>{
        if (!teamWriter(user)) fail(403,"Supervisor access is required to set working hours.");
        const effective=d.date(body.effectiveFrom,"effective date");
        if (!validTime(body.startTime) || !validTime(body.endTime) || body.startTime===body.endTime)
          fail(400,"Choose distinct work start and end times.");
        const weekdays=Array.isArray(body.days) ? [...new Set(body.days)] : [];
        if (!weekdays.length || weekdays.some(day=>!Number.isInteger(day) || day<0 || day>6))
          fail(400,"Choose at least one working day.");
        db.prepare("INSERT INTO attendance_schedules VALUES (?,?,?,?,?,?) ON CONFLICT(outlet_id,effective_from) DO UPDATE SET start_time=excluded.start_time,end_time=excluded.end_time,days_json=excluded.days_json")
          .run(randomUUID(),outlet.id,effective,body.startTime,body.endTime,JSON.stringify(weekdays));
        audit(user,outlet.id,"attendance.schedule",effective);
        return {schedules:schedulesFor(outlet.id)};
      });
    if (path === "/api/team/me/corrections" && method === "POST") {
      const employee=employeeForUser(user,outlet.id,true);
      if (!employee.active) fail(409,"Inactive employees cannot request attendance corrections.");
      return command(user,outlet.id,"attendance.correction."+employee.id,body,()=>{
        const days=dates(body.from,body.to,31,localDate(d.now()));
        const clockIn=body.clockIn || null, clockOut=body.clockOut || null;
        if (!validTime(clockOut) || (clockIn && !validTime(clockIn))) fail(400,"Enter a clock-out time and any missing clock-in time.");
        if (db.prepare("SELECT 1 FROM attendance_corrections WHERE outlet_id=? AND employee_id=? AND status='pending' AND from_date<=? AND to_date>=?")
          .get(outlet.id,employee.id,body.to,body.from)) fail(409,"A pending correction already covers one or more of these dates.");
        correctionEntries(outlet.id,employee.id,days,clockIn,clockOut);
        const id=randomUUID();
        db.prepare("INSERT INTO attendance_corrections VALUES (?,?,?,?,?,?,?,?,?,?,NULL)").run(
          id,outlet.id,employee.id,body.from,body.to,clockIn,clockOut,text(body.reason,"reason",500),"pending",d.now());
        rememberEmployeeIdentity(employee);
        audit(user,outlet.id,"attendance.correction.requested",id);
        return {correction:correctionShape(d.scoped("attendance_corrections",id,outlet.id))};
      });
    }
    if (path.startsWith("/api/team/corrections/") && method === "PATCH")
      return transaction(db,()=>{
        if (!teamWriter(user)) fail(403,"Supervisor access is required to review corrections.");
        const row=d.scoped("attendance_corrections",path.split("/").at(-1),outlet.id);
        const status=enumValue(body.status,["approved","rejected"],"status");
        const own=db.prepare("SELECT 1 FROM employee_login_history WHERE outlet_id=? AND user_id=? AND employee_id=?")
          .get(outlet.id,user.id,row.employee_id);
        if (own || employeeForUser(user,outlet.id)?.id===row.employee_id) fail(403,"Another supervisor must review your request.");
        if (row.status===status) return {correction:correctionShape(row)};
        if (row.status!=="pending") fail(409,"This request has already been reviewed.");
        if (status==="approved") {
          const days=dates(row.from_date,row.to_date,31);
          for (const entry of correctionEntries(outlet.id,row.employee_id,days,row.clock_in,row.clock_out)) {
            if (entry.row) db.prepare("UPDATE attendance SET clock_out=?,status='completed' WHERE id=?").run(entry.end,entry.row.id);
            else db.prepare("INSERT INTO attendance VALUES (?,?,?,?,?,?,0,NULL,'completed')").run(randomUUID(),outlet.id,row.employee_id,entry.date,entry.start,entry.end);
          }
        }
        db.prepare("UPDATE attendance_corrections SET status=?,reviewed_at=? WHERE id=?").run(status,d.now(),row.id);
        audit(user,outlet.id,"attendance.correction."+status,row.id);
        return {correction:correctionShape(d.scoped("attendance_corrections",row.id,outlet.id))};
      });
    if (path === "/api/team/leaves" && method === "POST")
      return transaction(db, () => {
        let employee;
        if (!supervisor(user)) {
          employee = employeeForUser(user, outlet.id, true);
          if (body.employeeId !== employee.id)
            fail(
              403,
              "You can request leave only for your own linked employee profile.",
            );
          if (!employee.active)
            fail(409, "Inactive employees cannot request leave.");
        } else employee = d.scoped("employees", body.employeeId, outlet.id);
        if (!employee.active) fail(409,"An active employee profile is required.");
        const from=body.from,to=body.to,days=dates(from,to,366);
        const leaveType=enumValue(body.type ?? "other",["sick","annual","other"],"leave type");
        const portion=enumValue(body.portion ?? "full",["full","first-half","second-half"],"leave duration");
        if (portion!=="full" && days.length!==1) fail(400,"Half-day leave must be on one date.");
        const schedules=schedulesFor(outlet.id);
        const holidays = new Set(db.prepare("SELECT date FROM attendance_holidays WHERE outlet_id=? AND date BETWEEN ? AND ?").all(outlet.id,from,to).map(row=>row.date));
        const units=days.filter(date=>{
          if (holidays.has(date)) return false;
          const schedule=schedules.find(value=>value.effectiveFrom<=date);
          return !schedule || schedule.days.includes(new Date(date).getUTCDay());
        }).length*(portion==="full" ? 1 : 0.5);
        if (!units) fail(400,"Choose at least one working day.");
        if (
          db
            .prepare(
              "SELECT id FROM leaves WHERE employee_id=? AND status<>'rejected' AND from_date<=? AND to_date>=? AND (portion='full' OR ?='full' OR portion=?)",
            )
            .get(employee.id, to, from, portion, portion)
        )
          fail(409, "This employee already has leave within that period.");
        const id = randomUUID();
        db.prepare("INSERT INTO leaves (id,outlet_id,employee_id,from_date,to_date,reason,status,created_at,leave_type,portion,units) VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(
          id,
          outlet.id,
          body.employeeId,
          from,
          to,
          text(body.reason, "reason", 500),
          "pending",
          d.now(),
          leaveType, portion, units,
        );
        rememberEmployeeIdentity(employee);
        audit(user, outlet.id, "leave.requested", id);
        return { leave: leaveShape(d.scoped("leaves", id, outlet.id)) };
      });
    if (/^\/api\/team\/leaves\/[^/]+$/.test(path) && method === "PATCH")
      return transaction(db, () => {
        if (!teamWriter(user))
          fail(403, "Supervisor access is required to approve leave.");
        const leave = d.scoped("leaves", path.split("/").pop(), outlet.id),
          status = enumValue(
            body.status,
            ["approved", "rejected"],
            "leave status",
          );
        const historicalSelf = db
          .prepare(
            "SELECT 1 FROM employee_login_history WHERE outlet_id=? AND user_id=? AND employee_id=?",
          )
          .get(outlet.id, user.id, leave.employee_id);
        if (
          historicalSelf ||
          employeeForUser(user, outlet.id)?.id === leave.employee_id
        )
          fail(
            403,
            "You cannot approve or reject your own leave request. Ask another supervisor to review it.",
          );
        if (leave.status===status) return {leave:leaveShape(leave)};
        if (leave.status!=="pending") fail(409,"This leave request has already been reviewed.");
        db.prepare("UPDATE leaves SET status=?,reviewed_at=? WHERE id=?").run(status,d.now(),leave.id);
        audit(user, outlet.id, "leave.reviewed", leave.id);
        return { leave: leaveShape(d.scoped("leaves", leave.id, outlet.id)) };
      });
    if (path === "/api/tasks" && method === "GET") {
      const manageTasks = supervisor(user), ownEmployee = employeeForUser(user, outlet.id);
      const tasks = db
          .prepare(
            manageTasks ? "SELECT * FROM tasks WHERE outlet_id=? ORDER BY created_at DESC" : "SELECT * FROM tasks WHERE outlet_id=? AND assignee_id=? ORDER BY created_at DESC",
          )
          .all(...(manageTasks ? [outlet.id] : [outlet.id, ownEmployee?.id || ""]))
          .map(taskShape),
        employees = d
          .employees(outlet.id)
          .filter(employee => manageTasks || employee.id === ownEmployee?.id)
          .map(({ id, name, department, jobTitle, active }) => ({
            id,
            name,
            department,
            jobTitle,
            active,
          }));
      return {
        capabilities: {manageTasks, workOwnTasks: Boolean(ownEmployee?.active)},
        tasks,
        employees,
        departments: [
          ...new Set([
            "Kitchen",
            "Service",
            "Management",
            "Maintenance",
            ...employees.map((e) => e.department),
          ]),
        ],
        summary: {
          total: tasks.length,
          assigned: tasks.filter((t) => t.status === "assigned").length,
          inProgress: tasks.filter((t) => t.status === "in_progress").length,
          done: tasks.filter((t) => t.status === "done").length,
          verified: tasks.filter((t) => t.status === "verified").length,
        },
      };
    }
    if (
      (path === "/api/tasks" && method === "POST") ||
      (/^\/api\/tasks\/[^/]+$/.test(path) && method === "PATCH")
    )
      return transaction(db, () => {
        if (!supervisor(user) && method === "POST") fail(403, "Only owners and managers can assign tasks.");
        const existing =
            method === "PATCH"
              ? d.scoped("tasks", path.split("/").pop(), outlet.id)
              : null,
          id = existing?.id ?? randomUUID(),
          title = text(body.title ?? existing?.title, "title", 180),
          description = text(
            body.description ?? existing?.description ?? "",
            "description",
            2000,
            true,
          ),
          kind = enumValue(
            body.kind ?? existing?.kind ?? "task",
            ["task", "issue"],
            "kind",
          ),
          department = text(
            body.department ?? existing?.department ?? "Management",
            "department",
            100,
          ),
          assignee =
            body.assigneeId === undefined
              ? (existing?.assignee_id ?? null)
              : body.assigneeId || null,
          due =
            body.dueAt === undefined
              ? (existing?.due_at ?? null)
              : body.dueAt
                ? d.iso(body.dueAt, "dueAt")
                : null,
          status = enumValue(
            body.status ?? existing?.status ?? "assigned",
            ["assigned", "in_progress", "done", "verified"],
            "task status",
          );
        if(existing&&db.prepare('SELECT 1 FROM task_details WHERE id=?').get(existing.id))fail(409,'Open task details to update this task and its checklist safely.');
        if (!supervisor(user)) {
          const ownEmployee = employeeForUser(user, outlet.id);
          if (!ownEmployee?.active || existing?.assignee_id !== ownEmployee.id) fail(403, "You can update only tasks assigned to your linked employee profile.");
          if (status === "verified") fail(403, "Only supervisors can verify completed tasks.");
          if (Object.keys(body).some(key => !["outletId", "commandId", "status"].includes(key))) fail(403, "Only owners and managers can edit task details or assignments.");
          if (status !== existing.status && !(existing.status === "assigned" && status === "in_progress") && !(existing.status === "in_progress" && status === "done")) fail(409, "Start your assigned task, then mark it complete. A supervisor must verify it.");
        }
        if (assignee) d.scoped("employees", assignee, outlet.id);
        if (status === "verified" && !["owner", "manager"].includes(user.role))
          fail(403, "Only supervisors can verify completed tasks.");
        if (
          status === "verified" &&
          existing?.status !== "done" &&
          existing?.status !== "verified"
        )
          fail(409, "Complete a task before verification.");
        if (existing)
          db.prepare(
            "UPDATE tasks SET title=?,description=?,kind=?,department=?,assignee_id=?,due_at=?,status=?,updated_at=? WHERE id=?",
          ).run(
            title,
            description,
            kind,
            department,
            assignee,
            due,
            status,
            d.now(),
            id,
          );
        else
          db.prepare("INSERT INTO tasks VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(
            id,
            outlet.id,
            title,
            description,
            kind,
            department,
            assignee,
            due,
            status,
            d.now(),
            d.now(),
          );
        if (status === "done" && existing?.status !== "done") ctx.recordActivity?.(user, outlet.id, "task.completed", id, d.now());
        audit(user, outlet.id, existing ? "task.updated" : "task.created", id);
        return { task: taskShape(d.scoped("tasks", id, outlet.id)) };
      });
    return undefined;
  };
}
