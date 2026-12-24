import {randomUUID} from "node:crypto";

const inBounds = (value, min, max) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;

export function createPunches(ctx, domain, {teamWriter, supervisor, rememberEmployeeIdentity}) {
  const {db, fail, text, enumValue, transaction, localDate, audit} = ctx;
  const location = db.prepare("SELECT * FROM attendance_locations WHERE outlet_id=?");
  const required = id => Boolean(location.get(id)?.enabled);
  function verifyLocation(outletId, position, timestamp) {
    const rule = location.get(outletId);
    if (!rule?.enabled) return "";
    const now = Date.parse(timestamp);
    if (!position || !inBounds(position.latitude,-90,90) || !inBounds(position.longitude,-180,180) ||
        !inBounds(position.accuracy,0,100000) || !inBounds(position.capturedAt,now-90000,now+10000))
      fail(400,"Share a current location to clock in or out.");
    const radians = Math.PI/180;
    const dLat = (position.latitude-rule.latitude)*radians;
    const dLng = (position.longitude-rule.longitude)*radians;
    const a = Math.sin(dLat/2)**2 + Math.cos(rule.latitude*radians)*Math.cos(position.latitude*radians)*Math.sin(dLng/2)**2;
    const distance = 12742000*Math.asin(Math.sqrt(Math.min(1,a)));
    if (distance>rule.radius_m) fail(403,"You are outside this outlet’s attendance area.");
    if (position.accuracy>Math.min(75,rule.radius_m/2) || distance+position.accuracy>rule.radius_m)
      fail(422,"Your location is too imprecise to confirm you are on site. Move closer to the outlet pin and try again.");
    return "Within outlet area · accuracy "+Math.ceil(position.accuracy)+" m";
  }

  const insert = db.prepare("INSERT INTO attendance_punches VALUES (?,?,?,?,?,?,?,?,?,?,?)");
  function recordApp(outletId, employeeId, self, timestamp, direction, note, attendanceId) {
    insert.run(randomUUID(),outletId,employeeId,self ? "app" : "supervisor","","",timestamp,direction,"applied",note,attendanceId);
  }
  function applyTerminal(outletId, employee, event) {
    if (!employee) return {detail:"Link this device code to an active employee."};
    const date=localDate(event.timestamp);
    const active=db.prepare("SELECT * FROM attendance WHERE outlet_id=? AND employee_id=? AND clock_out IS NULL ORDER BY clock_in DESC LIMIT 1").get(outletId,employee.id);
    if (event.direction==="in") {
      const conflict=db.prepare("SELECT 1 FROM attendance WHERE outlet_id=? AND employee_id=? AND (date=? OR (clock_in<=? AND clock_out>?))")
        .get(outletId,employee.id,date,event.timestamp,event.timestamp);
      if (conflict || active) return {detail:"There is already attendance for this date or an open shift."};
      const id=randomUUID();
      db.prepare("INSERT INTO attendance VALUES (?,?,?,?,?,NULL,0,NULL,'present')").run(id,outletId,employee.id,date,event.timestamp);
      return {id,detail:"Clock-in recorded."};
    }
    if (!active || active.break_started_at || event.timestamp<=active.clock_in ||
        Date.parse(event.timestamp)-Date.parse(active.clock_in)>86400000)
      return {detail:"Could not match an open shift. Review the attendance record."};
    if (db.prepare("SELECT 1 FROM attendance WHERE outlet_id=? AND employee_id=? AND clock_in>? AND clock_in<?")
      .get(outletId,employee.id,active.clock_in,event.timestamp)) return {detail:"The shift overlaps another attendance record."};
    db.prepare("UPDATE attendance SET clock_out=?,status='completed' WHERE id=?").run(event.timestamp,active.id);
    return {id:active.id,detail:"Clock-out recorded."};
  }
  function importEvents(body, outlet, user) {
    const terminal=text(body.terminal,"terminal name",80);
    if (!Array.isArray(body.events) || !body.events.length || body.events.length>500)
      fail(400,"Import between 1 and 500 punch rows.");
    const now=domain.now();
    const events=body.events.map((row,index)=>{
      const code=text(row?.code,"employee code on row "+(index+2),80);
      const direction=enumValue(row?.direction,["in","out"],"punch on row "+(index+2));
      if (typeof row?.timestamp!=="string" ||
          !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{3})?(?:Z|[+-][0-9]{2}:[0-9]{2})$/.test(row.timestamp))
        fail(400,"Use an ISO timestamp with a time zone on row "+(index+2)+".");
      domain.date(row.timestamp.slice(0,10));
      const timestamp=domain.iso(row.timestamp);
      if (timestamp>now) fail(400,"A machine punch cannot be in the future.");
      return {code,direction,timestamp};
    }).sort((a,b)=>a.timestamp.localeCompare(b.timestamp));
    let applied=0, duplicate=0, review=0;
    for (const event of events) {
      const previous=db.prepare("SELECT id,status FROM attendance_punches WHERE outlet_id=? AND source='terminal' AND terminal=? AND device_code=? AND punched_at=? AND direction=?")
        .get(outlet.id,terminal,event.code,event.timestamp,event.direction);
      if (previous?.status==="applied") { duplicate++; continue; }
      const employee=db.prepare("SELECT e.* FROM employees e JOIN attendance_terminal_links l ON l.employee_id=e.id AND l.outlet_id=e.outlet_id WHERE l.outlet_id=? AND l.device_code=? AND e.active=1")
        .get(outlet.id,event.code);
      const result=applyTerminal(outlet.id,employee,event);
      const status=result.id ? "applied" : "review";
      if (result.id) { applied++; rememberEmployeeIdentity(employee); } else review++;
      if (previous) db.prepare("UPDATE attendance_punches SET employee_id=?,status=?,detail=?,attendance_id=? WHERE id=?")
        .run(employee?.id ?? null,status,result.detail,result.id ?? null,previous.id);
      else insert.run(randomUUID(),outlet.id,employee?.id ?? null,"terminal",terminal,event.code,event.timestamp,event.direction,status,result.detail,result.id ?? null);
    }
    audit(user,outlet.id,"attendance.terminal.import",terminal);
    return {applied,duplicate,review};
  }
  function handle({method,path,body,user,outlet}) {
    if (!["/api/team/location","/api/team/punches","/api/team/punches/link","/api/team/punches/import"].includes(path)) return;
    if (!supervisor(user)) fail(403,"Supervisor access is required to manage punches.");
    if (method==="GET" && path==="/api/team/location") {
      const row=location.get(outlet.id);
      return row ? {enabled:Boolean(row.enabled),latitude:row.latitude,longitude:row.longitude,radius:row.radius_m} : {enabled:false,radius:100};
    }
    if (method==="GET" && path==="/api/team/punches") return {
      links:db.prepare("SELECT employee_id AS employeeId,device_code AS code FROM attendance_terminal_links WHERE outlet_id=? ORDER BY device_code").all(outlet.id),
      events:db.prepare("SELECT p.id,e.name,p.source,p.terminal,p.device_code AS code,p.punched_at AS timestamp,p.direction,p.status,p.detail FROM attendance_punches p LEFT JOIN employees e ON e.id=p.employee_id WHERE p.outlet_id=? ORDER BY p.punched_at DESC,p.id LIMIT 250").all(outlet.id),
    };
    if (method!=="POST" || path==="/api/team/punches") fail(405,"Choose a supported attendance action.");
    if (!teamWriter(user)) fail(403,"Attendance write access is required.");
    return transaction(db,()=>{
      if (path==="/api/team/location") {
        const prior=location.get(outlet.id);
        const latitude=body.enabled===false ? body.latitude ?? prior?.latitude ?? 0 : body.latitude;
        const longitude=body.enabled===false ? body.longitude ?? prior?.longitude ?? 0 : body.longitude;
        const radius=body.radius ?? prior?.radius_m ?? 100;
        if (typeof body.enabled!=="boolean" || !inBounds(latitude,-90,90) || !inBounds(longitude,-180,180) ||
            !Number.isInteger(radius) || !inBounds(radius,25,1000))
          fail(400,"Set a valid map pin and a radius from 25 to 1,000 metres.");
        db.prepare("INSERT INTO attendance_locations VALUES (?,?,?,?,?) ON CONFLICT(outlet_id) DO UPDATE SET enabled=excluded.enabled,latitude=excluded.latitude,longitude=excluded.longitude,radius_m=excluded.radius_m")
          .run(outlet.id,Number(body.enabled),latitude,longitude,radius);
        audit(user,outlet.id,"attendance.location.updated",outlet.id);
        return {enabled:body.enabled,latitude,longitude,radius};
      }
      if (path==="/api/team/punches/link") {
        const employee=domain.scoped("employees",body.employeeId,outlet.id), code=text(body.code,"device employee code",80);
        const linked=db.prepare("SELECT employee_id FROM attendance_terminal_links WHERE outlet_id=? AND device_code=?").get(outlet.id,code);
        const historical=db.prepare("SELECT 1 FROM attendance_punches WHERE outlet_id=? AND source='terminal' AND device_code=? AND status='applied' AND employee_id<>?")
          .get(outlet.id,code,employee.id);
        if ((linked && linked.employee_id!==employee.id) || historical) fail(409,"This code belongs to another employee at this outlet.");
        db.prepare("INSERT INTO attendance_terminal_links VALUES (?,?,?,?) ON CONFLICT(outlet_id,employee_id) DO UPDATE SET device_code=excluded.device_code")
          .run(randomUUID(),outlet.id,employee.id,code);
        audit(user,outlet.id,"attendance.terminal.link",employee.id);
        return {code,employeeId:employee.id};
      }
      return importEvents(body,outlet,user);
    });
  }
  return {required,verifyLocation,recordApp,handle};
}
