import { randomUUID, createHash } from "node:crypto";
import { validateReceiptImage } from "./purchase-bills.mjs";

export function migrateTaskWorkspace(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS task_projects(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),name TEXT NOT NULL,description TEXT NOT NULL,category TEXT NOT NULL,owner_id TEXT REFERENCES employees(id),tags_json TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,created_by TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS task_details(id TEXT PRIMARY KEY REFERENCES tasks(id),outlet_id TEXT NOT NULL REFERENCES outlets(id),project_id TEXT REFERENCES task_projects(id),start_at TEXT,checklist_json TEXT NOT NULL DEFAULT '[]',revision INTEGER NOT NULL DEFAULT 1,created_by TEXT NOT NULL,recurrence_id TEXT,occurrence_date TEXT);
  CREATE TABLE IF NOT EXISTS task_members(task_id TEXT NOT NULL REFERENCES tasks(id),employee_id TEXT NOT NULL REFERENCES employees(id),outlet_id TEXT NOT NULL REFERENCES outlets(id),PRIMARY KEY(task_id,employee_id));
  CREATE UNIQUE INDEX IF NOT EXISTS task_occurrence_unique ON task_details(recurrence_id,occurrence_date) WHERE recurrence_id IS NOT NULL;
  CREATE TABLE IF NOT EXISTS task_events(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),task_id TEXT NOT NULL REFERENCES tasks(id),kind TEXT NOT NULL,step_id TEXT,body TEXT NOT NULL,actor_id TEXT NOT NULL,actor_name TEXT NOT NULL,created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS task_events_parent ON task_events(task_id,created_at);
  CREATE TABLE IF NOT EXISTS task_templates(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),name TEXT NOT NULL,definition_json TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,created_by TEXT NOT NULL,created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS task_schedules(id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),definition_json TEXT NOT NULL,frequency TEXT NOT NULL,start_date TEXT NOT NULL,end_date TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,created_by TEXT NOT NULL,created_at TEXT NOT NULL);`);
  const add = (table, name, definition) => {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  };
  for (const [name, type] of Object.entries({requires_ack:"INTEGER NOT NULL DEFAULT 0",acknowledged_at:"TEXT",acknowledged_by:"TEXT",completion_policy:"TEXT NOT NULL DEFAULT 'review'",closed_at:"TEXT",closed_by:"TEXT"})) add('task_details',name,type);
  for (const [name,type] of Object.entries({automatic:"INTEGER NOT NULL DEFAULT 0",create_time:"TEXT NOT NULL DEFAULT '09:00'",start_time:"TEXT NOT NULL DEFAULT '09:00'",due_time:"TEXT NOT NULL DEFAULT '18:00'",last_generated_date:"TEXT",last_error:"TEXT NOT NULL DEFAULT ''"})) add('task_schedules',name,type);
}
const complete = (status) => ["done", "verified"].includes(status);
export function assertTaskCompletion(db, fail, taskId) {
  const details = db
    .prepare("SELECT * FROM task_details WHERE id=?")
    .get(taskId);
  if (!details) return;
  const steps = JSON.parse(details.checklist_json);
  if (steps.some((step) => step.required && !step.done))
    fail(
      409,
      "Complete every required checklist step before finishing this task.",
    );
  if (
    steps.some(
      (step) =>
        step.proofRequired &&
        !db
          .prepare(
            "SELECT id FROM task_events WHERE task_id=? AND step_id=? AND kind='proof' AND rowid>COALESCE((SELECT MAX(rowid) FROM task_events WHERE task_id=? AND kind='reopened'),0)",
          )
          .get(taskId, step.id, taskId),
    )
  )
    fail(
      409,
      "Upload photo proof for each step that requires it after the latest reopening.",
    );
}
export function createTaskWorkspace(ctx, d) {
  const { db, fail, text, command, audit } = ctx;
  const supervisor = (user) => ["owner", "manager"].includes(user.role);
  const ownEmployee = (user, outlet) =>
    db
      .prepare(
        `SELECT e.* FROM employees e JOIN employee_logins l ON l.employee_id=e.id AND l.outlet_id=e.outlet_id WHERE l.user_id=? AND e.outlet_id=? AND e.active=1`,
      )
      .get(user.id, outlet.id);
  function taskFor(user, outlet, id) {
    const task = d.scoped("tasks", id, outlet.id);
    const employee = ownEmployee(user, outlet);
    if (
      !supervisor(user) &&
      (!employee ||
        (task.assignee_id !== employee.id &&
          !db
            .prepare(
              "SELECT 1 FROM task_members WHERE task_id=? AND employee_id=?",
            )
            .get(task.id, employee.id)))
    )
      fail(403, "You can access only your assigned tasks.");
    return task;
  }
  const projectShape = (row) => ({
    ...row,
    ownerId: row.owner_id,
    tags: JSON.parse(row.tags_json),
    active: !!row.active,
  });
  function shape(task) {
    const details = db
      .prepare("SELECT * FROM task_details WHERE id=?")
      .get(task.id);
    return {
      id: task.id,
      title: task.title,
      description: task.description,
      kind: task.kind,
      department: task.department,
      assigneeId: task.assignee_id,
      assigneeIds: [
        ...new Set(
          [
            task.assignee_id,
            ...db
              .prepare("SELECT employee_id FROM task_members WHERE task_id=?")
              .all(task.id)
              .map((r) => r.employee_id),
          ].filter(Boolean),
        ),
      ],
      assigneeNames: db
        .prepare(
          "SELECT e.name FROM employees e WHERE e.id=? OR e.id IN (SELECT employee_id FROM task_members WHERE task_id=?) ORDER BY name",
        )
        .all(task.assignee_id, task.id)
        .map((r) => r.name),
      assigneeName: task.assignee_id
        ? db
            .prepare("SELECT name FROM employees WHERE id=?")
            .get(task.assignee_id)?.name
        : null,
      dueAt: task.due_at,
      status: details?.closed_at && details?.requires_ack ? 'closed' : task.status === 'assigned' && details?.acknowledged_at ? 'acknowledged' : task.status,
      requiresAcknowledgement: !!details?.requires_ack,
      acknowledgedAt: details?.acknowledged_at || null,
      completionPolicy: details?.completion_policy || 'review',
      closedAt: details?.closed_at || null,
      ticketNumber: 'TK-' + task.id.replaceAll('-','').slice(0,8).toUpperCase(),
      createdAt: task.created_at,
      updatedAt: task.updated_at,
      projectId: details?.project_id || null,
      startAt: details?.start_at || null,
      checklist: JSON.parse(details?.checklist_json || "[]"),
      revision: details?.revision || 0,
      recurrenceId: details?.recurrence_id || null,
      occurrenceDate: details?.occurrence_date || null,
    };
  }
  function events(id) {
    return db
      .prepare(
        "SELECT * FROM task_events WHERE task_id=? ORDER BY created_at,id",
      )
      .all(id)
      .map((row) => ({
        id: row.id,
        kind: row.kind,
        stepId: row.step_id,
        body: row.body,
        actorName: row.actor_name,
        createdAt: row.created_at,
      }));
  }
  function log(user, outlet, id, kind, body, stepId = null) {
    db.prepare("INSERT INTO task_events VALUES (?,?,?,?,?,?,?,?,?)").run(
      randomUUID(),
      outlet.id,
      id,
      kind,
      stepId,
      body,
      user.id,
      user.name,
      d.now(),
    );
  }
  function requireManager(user) {
    if (!supervisor(user))
      fail(
        403,
        "Only owners and managers can configure projects and assignments.",
      );
  }
  function checkedDefinition(body, outlet) {
    const title = text(body.title, "title", 180),
      description = text(body.description || "", "description", 2000, true),
      department = text(body.department || "Kitchen", "department", 100);
    const members =
      body.assigneeIds ?? (body.assigneeId ? [body.assigneeId] : []);
    if (
      !Array.isArray(members) ||
      members.length > 20 ||
      new Set(members).size !== members.length
    )
      fail(400, "Assign up to twenty different employees.");
    for (const id of members) {
      const row = d.scoped("employees", id, outlet.id);
      if (!row.active) fail(409, "Choose active employees.");
      if (body.ticketType && !db.prepare('SELECT 1 FROM employee_logins l JOIN users u ON u.id=l.user_id WHERE l.employee_id=? AND l.outlet_id=? AND u.active=1').get(id,outlet.id)) fail(409,'Link every assigned employee to an active login in Team first.');
      if(body.ticketType){const login=db.prepare('SELECT u.* FROM employee_logins l JOIN users u ON u.id=l.user_id WHERE l.employee_id=? AND l.outlet_id=? AND u.active=1').get(id,outlet.id);d.permission(login,'tasks',true);}
    }
    if (body.ticketType && !members.length) fail(400,'Assign this ticket to at least one employee.');
    const assignee = members[0] || null,
      project = body.projectId || null;
    if (assignee) {
      const row = d.scoped("employees", assignee, outlet.id);
      if (!row.active) fail(409, "Choose an active employee.");
    }
    if (project && !d.scoped("task_projects", project, outlet.id).active)
      fail(409, "Choose an active project.");
    const kind = ctx.enumValue(body.kind || "task", ["task", "issue"], "kind");
    const start = body.startAt ? d.iso(body.startAt, "startAt") : null,
      due = body.dueAt ? d.iso(body.dueAt, "dueAt") : null;
    if (start && due && start > due)
      fail(400, "The due time must follow the start time.");
    if (
      !Array.isArray(body.checklist || []) ||
      (body.checklist || []).length > 50
    )
      fail(400, "Use up to 50 checklist steps.");
    if (
      (body.checklist || []).some(
        (step) => !step || typeof step !== "object" || Array.isArray(step),
      )
    )
      fail(400, "Each checklist step must contain a label.");
    const checklist = (body.checklist || []).map((step) => ({
      id:
        typeof step.id === "string" && /^[\w-]{1,80}$/.test(step.id)
          ? step.id
          : randomUUID(),
      label: text(step.label, "checklist label", 240),
      required: step.required !== false,
      proofRequired: step.proofRequired === true,
      answerType: ctx.enumValue(step.answerType || 'check', ['check','text','number','money'], 'checklist answer type'),
      value: '',
      done: false,
    }));
    if (new Set(checklist.map((s) => s.id)).size !== checklist.length)
      fail(400, "Checklist step identifiers must be unique.");
    return {
      ticketType: body.ticketType || null,
      completionPolicy: ctx.enumValue(body.completionPolicy || 'review',['auto','review'],'completion policy'),
      title,
      description,
      department,
      assigneeId: assignee,
      assigneeIds: members,
      projectId: project,
      kind,
      startAt: start,
      dueAt: due,
      checklist,
    };
  }
  function insert(
    user,
    outlet,
    def,
    { id = randomUUID(), scheduleId = null, date = null } = {},
  ) {
    const now = d.now();
    db.prepare("INSERT INTO tasks VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(
      id,
      outlet.id,
      def.title,
      def.description,
      def.kind,
      def.department,
      def.assigneeId,
      def.dueAt,
      "assigned",
      now,
      now,
    );
    db.prepare("INSERT INTO task_details(id,outlet_id,project_id,start_at,checklist_json,revision,created_by,recurrence_id,occurrence_date) VALUES (?,?,?,?,?,?,?,?,?)").run(
      id,
      outlet.id,
      def.projectId,
      def.startAt,
      JSON.stringify(def.checklist),
      1,
      user.id,
      scheduleId,
      date,
    );
    for (const employeeId of def.assigneeIds || [])
      db.prepare("INSERT INTO task_members VALUES (?,?,?)").run(
        id,
        employeeId,
        outlet.id,
      );
    db.prepare('UPDATE task_details SET requires_ack=?,completion_policy=? WHERE id=?').run(def.ticketType ? 1 : 0,def.completionPolicy || 'review',id);
    log(user, outlet, id, "created", scheduleId ? "Routine ticket created automatically" : "Ticket assigned");
    return shape(d.scoped("tasks", id, outlet.id));
  }
  function mutate(user, outlet, body, action, fn) {
    return command(user, outlet.id, action, body, () => {
      const result = fn();
      audit(
        user,
        outlet.id,
        action,
        result.task?.id || result.project?.id || outlet.id,
      );
      return result;
    });
  }
  function revision(body, detail) {
    if (
      !Number.isInteger(body.revision) ||
      body.revision !== (detail?.revision || 0)
    )
      fail(409, "This task changed. Refresh it before saving.");
  }
  const builtins = [
    {
      id: "opening",
      name: "Opening the outlet",
      definition: {
        title: "Opening the outlet",
        description: "Complete the opening checks before service.",
        department: "Service",
        kind: "task",
        checklist: [
          {
            label: "Clean and arrange customer areas",
            required: true,
            proofRequired: true,
          },
          {
            label: "Check counter, payment terminal and printers",
            required: true,
          },
          { label: "Check kitchen readiness and stock", required: true },
        ],
      },
    },
    {
      id: "closing",
      name: "Kitchen closing checklist",
      definition: {
        title: "Kitchen closing checklist",
        department: "Kitchen",
        kind: "task",
        checklist: [
          {
            label: "Wash vessels and clean work surfaces",
            required: true,
            proofRequired: true,
          },
          {
            label: "Clean cooking equipment",
            required: true,
            proofRequired: true,
          },
          { label: "Label and store remaining food safely", required: true },
          {
            label: "Switch off equipment and secure the outlet",
            required: true,
          },
        ],
      },
    },
  ];
  const clock = ctx.taskOptions?.now || Date.now;
  const dayAt = value => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
  const shiftDay = (day,n) => new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
  function occurrence(user,outlet,schedule,date) {
    const delta=(Date.parse(date)-Date.parse(schedule.start_date))/86400000;
    if(date<schedule.start_date || date>schedule.end_date || (schedule.frequency==='weekly' && delta%7!==0) || (schedule.frequency==='monthly' && date.slice(8)!==schedule.start_date.slice(8))) return false;
    if(db.prepare('SELECT 1 FROM task_details WHERE recurrence_id=? AND occurrence_date=?').get(schedule.id,date)) return false;
    const def=JSON.parse(schedule.definition_json);
    const time=(value,fallback)=>value?new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value)):fallback;
    const start=schedule.automatic?schedule.start_time:time(def.startAt,'09:00'),due=schedule.automatic?schedule.due_time:time(def.dueAt,'18:00');
    const next=checkedDefinition({...def,startAt:new Date(`${date}T${start}:00+05:30`).toISOString(),dueAt:new Date(`${due<start?shiftDay(date,1):date}T${due}:00+05:30`).toISOString()},outlet);
    insert(user,outlet,next,{id:createHash('sha256').update(schedule.id+':'+date).digest('hex'),scheduleId:schedule.id,date});
    return true;
  }
  function runAutomation() {
    let generated=0;
    const now=clock(),today=dayAt(now);
    for(const schedule of db.prepare('SELECT * FROM task_schedules WHERE active=1 AND automatic=1 ORDER BY created_at,id').all()) {
      if(generated>=100) break;
      try {
        const user=db.prepare('SELECT * FROM users WHERE id=? AND active=1').get(schedule.created_by);
        const business=db.prepare('SELECT business_id FROM outlets WHERE id=?').get(schedule.outlet_id);
        if(!ctx.taskRoutineAuthority?.(business?.business_id))continue;
        if(!user || !supervisor(user)) fail(403,'The routine creator needs an active owner or manager login.');
        const outlet=ctx.authorizeTaskRoutine(user,schedule.outlet_id);
        let count=0;
        ctx.transaction(db,()=>{
          let date=schedule.last_generated_date?shiftDay(schedule.last_generated_date,1):schedule.start_date;
          for(let visited=0;date<=today && date<=schedule.end_date && visited<32 && generated+count<100;date=shiftDay(date,1),visited++) {
            if(date===today && now<Date.parse(`${date}T${schedule.create_time}:00+05:30`)) break;
            if(occurrence(user,outlet,schedule,date)) count++;
            db.prepare("UPDATE task_schedules SET last_generated_date=?,last_error='' WHERE id=?").run(date,schedule.id);
          }
          db.prepare("UPDATE task_schedules SET last_error='' WHERE id=?").run(schedule.id);
        });
        generated+=count;
        if(count) ctx.taskRoutineChanged?.(user.business_id);
      } catch(error) {db.prepare('UPDATE task_schedules SET last_error=? WHERE id=?').run(String(error.message).slice(0,500),schedule.id);}
    }
    return {generated};
  }
  function route({ method, path, user, outlet, body, params }) {
    if (!path.startsWith("/api/tasks/workspace")) return;
    if (path === "/api/tasks/workspace" && method === "GET") {
      const manage = supervisor(user) && params?.get('self') !== '1',
        employee = ownEmployee(user, outlet),
        list = db
          .prepare(
            manage
              ? "SELECT * FROM tasks WHERE outlet_id=? ORDER BY created_at DESC"
              : "SELECT * FROM tasks WHERE outlet_id=? AND (assignee_id=? OR id IN (SELECT task_id FROM task_members WHERE employee_id=?)) ORDER BY created_at DESC",
          )
          .all(
            ...(manage
              ? [outlet.id]
              : [outlet.id, employee?.id || "", employee?.id || ""]),
          );
      const projects = db
        .prepare("SELECT * FROM task_projects WHERE outlet_id=? ORDER BY name")
        .all(outlet.id)
        .filter(
          (p) =>
            manage ||
            list.some((t) =>
              db
                .prepare(
                  "SELECT 1 FROM task_details WHERE id=? AND project_id=?",
                )
                .get(t.id, p.id),
            ),
        );
      return {
        manage,
        canWork: !!employee,
        tasks: list.map(shape),
        projects: projects.map(projectShape),
        employees: db
          .prepare(
            "SELECT e.id,e.name,e.department,e.active,EXISTS(SELECT 1 FROM employee_logins l JOIN users u ON u.id=l.user_id WHERE l.employee_id=e.id AND l.outlet_id=e.outlet_id AND u.active=1) AS hasLogin FROM employees e WHERE e.outlet_id=? AND e.active=1",
          )
          .all(outlet.id)
          .filter((e) => manage || e.id === employee?.id),
        templates: manage
          ? [
              ...builtins,
              ...db
                .prepare(
                  "SELECT * FROM task_templates WHERE outlet_id=? AND active=1",
                )
                .all(outlet.id)
                .map((t) => ({
                  id: t.id,
                  name: t.name,
                  definition: JSON.parse(t.definition_json),
                })),
            ]
          : [],
        schedules: manage
          ? db
              .prepare(
                "SELECT * FROM task_schedules WHERE outlet_id=?",
              )
              .all(outlet.id).map(row=>({...row,definition:JSON.parse(row.definition_json),automatic:!!row.automatic}))
          : [],
      };
    }
    if (path === "/api/tasks/workspace/projects" && method === "POST") {
      requireManager(user);
      return mutate(user, outlet, body, "task.project.saved", () => {
        const old = body.id
            ? d.scoped("task_projects", body.id, outlet.id)
            : null,
          id = old?.id || randomUUID();
        const name = text(body.name, "project name", 150),
          description = text(body.description || "", "description", 2000, true),
          category = text(body.category || "Daily operations", "category", 100),
          owner = body.ownerId || null;
        if (owner) d.scoped("employees", owner, outlet.id);
        if (!Array.isArray(body.tags || []) || (body.tags || []).length > 10)
          fail(400, "Use up to ten tags.");
        const tags = JSON.stringify(
            (body.tags || []).map((tag) => text(tag, "tag", 40)),
          ),
          active = body.active !== false;
        if (old)
          db.prepare(
            "UPDATE task_projects SET name=?,description=?,category=?,owner_id=?,tags_json=?,active=?,updated_at=? WHERE id=?",
          ).run(name, description, category, owner, tags, +active, d.now(), id);
        else
          db.prepare(
            "INSERT INTO task_projects VALUES (?,?,?,?,?,?,?,?,?,?,?)",
          ).run(
            id,
            outlet.id,
            name,
            description,
            category,
            owner,
            tags,
            +active,
            user.id,
            d.now(),
            d.now(),
          );
        return {
          project: projectShape(d.scoped("task_projects", id, outlet.id)),
        };
      });
    }
    if (path === "/api/tasks/workspace/tasks" && method === "POST") {
      requireManager(user);
      return mutate(user, outlet, body, "task.workspace.created", () => ({
        task: insert(user, outlet, checkedDefinition(body, outlet)),
      }));
    }
    if (path === "/api/tasks/workspace/templates" && method === "POST") {
      requireManager(user);
      return mutate(user, outlet, body, "task.template.created", () => {
        const def = checkedDefinition(body, outlet),
          id = randomUUID();
        db.prepare("INSERT INTO task_templates VALUES (?,?,?,?,?,?,?)").run(
          id,
          outlet.id,
          text(body.name || body.title, "template name", 150),
          JSON.stringify({
            ...def,
            checklist: def.checklist.map((s) => ({ ...s, done: false })),
            startAt: null,
            dueAt: null,
          }),
          1,
          user.id,
          d.now(),
        );
        return { id };
      });
    }
    if (path === "/api/tasks/workspace/schedules" && method === "POST") {
      requireManager(user);
      return mutate(user, outlet, body, "task.schedule.created", () => {
        const def = checkedDefinition({...body,ticketType:body.automatic ? 'routine' : body.ticketType}, outlet),
          from = d.date(body.from),
          to = body.automatic && !body.to ? '9999-12-31' : d.date(body.to);
        if (from > to || (!body.automatic && Date.parse(to) - Date.parse(from) > 366 * 86400000))
          fail(400, "Use an ordered schedule of at most one year.");
        const frequency = ctx.enumValue(
            body.frequency,
            ["daily", "weekly", "monthly"],
            "frequency",
          ),
          id = randomUUID();
        db.prepare("INSERT INTO task_schedules(id,outlet_id,definition_json,frequency,start_date,end_date,active,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?)").run(
          id,
          outlet.id,
          JSON.stringify(def),
          frequency,
          from,
          to,
          1,
          user.id,
          d.now(),
        );
        const time=(value,fallback)=>{const result=value||fallback;if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(result))fail(400,'Use a valid 24-hour routine time.');return result;};
        const create=time(body.createTime,'09:00'),start=time(body.startTime,create),due=time(body.dueTime,'18:00');
        if(start<create) fail(400,'Work start time must be at or after ticket creation time.');
        db.prepare('UPDATE task_schedules SET automatic=?,create_time=?,start_time=?,due_time=? WHERE id=?').run(body.automatic===true?1:0,create,start,due,id);
        return { id };
      });
    }
    const scheduleMatch=path.match(/^\/api\/tasks\/workspace\/schedules\/([^/]+)$/);
    if(scheduleMatch && method==='POST') {
      requireManager(user);
      return mutate(user,outlet,body,'task.schedule.updated',()=>{
        const row=d.scoped('task_schedules',scheduleMatch[1],outlet.id);
        if(typeof body.active!=='boolean')fail(400,'Choose whether this routine is active.');
        // Pausing skips paused dates. Existing tickets and their history remain available.
        db.prepare('UPDATE task_schedules SET active=?,last_generated_date=?,last_error=\'\' WHERE id=?').run(+body.active,body.active?shiftDay(dayAt(clock()),-1):row.last_generated_date,row.id);
        return {id:row.id,active:body.active};
      });
    }
    if (path === "/api/tasks/workspace/generate" && method === "POST") {
      requireManager(user);
      return mutate(user, outlet, body, "task.occurrences.generated", () => {
        const from = d.date(body.from),
          to = d.date(body.to);
        if (from > to || Date.parse(to) - Date.parse(from) > 31 * 86400000)
          fail(400, "Generate at most 32 days at once.");
        let generated = 0;
        const schedules = db
          .prepare(
            "SELECT * FROM task_schedules WHERE outlet_id=? AND active=1",
          )
          .all(outlet.id);
        if (schedules.length > 100)
          fail(409, "Generate a smaller set of schedules.");
        for (const schedule of schedules) {
          if(schedule.automatic) continue; // Automatic routines are created only by the scheduler at their configured time.
          for(let date=from;date<=to;date=shiftDay(date,1)) if(occurrence(user,outlet,schedule,date)) generated++;
        }
        return { generated };
      });
    }
    const match = path.match(
      /^\/api\/tasks\/workspace\/tasks\/([^/]+)(?:\/(comment|proof|checklist|status|edit|acknowledge))?$/,
    );
    if (!match) return;
    const task = taskFor(user, outlet, match[1]),
      operation = match[2];
    if (method === "GET" && !operation)
      return { task: shape(task), events: events(task.id) };
    if (method !== "POST" || !operation) return;
    return mutate(user, outlet, body, "task." + operation, () => {
      const detail = db
        .prepare("SELECT * FROM task_details WHERE id=?")
        .get(task.id);
      revision(body, detail);
      if (!detail)
        db.prepare(
          "INSERT INTO task_details(id,outlet_id,created_by) VALUES (?,?,?)",
        ).run(task.id, outlet.id, user.id);
      const steps = JSON.parse(detail?.checklist_json || "[]");
      if (operation === 'acknowledge') {
        if(task.status!=='assigned' || detail?.acknowledged_at) fail(409,'This ticket has already been acknowledged or started.');
        db.prepare('UPDATE task_details SET acknowledged_at=?,acknowledged_by=? WHERE id=?').run(d.now(),user.id,task.id);
        log(user,outlet,task.id,'acknowledged','Ticket acknowledged');
      } else if (operation === "comment") {
        log(
          user,
          outlet,
          task.id,
          "comment",
          text(body.message, "comment", 2000),
        );
      } else if (operation === "proof") {
        if (complete(task.status))
          fail(409, "Reopen this task before changing proof.");
        if (!steps.some((s) => s.id === body.stepId))
          fail(400, "Choose a checklist step.");
        if (
          db
            .prepare(
              "SELECT COUNT(*) n FROM task_events WHERE task_id=? AND kind='proof'",
            )
            .get(task.id).n >= 50
        )
          fail(409, "This task already has 50 proof images.");
        if (
          typeof body.imageBase64 !== "string" ||
          body.imageBase64.length > 420000
        )
          fail(413, "Use a proof image under 300 KB.");
        const image = validateReceiptImage(body, fail);
        log(
          user,
          outlet,
          task.id,
          "proof",
          `data:${image.mime};base64,${image.buffer.toString("base64")}`,
          body.stepId,
        );
      } else if (operation === "checklist") {
        if (complete(task.status))
          fail(409, "Reopen this task before changing checklist steps.");
        const step = steps.find((s) => s.id === body.stepId);
        if (!step || typeof body.done !== "boolean")
          fail(400, "Choose a valid checklist step.");
        if(detail?.requires_ack && task.status!=='in_progress')fail(409,'Start work before completing checklist steps.');
        if (body.value !== undefined) {
          if(step.answerType==='number' || step.answerType==='money') {
            if(body.value==='' || !Number.isFinite(Number(body.value)) || Number(body.value)<0 || Number(body.value)>1e10) fail(400,'Enter a valid non-negative checklist amount.');
            step.value=String(body.value);
          } else step.value=text(body.value,'checklist answer',500,true);
        }
        if(body.done && step.answerType && step.answerType!=='check' && !String(step.value||'').trim()) fail(409,'Enter the checklist answer before marking it complete.');
        step.done = body.done;
        db.prepare("UPDATE task_details SET checklist_json=? WHERE id=?").run(
          JSON.stringify(steps),
          task.id,
        );
        log(
          user,
          outlet,
          task.id,
          "checklist",
          `${step.done ? "Completed" : "Unchecked"}: ${step.label}`,
          step.id,
        );
      } else if (operation === "edit") {
        requireManager(user);
        if (complete(task.status))
          fail(409, "Reopen this task before editing it.");
        const def = checkedDefinition(body, outlet);
        db.prepare("DELETE FROM task_members WHERE task_id=?").run(task.id);
        for (const employeeId of def.assigneeIds)
          db.prepare("INSERT INTO task_members VALUES (?,?,?)").run(
            task.id,
            employeeId,
            outlet.id,
          );
        def.checklist = def.checklist.map((s) => ({
          ...s,
          value: steps.find(old=>old.id===s.id && old.label===s.label && (old.answerType||'check')===s.answerType)?.value || '',
          done:
            steps.find((old) => old.id === s.id && old.label === s.label)
              ?.done || false,
        }));
        db.prepare(
          "UPDATE tasks SET title=?,description=?,kind=?,department=?,assignee_id=?,due_at=? WHERE id=?",
        ).run(
          def.title,
          def.description,
          def.kind,
          def.department,
          def.assigneeId,
          def.dueAt,
          task.id,
        );
        db.prepare(
          "UPDATE task_details SET project_id=?,start_at=?,checklist_json=? WHERE id=?",
        ).run(
          def.projectId,
          def.startAt,
          JSON.stringify(def.checklist),
          task.id,
        );
        log(user, outlet, task.id, "edited", "Task details updated");
        db.prepare('UPDATE task_details SET completion_policy=? WHERE id=?').run(def.completionPolicy,task.id);
      } else if (operation === "status") {
        const next = ctx.enumValue(
          body.status,
          ["assigned", "in_progress", "done", "verified"],
          "status",
        );
        if(next==='in_progress' && detail?.requires_ack && !detail.acknowledged_at) fail(409,'Acknowledge the ticket before starting work.');
        if (next==='assigned') db.prepare('UPDATE task_details SET acknowledged_at=NULL,acknowledged_by=NULL,closed_at=NULL,closed_by=NULL WHERE id=?').run(task.id);
        if (
          next === "in_progress" &&
          detail?.start_at &&
          detail.start_at > d.now()
        )
          fail(409, "This task is scheduled for a later start time.");
        if (next !== task.status) {
          if (next === "assigned") {
            requireManager(user);
            if (!complete(task.status))
              fail(409, "Only completed work can be reopened.");
            log(
              user,
              outlet,
              task.id,
              "reopened",
              text(body.reason, "reopen reason", 500),
            );
            db.prepare(
              "UPDATE task_details SET checklist_json=? WHERE id=?",
            ).run(
              JSON.stringify(steps.map((s) => ({ ...s, done: false, value: '' }))),
              task.id,
            );
          } else if (next === "verified") {
            requireManager(user);
            if (task.status !== "done")
              fail(409, "Complete work before verification.");
          } else if (!(
            (task.status === "assigned" && next === "in_progress") ||
            (task.status === "in_progress" && next === "done")
          ))
            fail(
              409,
              "Start the task, complete it, then request supervisor verification.",
            );
          if (next === "done") {
            assertTaskCompletion(db, fail, task.id);
            ctx.recordActivity?.(
              user,
              outlet.id,
              "task.completed",
              task.id,
              d.now(),
            );
          }
          if(next==='verified' || (next==='done' && detail?.completion_policy==='auto')) {
            db.prepare('UPDATE task_details SET closed_at=?,closed_by=? WHERE id=?').run(d.now(),user.id,task.id);
            log(user,outlet,task.id,'closed',next==='verified'?'Reviewed and closed by supervisor':'Required work completed; ticket closed automatically');
          }
          db.prepare("UPDATE tasks SET status=? WHERE id=?").run(next, task.id);
          log(user, outlet, task.id, "status", next);
        }
      }
      db.prepare("UPDATE task_details SET revision=revision+1 WHERE id=?").run(
        task.id,
      );
      db.prepare("UPDATE tasks SET updated_at=? WHERE id=?").run(
        d.now(),
        task.id,
      );
      return {
        task: shape(d.scoped("tasks", task.id, outlet.id)),
        events: events(task.id),
      };
    });
  }
  route.runAutomation=runAutomation;
  return route;
}
