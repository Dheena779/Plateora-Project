import React, {useState} from "react";
import { useWorkspace, WorkspaceState } from "./WorkspaceKit.jsx";
import { currentAttendancePosition } from "./attendance-location.js";
import { csvRows } from "../server/csv.mjs";
import { downloadCsv } from "./business-data.js";

export function AttendanceLocationSettings({data,api,onNotice,canWrite}) {
  const outletId=data.outlet.id;
  const remote=useWorkspace(api,"/api/team/location?outletId="+encodeURIComponent(outletId));
  if (!remote.value) return <WorkspaceState remote={remote}/>;
  return <LocationForm key={JSON.stringify(remote.value)} saved={remote.value} {...{data,api,onNotice,canWrite}}/>;
}
function LocationForm({saved,data,api,onNotice,canWrite}) {
  const [form,setForm]=useState({enabled:saved.enabled,latitude:saved.latitude ?? "",longitude:saved.longitude ?? "",radius:saved.radius});
  const [busy,setBusy]=useState(false), [error,setError]=useState(""), [quality,setQuality]=useState("");
  function update(event) {
    const {name,type,checked,value}=event.target;
    setForm(current=>({...current,[name]:type==="checkbox" ? checked : value}));
  }
  async function locate() {
    setBusy(true);setError("");setQuality("");
    try {
      const {latitude,longitude,accuracy}=await currentAttendancePosition();
      setForm(state=>({...state,latitude:latitude.toFixed(6),longitude:longitude.toFixed(6)}));
      setQuality("Reported accuracy: "+Math.ceil(accuracy)+" m. Confirm the pin before saving.");
    } catch (err) {setError(err.message);}
    finally {setBusy(false);}
  }
  async function save(event) {
    event.preventDefault();
    if (!canWrite || busy) return;
    setBusy(true);setError("");
    try {
      const settings=await api("/api/team/location",{method:"POST",body:{
        outletId:data.outlet.id,enabled:form.enabled,radius:Number(form.radius),
        latitude:form.latitude==="" ? undefined : Number(form.latitude),
        longitude:form.longitude==="" ? undefined : Number(form.longitude),
      }});
      setForm(settings);
      onNotice("Attendance location saved.");
    } catch (err) {setError(err.message);}
    finally {setBusy(false);}
  }
  return <form className="admin-panel attendance-location-form" onSubmit={save}>
    <h3>Clock-in and clock-out location</h3>
    <p>{data.outlet.address || data.outlet.name}</p>
    <p className="inline-note">Set the outlet pin using your device while on site, or enter coordinates from a map. The address is shown for reference.</p>
    <label className="op-checkbox"><input type="checkbox" name="enabled" checked={form.enabled} disabled={!canWrite || busy} onChange={update}/>Require staff to be at this outlet for app punches</label>
    <div className="op-form-grid">
      <label className="field">Latitude<input name="latitude" type="number" step="any" min="-90" max="90" required={form.enabled} disabled={!canWrite || busy} value={form.latitude} onChange={update}/></label>
      <label className="field">Longitude<input name="longitude" type="number" step="any" min="-180" max="180" required={form.enabled} disabled={!canWrite || busy} value={form.longitude} onChange={update}/></label>
      <label className="field">Radius (metres)<input name="radius" type="number" min="25" max="1000" required disabled={!canWrite || busy} value={form.radius} onChange={update}/></label>
    </div>
    {quality && <p role="status">{quality}</p>}
    {error && <p className="error-message" role="alert">{error}</p>}
    {canWrite && <div className="op-inline-actions">
      <button className="button secondary" type="button" disabled={busy} onClick={locate}>Use my current location</button>
      <button className="button primary" type="submit" disabled={busy}>Save attendance location</button>
    </div>}
  </form>;
}

function parsePunchFile(contents) {
  const [header,...records]=csvRows(contents).map(row=>row.cells);
  const expected=["employee_code","timestamp","punch"];
  const names=header?.map(field=>field.trim().toLowerCase());
  if (!names || names.length!==3 || expected.some(field=>!names.includes(field))) throw new Error("Use the three columns in the Plateora punch template.");
  const rows=records.filter(row=>row.some(value=>value.trim()));
  if (!rows.length || rows.length>500 || rows.some(row=>row.length!==3)) throw new Error("Choose a file with 1 to 500 rows and three columns per row.");
  return rows.map(row=>({code:row[names.indexOf("employee_code")].trim(),timestamp:row[names.indexOf("timestamp")].trim(),direction:row[names.indexOf("punch")].trim().toLowerCase()}));
}
const punchTime=new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kolkata"});
export function AttendancePunchRegister({api,outletId,employees,canWrite,onNotice}) {
  const remote=useWorkspace(api,"/api/team/punches?outletId="+encodeURIComponent(outletId));
  const [employeeId,setEmployeeId]=useState(""),[code,setCode]=useState(""),[terminal,setTerminal]=useState("");
  const [events,setEvents]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState(""),[result,setResult]=useState("");
  const [filter,setFilter]=useState("all");
  async function send(event,path,body,message) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);setError("");setResult("");
    try {
      const response=await api(path,{method:"POST",body:{outletId,...body}});
      if (message) onNotice(message);
      else setResult(response.applied+" recorded · "+response.duplicate+" already recorded · "+response.review+" need review");
      remote.refresh();
    } catch (err) {setError(err.message);}
    finally {setBusy(false);}
  }
  if (!remote.value) return <WorkspaceState remote={remote}/>;
  const visible=remote.value.events.filter(row=>filter==="all" || row.source===filter || filter==="review" && row.status==="review");
  return <div className="attendance-punch-content">
    {canWrite && <div className="op-form-grid">
      <form className="admin-panel attendance-location-form" onSubmit={event=>send(event,"/api/team/punches/link",{employeeId,code},"Device code saved.")}>
        <h3>Link a device employee code</h3>
        <label className="field">Employee<select aria-label="Employee" value={employeeId} required disabled={busy} onChange={event=>{
          const id=event.target.value;setEmployeeId(id);setCode(remote.value.links.find(link=>link.employeeId===id)?.code || "");
        }}><option value="">Choose employee</option>{employees.filter(row=>row.active).map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
        <label className="field">Device employee code<input value={code} required maxLength={80} disabled={busy} onChange={event=>setCode(event.target.value)}/></label>
        <div><button className="button secondary" disabled={busy}>Save device code</button></div>
      </form>
      <form className="admin-panel attendance-location-form" onSubmit={event=>send(event,"/api/team/punches/import",{terminal,events})}>
        <h3>Import machine punches</h3>
        <p className="inline-note">Use the same terminal name for repeat uploads. Use in or out and include a time zone, for example 2026-12-01T09:00:00+05:30.</p>
        <label className="field">Terminal name<input value={terminal} required maxLength={80} disabled={busy} onChange={event=>setTerminal(event.target.value)}/></label>
        <label className="field">Punch CSV<input type="file" accept=".csv,text/csv" disabled={busy} onChange={async event=>{
          const file=event.target.files?.[0];setEvents([]);setError("");setResult("");
          if (!file) return;
          try {
            if (file.size>256000) throw new Error("Choose a CSV under 256 KB.");
            setEvents(parsePunchFile(await file.text()));
          } catch (err) {setError(err.message);}
        }}/></label>
        <div className="op-inline-actions">
          <button className="button secondary" type="button" onClick={()=>downloadCsv("plateora-punch-template.csv",["employee_code","timestamp","punch"],[])}>Download template</button>
          <button className="button primary" disabled={busy || !events.length}>Import {events.length || ""} punches</button>
        </div>
      </form>
    </div>}
    {error && <p className="error-message" role="alert">{error}</p>}
    {result && <p role="status">{result}</p>}
    <div className="op-inline-actions"><label className="field">Punch source or status<select value={filter} onChange={event=>setFilter(event.target.value)}>
      <option value="all">All punches</option><option value="terminal">Machine</option><option value="app">App</option><option value="supervisor">Supervisor</option><option value="review">Needs review</option>
    </select></label></div>
    {visible.length ? <div className="table-scroll"><table className="data-table"><thead><tr>{["Employee","Time (India)","Punch","Source","Result"].map(title=><th key={title} scope="col">{title}</th>)}</tr></thead>
      <tbody>{visible.map(row=><tr key={row.id}><td>{row.name || row.code || "—"}</td><td>{punchTime.format(new Date(row.timestamp))}</td><td>{row.direction==="in" ? "Clock in" : "Clock out"}</td>
        <td>{row.source==="terminal" ? "Machine · "+row.terminal : row.source==="app" ? "App" : "Supervisor"}</td>
        <td>{row.status==="review" ? "Needs review · "+row.detail : row.detail || "Recorded"}</td></tr>)}</tbody></table></div>
      : <p className="inline-note">No matching punches.</p>}
  </div>;
}
