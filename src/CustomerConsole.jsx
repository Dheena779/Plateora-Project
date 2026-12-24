import AdaptiveActions from "./AdaptiveActions.jsx";
import React,{useEffect,useState} from 'react';
import {ArrowLeft,Search} from 'lucide-react';
import {Modal,Spinner,money} from './ui.jsx';
import {planName} from '../server/plan-features.mjs';
import {SERVICE_TEMPLATES} from '../server/service-templates.mjs';
import DateRangePicker from './DateRangePicker.jsx';
import RestaurantAccountActions from './RestaurantAccountActions.jsx';
import DevicePolicyForm from './DevicePolicyForm.jsx';
import OwnerPasswordReset from './OwnerPasswordReset.jsx';
import {downloadRestaurantData} from './RestaurantProfile.jsx';
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const sections = [
  ['overview','Overview','restaurant setup business owner username outlet address service template workflow reporting date sales'],
  ['accounts','Owner accounts','edit business username email login password reset credentials'],
  ['license','Licence & payments','license plan expiry renewal activation code invoice purchase payment'],
  ['devices','Devices','registration offline revoke device'],
  ['workspace','Restaurant workspace','open owner dashboard support reason read-only'],
  ['data','Data & export','download restaurant data backup menu inventory expenses records'],
];
const serviceName = workflow => SERVICE_TEMPLATES.find(template => template.id === workflow)?.label ||
  (workflow === 'counter' ? 'Counter pickup for dine-in' : '—');
const outletDetails = (restaurant, data) => (data?.outlets || restaurant.outlets).map(outlet => ({
  ...restaurant.outlets.find(row => row.id === outlet.id), ...outlet,
}));

function ConsoleSearch({restaurant, data, disabled, onSelect}) {
  const [query, setQuery] = useState('');
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const entries = [
    {section:'overview', title:'Service template', details:outletDetails(restaurant, data).map(outlet => serviceName(outlet.serviceWorkflow)).join(' · '), target:'customer-setup-outlets'},
    {section:'overview', title:restaurant.name, details:'Restaurant business name', target:'customer-setup'},
    {section:'license', title:'Licence plan', details:[(restaurant.license.planName || planName(restaurant.license.plan,restaurant.license.workspace)), restaurant.license.effectiveStatus,
      restaurant.license.validUntil].filter(Boolean).join(' · '), keywords:'license status expiry valid through'},
    ...restaurant.owners.map(owner => ({section:'overview', title:owner.name, details:[owner.username, owner.email].filter(Boolean).join(' · '), keywords:'owner username contact email', target:'customer-setup-owners'})),
    ...outletDetails(restaurant, data).map(outlet => ({section:'overview', title:outlet.name, details:[outlet.code, outlet.address, serviceName(outlet.serviceWorkflow)].filter(Boolean).join(' · '), keywords:'outlet code address service template', target:'customer-setup-outlets'})),
    ...sections.map(([section,title,keywords]) => ({section,title,keywords})),
    ...(data?.devices || []).map(device => ({section:'devices', title:device.name, details:device.kind, keywords:'device computer'})),
    ...(data?.users || []).filter(user => user.role !== 'owner').map(user => ({section:'overview', title:user.name, details:[user.username, user.email, user.role].filter(Boolean).join(' · '), keywords:'staff user login', target:'customer-users'})),
    ...(data?.orders || []).map(order => ({section:'overview', title:order.number, details:money(order.totalPaise), keywords:'paid order bill', target:'customer-paid-bills'})),
    ...(data?.purchases || []).map(purchase => ({section:'license', title:purchase.reference || 'Software payment',
      details:`${money(purchase.amountPaise)} · ${purchase.method}`, keywords:'software purchase payment'})),
  ];
  const matches = words.length ? entries.filter(({title,details,keywords}) => {
    const value = [title,details,keywords].join(' ').toLowerCase();
    return words.every(word => value.includes(word));
  }).slice(0, 10) : [];
  function open(result) { setQuery(''); onSelect(result); }
  return <form className="customer-console-search" role="search" aria-label="Restaurant account" onSubmit={event=>{
    event.preventDefault();
    if (!disabled && matches.length) open(matches[0]);
  }}>
    <label className="search-control"><Search size={17} aria-hidden="true"/>
      <input type="search" placeholder="Search restaurant account" aria-label="Search restaurant account" value={query} disabled={disabled}
        onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{
          if (event.key === 'Escape' && query) {event.stopPropagation();setQuery('');}
        }}/>
    </label>
    {words.length > 0 && <div className="customer-search-results">
      {matches.length ? <ul aria-label="Matching account details">{matches.map((result,index) => (
        <li key={index}><button type="button" disabled={disabled} onClick={()=>open(result)}>
          <strong>{result.title}</strong>{result.details && <small>{result.details}</small>}
        </button></li>
      ))}</ul> : <p role="status">No matching account details.</p>}
    </div>}
  </form>;
}

function SetupFields({fields}) {
  return <dl className="customer-setup-fields">{fields.map(([label, value]) => <div key={label}>
    <dt>{label}</dt><dd>{value}</dd>
  </div>)}</dl>;
}

function RestaurantSetupDetails({restaurant, data}) {
  const outlets = outletDetails(restaurant, data);
  return <section id="customer-setup" tabIndex={-1} className="customer-setup" aria-label="Restaurant setup details">
    <h2>Restaurant setup</h2>
    <SetupFields fields={[
      ['Restaurant business name', restaurant.name],
      ['Licence plan', (restaurant.license.planName || planName(restaurant.license.plan,restaurant.license.workspace)) || 'Unassigned'],
      ['Licence status', restaurant.license.effectiveStatus],
      ['Licence valid through', restaurant.license.validUntil || '—'],
    ]}/>
    <h3 id="customer-setup-owners" tabIndex={-1}>Owner accounts</h3>
    {restaurant.owners.length ? restaurant.owners.map(owner => <SetupFields key={owner.id} fields={[
      ['Owner full name', owner.name],
      ['Owner username', owner.username || '—'],
      ['Contact email address', owner.email || '—'],
      ['Initial password status', owner.mustChangePassword ? 'Password change required' : 'Password set'],
    ]}/>) : <p>No owner account.</p>}
    <h3 id="customer-setup-outlets" tabIndex={-1}>Outlets</h3>
    {outlets.length ? outlets.map((outlet, index) => <SetupFields key={outlet.id} fields={[
      [index === 0 ? 'First outlet name' : 'Outlet name', outlet.name],
      ['Outlet code', outlet.code || '—'],
      ['Outlet address', outlet.address || '—'],
      ['Service template', serviceName(outlet.serviceWorkflow)],
    ]}/>) : <p>No outlets.</p>}
  </section>;
}

export default function CustomerConsole({restaurant,activeSection,onSection:setSection,api,onClose,onOpen,onChanged,onAccountSaved,onManageLicense,refreshKey=0}){
 const section=sections.some(([id])=>id===activeSection)?activeSection:'overview';
 const [overview,setOverview]=useState(null),[details,setDetails]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[issued,setIssued]=useState(null),[version,setVersion]=useState(0),[form,setForm]=useState({amount:'',method:'cash',reference:'',offlineDays:7,paymentReceived:false}),[reason,setReason]=useState('');
 const data=overview&&details?{...overview,...details}:null;
 const [jump,setJump]=useState(null);
 useEffect(()=>{
   if (!jump) return;
   const target = document.getElementById(jump.target || 'customer-tab-' + jump.section);
   target?.focus({preventScroll:true});
   target?.scrollIntoView({block:'nearest'});
 },[jump]);
 const [range,setRange]=useState({from:today().slice(0,7)+'-01',to:today()}),[preset,setPreset]=useState('month'),base=`/api/platform/restaurants/${restaurant.id}`;
 useEffect(()=>{
   const controller=new AbortController();
   setError('');
   api(base+'/overview?'+new URLSearchParams(range),{signal:controller.signal})
     .then(value=>{if(!controller.signal.aborted)setOverview(value);})
     .catch(failure=>{if(!controller.signal.aborted)setError(failure.message);});
   return ()=>controller.abort();
 },[api,base,version,refreshKey,range.from,range.to]);
 useEffect(()=>{
   const controller=new AbortController();
   const get=path=>api(path,{signal:controller.signal});
   Promise.all([get(base+'/devices'),get(base+'/purchases'),get('/api/platform/activation-server'),get(base+'/device-policy')])
     .then(([devices,purchases,activationServer,devicePolicy])=>{
       if(!controller.signal.aborted)setDetails({...devices,...purchases,activationServer,devicePolicy});
     })
     .catch(failure=>{if(!controller.signal.aborted)setError(failure.message);});
   return ()=>controller.abort();
 },[api,base,version,refreshKey]);
 async function action(fn){if(busy)return;setBusy(true);setError('');try{await fn();}catch(e){setError(e.message);}finally{setBusy(false);}}
 function issue(event){event.preventDefault();action(async()=>{setIssued(await api(base+'/activation-codes',{method:'POST',body:{...form,amountPaise:Math.round(Number(form.amount)*100),offlineDays:Number(form.offlineDays)}}));setVersion(v=>v+1);});}
 function revoke(device){if(window.confirm(`Revoke access for ${device.name}? Offline devices receive changes on reconnect or lease expiry.`))action(async()=>{await api(base+`/devices/${device.id}/revoke`,{method:'POST',body:{}});setVersion(v=>v+1);});}
 return <main className="customer-page"><header className="customer-page-heading"><button className="button secondary" disabled={busy} onClick={onClose}><ArrowLeft size={15} aria-hidden="true"/>Back</button><div><span>Restaurant account</span><h1>{restaurant.name}</h1><p>Manage the restaurant, licence, devices and workspace access.</p></div><button className="button primary customer-preview" disabled={busy||!restaurant.owners.length} onClick={()=>action(async()=>onOpen(await api(base+'/support',{method:'POST',body:{reason:'Application owner reviewed restaurant workspace'}})))}>View owner dashboard</button></header><div className="license-console"><div className="customer-console-toolbar"><AdaptiveActions className="adaptive-nav customer-tabs" aria-label="Customer console sections" as="nav" moreLabel="More account sections">{sections.map(([id,label])=><button className="button secondary" id={'customer-tab-'+id} aria-pressed={section===id} disabled={busy} key={id} onClick={()=>setSection(id)}>{label}</button>)}</AdaptiveActions><ConsoleSearch {...{restaurant,data}} disabled={busy} onSelect={result=>{setSection(result.section);setJump(result);}}/></div>{error&&<p role="alert" className="error-message">{error}</p>}
 {section==='overview'&&<><RestaurantSetupDetails {...{restaurant,data}}/><div className="platform-actions"><button className="button secondary" onClick={()=>setSection('accounts')}>Edit account setup</button></div><div className="master-range"><span>Reporting period · India time</span><DateRangePicker
   range={[range.from,range.to]} preset={preset} setPreset={setPreset}
   setRange={([from,to])=>setRange({from,to})} triggerLabel="Choose customer reporting dates"/></div>{!data?<Spinner label="Loading restaurant records…"/>:<><div className="admin-detail-grid">{[['Paid orders',data.summary.paidOrders],['Gross billed',money(data.summary.grossBilledPaise)],['Credits',money(data.summary.creditedPaise)],['Net billed',money(data.summary.netBilledPaise)],['Net tax',money(data.summary.netTaxPaise)]].map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div><p>Last cloud sync: {data.sync?.lastSyncAt?new Date(data.sync.lastSyncAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'No hub sync yet'}. Totals show records received by this server.</p><h3 id="customer-users" tabIndex={-1}>Users & roles</h3><div className="platform-table-wrap"><table className="data-table"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Login</th></tr></thead><tbody>{data.users.map(user=><tr key={user.id}><td>{user.name}</td><td>{user.email}</td><td>{user.role}</td><td>{user.active?'Enabled':'Disabled'}</td></tr>)}</tbody></table></div><h3 id="customer-paid-bills" tabIndex={-1}>Recent paid bills</h3>{data.orders.length?data.orders.map(order=><p key={order.id}>{order.number} · {money(order.totalPaise)} · {new Date(order.paidAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})}</p>):<p>No paid bills in this period.</p>}</>}</>}
 {section==='accounts'&&<><RestaurantAccountActions restaurant={restaurant} api={api} onChanged={onChanged} onSaved={onAccountSaved} onBusyChange={setBusy}/><OwnerPasswordReset restaurant={restaurant} api={api} onDone={onChanged} onBusyChange={setBusy}/></>}
 {section==='devices'&&<>{data?.devicePolicy&&<DevicePolicyForm key={version} api={api} base={base} initial={data.devicePolicy} onSaved={()=>setVersion(v=>v+1)}/>}<h3>Registered computers & devices</h3>{!data?<Spinner label="Loading devices…"/>:data.devices.length?data.devices.map(device=><div className="platform-actions" key={device.id}><span>{device.name} · {device.kind} · {device.revoked?'Revoked':'Active'}</span>{!device.revoked&&<button className="button secondary" disabled={busy} onClick={()=>revoke(device)}>Revoke device</button>}</div>):<p>No activated devices.</p>}<p>Revocation takes effect on the device's next server contact or when its signed offline lease expires.</p></>}
 {section==='workspace'&&<><h3>Restaurant workspace access</h3><p>Open dashboard, menu, orders, tables, kitchen, inventory, purchases, expenses, reports and user management in the selected restaurant workspace. This view starts read-only. Edit access requires confirmation and a reason. Support access expires after 15 minutes and is recorded in administrator activity. For restaurants with a primary hub, this cloud workspace displays synchronized records; operational changes must be made on the hub.</p><label className="field">Support reason<input aria-label="Support reason" required value={reason} maxLength={500} onChange={event=>setReason(event.target.value)}/></label><button className="button primary" disabled={busy||!reason.trim()} onClick={()=>action(async()=>onOpen(await api(base+'/support',{method:'POST',body:{reason}})))}>Open restaurant workspace</button></>}
 {section==='data'&&<><h3>Restaurant data export</h3><p>Download this restaurant's menu, orders, inventory, purchases, expenses and employee records. Password hashes, sessions and private activation secrets are excluded.</p><button className="button secondary" disabled={busy} onClick={()=>action(async()=>downloadRestaurantData(await api(base+'/export')))}>Download restaurant data</button></>}
 {section==='license'&&<><div className="platform-notice"><strong>Plateora account-based licensing</strong><p>Create the owner account, set an active licence and expiry, then share their sign-in credentials. The configured installer finds this restaurant automatically. New customers use Activate Plateora; returning owners can restore their synced restaurant. No serial number or public key entry is required.</p></div>{data&&!data.activationServer?.customerAddress&&<p className="error-message" role="status">Remote customer activation needs a reachable HTTPS central server. This local admin installation has no customer server address configured. Existing accounts and licence keys must be migrated to the hosted server before sharing activation details.</p>}<h3>Licence controls</h3><p>{(restaurant.license.planName || planName(restaurant.license.plan,restaurant.license.workspace))} · {restaurant.license.effectiveStatus} · Valid through {restaurant.license.validUntil||'Local pilot'}</p>{!restaurant.legacyLocal&&<button className="button secondary" disabled={busy} onClick={onManageLicense}>Manage licence</button>}<h3>Software purchase history</h3>{!data?<Spinner label="Loading purchases…"/>:data.purchases.length?data.purchases.map(row=><p key={row.id}>{new Date(row.createdAt).toLocaleDateString('en-IN',{timeZone:'Asia/Kolkata'})} · {money(row.amountPaise)} · {row.method} · {row.reference||'No reference'}</p>):<p>No software payments recorded.</p>}
 {!restaurant.legacyLocal&&<><h3>Legacy activation codes</h3><p>New configured installers use owner sign-in and account licensing. Generate a code only for older installations that still use manual activation.</p>{issued?<div role="status" className="platform-notice"><p>Copy these details now. The activation code is shown only once.</p><label className="field">Activation code<input aria-label="Issued activation code" readOnly value={issued.activationCode}/></label><label className="field">Licence authority public key<textarea aria-label="Issued authority public key" rows={4} readOnly value={issued.publicKey}/></label><p>Central server: {data?.activationServer?.serverUrl||"Hosted HTTPS server is not configured yet. Do not give customers this computer’s localhost address."}</p></div>:<form className="platform-password-form" onSubmit={issue}><div className="platform-form-grid"><label className="field">Software purchase amount (₹)<input aria-label="Software purchase amount" required type="number" min="0.01" step="0.01" value={form.amount} onChange={event=>setForm({...form,amount:event.target.value})}/></label><label className="field">Payment received via<select value={form.method} onChange={event=>setForm({...form,method:event.target.value})}><option value="cash">Cash</option><option value="gpay">GPay / UPI</option><option value="bank">Bank transfer</option></select></label><label className="field">Payment reference<input value={form.reference} maxLength={200} onChange={event=>setForm({...form,reference:event.target.value})}/></label><label className="field">Offline validity (days)<input type="number" min="1" max="30" value={form.offlineDays} onChange={event=>setForm({...form,offlineDays:event.target.value})}/></label></div><label><input type="checkbox" required checked={form.paymentReceived} onChange={event=>setForm({...form,paymentReceived:event.target.checked})}/> I have received the software purchase payment.</label><button className="button primary" disabled={busy||!form.paymentReceived}>{busy?'Issuing…':'Generate activation code'}</button></form>}</>}</>}
 </div></main>;
}
