import { FeatureOverrides, LicensePlanSummary } from "./LicenseManagement.jsx";
import {readWorkspace, rememberWorkspace, useLiveWorkspace, useWorkspaceRoute} from './workspace-state.js';
import {clearLogoReloadSection, readLogoReloadSection} from './Brand.jsx';
import {indiaDay, SUBSCRIPTION_TERMS, subscriptionTermPrice, subscriptionValidThrough} from '../server/subscription-term.mjs';
import {RESTAURANT_LICENCE_OPTIONS_VERSION, STANDARD_PLAN, clientDocumentPlanName, planName} from '../server/plan-features.mjs';
import {SERVICE_TEMPLATES} from '../server/service-templates.mjs';
import React,{lazy,Suspense,useCallback,useEffect,useState} from "react";
import {Building2,Plus,RefreshCw,LogOut,ShieldCheck,KeyRound,AlertCircle} from "lucide-react";
import ThemeSwitcher from "./ThemeSwitcher.jsx";
import OwnerPasswordReset from './OwnerPasswordReset.jsx';
import LicenseConsole from './CustomerConsole.jsx';
import BackupControl from './BackupControl.jsx';
import {Modal,Spinner,money} from "./ui.jsx";
import "./platform-admin.css";

const MasterDashboard=lazy(()=>import('./MasterDashboard.jsx'));

const initialRestaurant=()=>({businessName:"",ownerName:"",ownerUsername:"",ownerEmail:"",initialPassword:"",outletName:"",outletAddress:"",outletCode:"",businessTemplate:"restaurant",serviceWorkflow:"food-court",license:{plan:STANDARD_PLAN,status:"active"}});

export function PasswordChangeForm({api,onChanged,onCancel,required=false}) {
  const [form,setForm]=useState({currentPassword:"",newPassword:"",confirmation:""}),[busy,setBusy]=useState(false),[error,setError]=useState("");
  async function save(event) {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (form.newPassword !== form.confirmation) {
      setError("The new passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      await api("/api/me/password", {
        method:"POST",
        body:{currentPassword:form.currentPassword,newPassword:form.newPassword},
      });
      await onChanged(required ? form.newPassword : undefined);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return <form className="platform-password-form" onSubmit={save}><h2><KeyRound size={20}/>{required?"Change your initial password":"Change password"}</h2><p>{required?"Set your own password before using the restaurant workspace.":"Changing your password signs this account out on every device."}</p>
    <label className="field">Current password<input aria-label="Current password" type="password" autoComplete="current-password" required maxLength={256} disabled={busy} value={form.currentPassword} onChange={event=>setForm({...form,currentPassword:event.target.value})}/></label>
    <label className="field">New password<input aria-label="New password" type="password" autoComplete="new-password" required minLength={8} maxLength={256} disabled={busy} value={form.newPassword} onChange={event=>setForm({...form,newPassword:event.target.value})}/></label>
    <label className="field">Confirm new password<input aria-label="Confirm new password" type="password" autoComplete="new-password" required minLength={8} maxLength={256} disabled={busy} value={form.confirmation} onChange={event=>setForm({...form,confirmation:event.target.value})}/></label>
    {error&&<p className="error-message" role="alert">{error}</p>}
    <div className="platform-actions">
      {onCancel&&<button className="button secondary" type="button" disabled={busy} onClick={onCancel}>Cancel</button>}
      <button className="button primary" type="submit" disabled={busy}>{busy?"Saving…":required?"Save password":"Save password and sign in again"}</button>
    </div>
  </form>;
}

export function RestaurantLicenseCard({license,api}) {
  const [documents,setDocuments]=useState([]),[documentError,setDocumentError]=useState("");
  useEffect(()=>{let active=true;api("/api/client-documents").then(result=>{if(active){setDocuments(result.documents);setDocumentError("");}}).catch(error=>{if(active)setDocumentError(error.message);});return()=>{active=false;};},[api,license.businessId]);
  return <section className="admin-panel"><div className="admin-panel-heading"><h2><ShieldCheck size={19}/>Restaurant licence</h2><span className="admin-demo-label">Managed by application operator</span></div><div className="admin-detail-grid"><div><span>Plan</span><strong>{license.planName || planName(license.plan,license.workspace)||"Unlicensed"}</strong></div><div><span>Status</span><strong>{license.effectiveStatus}</strong></div><div><span>Valid through (India date)</span><strong>{license.validUntil||"—"}</strong></div><div><span>Business access</span><strong>{license.writeAllowed?"Enabled":"Read only"}</strong></div></div><p className="admin-footnote">Contact your application provider for licence activation or renewal.</p><h3>Licence quotations and invoices</h3>{documentError&&<p role="alert">{documentError}</p>}{documents.length?<div className="platform-table-wrap"><table className="data-table"><thead><tr><th>Document</th><th>Purpose</th><th>Plan</th><th>Period</th><th>Total</th></tr></thead><tbody>{documents.map(doc=><tr key={doc.id}><td>{doc.number} · {doc.kind}</td><td>{doc.purpose}</td><td>{clientDocumentPlanName(doc.plan)}</td><td>{doc.from} – {doc.to}</td><td>{new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(doc.totalPaise/100)}</td></tr>)}</tbody></table></div>:!documentError&&<p>No licence quotations or invoices are available.</p>}</section>;
}

export default function PlatformAdmin({session,api,onLogout,onPasswordChanged,onOpenRestaurant}) {
  const [savedCustomer,setSavedCustomer]=useState(null),[resetting,setResetting]=useState(null),[resetBusy,setResetBusy]=useState(false);
  const [record,setRecord]=useState(null),[error,setError]=useState(""),[loading,setLoading]=useState(true),[version,setVersion]=useState(0),[dialog,setDialog]=useState(null),[form,setForm]=useState(initialRestaurant),[busy,setBusy]=useState(false),[password,setPassword]=useState(false),[notice,setNotice]=useState("");
  useEffect(()=>{let alive=true;setLoading(true);api("/api/platform/restaurants").then(value=>{if(alive){setRecord(value);setSavedCustomer(null);setError("");}}).catch(err=>{if(alive)setError(err.message);}).finally(()=>{if(alive)setLoading(false);});return()=>{alive=false;};},[api,version]);
  const workspaceKey='master-customer:'+session.user.id;
  const masterKey='master:'+session.user.id;
  const [initialRoute] = useState(()=>{
    const customerId = readWorkspace(workspaceKey);
    return {
      section:readLogoReloadSection(masterKey)||readWorkspace(masterKey)||'overview', filter:'all',
      ...(customerId ? {customerId, customerSection:readWorkspace('master-customer-section:'+session.user.id+':'+customerId)||'overview', accountDepth:0} : {}),
    };
  });
  const [route,navigate] = useWorkspaceRoute(masterKey,initialRoute);
  const {customerId,customerSection,accountDepth} = route;
  const selectedCustomer = savedCustomer && savedCustomer.id===customerId ? savedCustomer
    : record?.restaurants.find(restaurant=>restaurant.id===customerId);
  const openingCustomer = Boolean(customerId&&!record&&!error);
  useEffect(()=>clearLogoReloadSection(masterKey),[masterKey]);
  useEffect(()=>{
    rememberWorkspace(masterKey,route.section);
    rememberWorkspace(workspaceKey,customerId);
    if(customerId)rememberWorkspace('master-customer-section:'+session.user.id+':'+customerId,customerSection);
  },[masterKey,workspaceKey,route.section,customerId,customerSection,session.user.id]);
  const refreshLive=useCallback(()=>setVersion(value=>value+1),[]);
  useLiveWorkspace('/api/events',refreshLive);
  function selectCustomer(value) {
    navigate({...route,customerId:value.id,customerSection:value.initialSection||'overview',accountDepth:1});
  }
  function selectCustomerSection(section) {
    if(section!==customerSection)navigate({...route,customerSection:section,accountDepth:accountDepth?accountDepth+1:0});
  }
  function closeCustomer() {
    if(accountDepth)window.history.go(-accountDepth);
    else navigate({section:route.section,filter:route.filter},{replace:true});
  }
  async function preview(restaurant) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const view = await api("/api/platform/restaurants/" + encodeURIComponent(restaurant.id) + "/support", {
        method: "POST", body: {reason: "Application owner reviewed restaurant workspace"},
      });
      onOpenRestaurant(view);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  function create(){
    const initial=initialRestaurant(), activePlans=record?.licensePlans?.filter(plan=>plan.active)??[];
    initial.license.plan=activePlans.find(plan=>plan.code===STANDARD_PLAN)?.code??activePlans[0]?.code??"";
    setForm(initial);setDialog({kind:"new"});setError("");setNotice("");}
  function edit(restaurant) {
    const {license} = restaurant;
    setForm({license:{plan:license.plan,status:license.status || "active",startsOn:license.startsOn,
      validUntil:license.validUntil,overrides:license.overrides || {}}});
    setDialog({kind:"license",restaurant});
    setError("");
    setNotice("");
  }
  const fresh = dialog?.kind === "new";
  const supportsTemplates = record?.restaurantLicenceOptions >= RESTAURANT_LICENCE_OPTIONS_VERSION;
  const needsServerUpdate = !supportsTemplates || !Array.isArray(record?.licensePlans);
  const plans=record?.licensePlans??[], registry=record?.licenseFeatures??[];
  const selectedPlan=plans.find(plan=>plan.code===form.license.plan);
  const today=indiaDay(Date.now()), startsOn=form.license.startsOn||today;
  const currentEnd=dialog?.restaurant?.license.validUntil;
  const renewalStart=startsOn>today?startsOn:today;
  const renewalEnd=months=>subscriptionValidThrough(renewalStart,months,currentEnd==="9999-12-31"?undefined:currentEnd);
  const computedEnd=()=>{
    if(form.license.termMonths)return renewalEnd(form.license.termMonths);
    if(form.license.validUntil)return form.license.validUntil;
    if(form.license.status==="trial"&&selectedPlan?.trialDays) {
      const date=new Date(startsOn+"T00:00:00Z");
      date.setUTCDate(date.getUTCDate()+selectedPlan.trialDays-1);
      return date.toISOString().slice(0,10);
    }
    if(selectedPlan?.billingCycle==="lifetime")return "9999-12-31";
    return selectedPlan?.validityMonths?renewalEnd(selectedPlan.validityMonths):"";
  };
  const subscriptionEnd=computedEnd();
  const currentLicence=dialog?.restaurant?.license;
  const keepsCurrentTerm=!fresh&&!form.license.termMonths&&!form.license.usePlanTerm&&form.license.plan===currentLicence?.plan;
  const shownMonths=keepsCurrentTerm?currentLicence.termMonths:form.license.termMonths??selectedPlan?.validityMonths;
  const shownPrice=keepsCurrentTerm?(currentLicence.termPricePaise??null):subscriptionTermPrice(selectedPlan,shownMonths);
  const pricedTerms=Object.keys(selectedPlan?.termPrices??{}).length>0;
  function changeLicence(patch){setForm(current=>({...current,license:{...current.license,...patch}}));}
  async function save(event){event.preventDefault();if(busy || needsServerUpdate)return;setBusy(true);setError("");try{await api(fresh?"/api/platform/restaurants":`/api/platform/restaurants/${dialog.restaurant.id}/license`,{method:fresh?"POST":"PATCH",body:fresh?form:{license:form.license}});setDialog(null);setForm(initialRestaurant());setVersion(value=>value+1);setNotice(fresh?"Restaurant account created. The owner must change the initial password on first login.":"Restaurant licence updated.");}catch(err){setError(err.message);}finally{setBusy(false);}}
  return <div className="platform-shell">
  {openingCustomer&&<main className="boot-screen"><Spinner label="Loading restaurant account…"/></main>}
  <div hidden={Boolean(selectedCustomer)||openingCustomer}>
    <Suspense fallback={<Spinner label="Loading administrator workspace…"/>}>
    <MasterDashboard {...{session,api,record,loading,notice,version}} activeSection={route.section} status={route.filter} onSection={(section,filter)=>navigate({section,filter})} onFilter={filter=>navigate({...route,filter},{replace:true})} error={!dialog?error:''} onCreate={create} onEdit={edit} onCustomer={selectCustomer} onPreview={preview} onReset={setResetting} onRefresh={()=>setVersion(v=>v+1)} onPassword={()=>setPassword(true)} onLogout={onLogout}/>
    </Suspense>
  </div>
  {resetting&&<Modal title={`Reset owner password · ${resetting.name}`} onClose={()=>{if(!resetBusy)setResetting(null);}}><OwnerPasswordReset restaurant={resetting} api={api} onBusyChange={setResetBusy} onDone={()=>{setResetting(null);setVersion(v=>v+1);setNotice('Owner password reset. Share the replacement password securely. The owner must choose a personal password at next sign-in.');}}/></Modal>}
  {dialog && <Modal title={fresh ? "Create restaurant account" : "Manage licence · " + dialog.restaurant.name} wide
    onClose={() => { if (!busy) setDialog(null); }}
    footer={<>{needsServerUpdate && <p id="restaurant-save-server-status" className="account-save-status" role="status">
      {loading ? "Checking the Plateora server…" : "Restart the Plateora server, then check it here. Keep this form open to retain your entries."}
      <button type="button" className="button secondary" disabled={loading} onClick={() => setVersion(value => value + 1)}>Check server</button>
    </p>}<button className="button secondary" disabled={busy} onClick={() => setDialog(null)}>Cancel</button>
      <button className="button primary" aria-describedby={needsServerUpdate ? "restaurant-save-server-status" : undefined}
        disabled={busy || needsServerUpdate || !selectedPlan} form="platform-restaurant-form" type="submit">
        {busy ? "Saving…" : fresh ? "Save restaurant account" : "Save licence"}
      </button></>}>
    <form id="platform-restaurant-form" onSubmit={save}>
      <div className="platform-form-grid">
        <label className="field">Licence plan
          <select aria-label="Licence plan" required value={form.license.plan??""} disabled={busy} onChange={event=>changeLicence({
            plan:event.target.value,overrides:{},termMonths:undefined,validUntil:fresh?undefined:form.license.validUntil,
          })}>
            <option value="" disabled>Choose an active plan</option>
            {plans.filter(plan=>plan.active||plan.code===dialog?.restaurant?.license.plan).map(plan=>
              <option key={plan.code} value={plan.code}>{plan.name}{!plan.active?" (inactive)":""}</option>)}
          </select>
          {!plans.some(plan=>plan.active)&&<small>Create or activate a plan in Licence management.</small>}
        </label>
        {fresh && <label className="field">Service template
          <select aria-label="Service template" aria-describedby="restaurant-service-template-help" value={form.serviceWorkflow} disabled={busy}
            onChange={event => setForm({...form, serviceWorkflow:event.target.value})}>
            {SERVICE_TEMPLATES.map(template => <option key={template.id} value={template.id}>{template.label}</option>)}
          </select>
          <small id="restaurant-service-template-help">{SERVICE_TEMPLATES.find(template => template.id === form.serviceWorkflow)?.description}</small>
        </label>}
        <label className="field">Licence status<select aria-label="Licence status" disabled={busy} value={form.license.status}
          onChange={event=>changeLicence({status:event.target.value,...(event.target.value==="trial"?
            {startsOn:today,validUntil:undefined,termMonths:undefined,usePlanTerm:true}:{})})}>
          <option value="active">Active</option>
          <option value="trial" disabled={!selectedPlan?.trialDays&&form.license.status!=="trial"}>Trial</option>
          <option value="suspended">Suspended</option><option value="expired">Expired</option><option value="cancelled">Cancelled</option>
        </select></label>
        <label className="field">Licence start date<input type="date" value={startsOn} required disabled={busy}
          onChange={event=>changeLicence({startsOn:event.target.value})}/></label>
        <label className="field">Subscription term<select aria-label="Subscription term" disabled={busy||form.license.status==="trial"}
          value={form.license.termMonths ?? (form.license.usePlanTerm?"plan":"")} onChange={event=>{
            const chosen=event.target.value, months=Number(chosen)||undefined;
            changeLicence({termMonths:months,usePlanTerm:chosen==="plan",validUntil:chosen?undefined:dialog?.restaurant?.license.validUntil,
              status:chosen&&["expired","cancelled"].includes(form.license.status)?"active":form.license.status});
          }}>
          <option value="">{fresh?"Use plan validity":"Keep current end date"}</option>
          {!fresh&&<option value="plan">Apply plan validity</option>}
          {SUBSCRIPTION_TERMS.map(([months,label])=>{
            const price=subscriptionTermPrice(selectedPlan,months);
            return <option key={months} value={months} disabled={pricedTerms&&price===null}>
              {label}{price===null?pricedTerms?" · unavailable":"":" · "+money(price)}
            </option>;
          })}
        </select></label>
        <label className="field">Valid through<input aria-label="Licence valid through" type="date" disabled={busy}
          readOnly={Boolean(form.license.termMonths)||form.license.status==="trial"} value={subscriptionEnd || ""}
          onChange={event=>changeLicence({validUntil:event.target.value})}/></label>
      </div>
      <LicensePlanSummary plan={selectedPlan} registry={registry} overrides={form.license.overrides}
        months={shownMonths} pricePaise={shownPrice} isTrial={form.license.status==="trial"}/>
      <FeatureOverrides registry={registry} overrides={form.license.overrides} disabled={busy} onChange={overrides=>changeLicence({overrides})}/>
      {fresh && <div className="platform-form-grid">{[["businessName","Restaurant business name"],["ownerName","Owner full name"],
        ["ownerUsername","Owner username"],["ownerEmail","Contact email address"],["initialPassword","Initial owner password"],
        ["outletName","First outlet name"],["outletCode","Unique outlet code"],["outletAddress","Outlet address"]].map(([key,label]) =>
        <label className="field" key={key}>{label}<input aria-label={label} type={key === "initialPassword" ? "password" : key === "ownerEmail" ? "email" : "text"}
          autoComplete={key === "initialPassword" ? "new-password" : "off"} minLength={key === "initialPassword" ? 8 : undefined}
          maxLength={key === "ownerUsername" ? 64 : key === "outletAddress" ? 500 : key === "outletCode" ? 30 : 200}
          required={!["outletAddress","ownerEmail"].includes(key)} disabled={busy} value={form[key]}
          onChange={event => setForm({...form,[key]:event.target.value})}/>
          {key === "ownerUsername" && <small>3–64 letters, numbers, dots, hyphens or underscores.</small>}</label>)}
      </div>}
      {error && <p className="error-message" role="alert">{error}</p>}
    </form>
  </Modal>}
  {selectedCustomer&&<LicenseConsole key={selectedCustomer.id} restaurant={selectedCustomer} activeSection={customerSection} onSection={selectCustomerSection} api={api} onClose={closeCustomer} onOpen={onOpenRestaurant} onChanged={refreshLive} onAccountSaved={value=>{setSavedCustomer(value);refreshLive();}} refreshKey={version} onManageLicense={()=>edit(selectedCustomer)}/>}
  {password&&<Modal title="Change password" onClose={()=>setPassword(false)}><PasswordChangeForm api={api} onChanged={onPasswordChanged} onCancel={()=>setPassword(false)}/></Modal>}
  </div>;
}
