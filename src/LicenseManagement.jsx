import { SUBSCRIPTION_TERMS, subscriptionTermPrice } from "../server/subscription-term.mjs";
import React, {useState} from "react";
import {Plus, Pencil, Search} from "lucide-react";
import RefreshButton from "./RefreshButton.jsx";
import {money} from "./ui.jsx";
import {RESTAURANT_LICENCE_OPTIONS_VERSION, resolveFeatures} from "../server/plan-features.mjs";
import "./license-management.css";

const cycles = [["monthly","Monthly"],["quarterly","Quarterly"],["yearly","Yearly"],["lifetime","Lifetime"]];
const count = features => Object.values(features || {}).filter(Boolean).length;
const assignedTo = (restaurant,plan) => restaurant.license.plan === plan?.code;
const period = plan => plan?.billingCycle === "lifetime" ? "Lifetime" : plan?.validityMonths + (plan?.validityMonths === 1 ? " month" : " months");
const blank = () => ({name:"",code:"",description:"",price:"0",billingCycle:"monthly",validityMonths:"",trialDays:"",
  active:true,termPrices:{},featureIds:[],expiryPolicy:"read_only",limits:{outlets:"",staff:""}});

export function LicensePlanSummary({plan, registry, overrides, months, pricePaise, isTrial}) {
  if (!plan) return null;
  const effective = resolveFeatures(plan.featureIds, overrides);
  const label = SUBSCRIPTION_TERMS.find(([term])=>term===months)?.[1] ?? period(plan);
  const quoted = pricePaise === undefined ? subscriptionTermPrice(plan,months) : pricePaise;
  return <section className="license-plan-summary">
    <strong>{plan.name}</strong>
    <p aria-live="polite">{isTrial ? "Trial · no licence charge" : <>Subscription price · {quoted===null?"Not set":money(quoted)} · {label}</>}</p>
    <details>
      <summary>{count(effective)} enabled · {registry.length-count(effective)} restricted</summary>
      <div className="license-feature-summary">
        <div><strong>Included</strong><ul>{registry.filter(f=>effective[f.id]).map(f=><li key={f.id}>{f.name}</li>)}</ul></div>
        <div><strong>Restricted</strong><ul>{registry.filter(f=>!effective[f.id]).map(f=><li key={f.id}>{f.name}</li>)}</ul></div>
      </div>
    </details>
  </section>;
}

export function FeatureOverrides({registry, overrides = {}, onChange, disabled}) {
  return <details className="license-plan-summary">
    <summary>Customer feature overrides {Object.keys(overrides).length ? "("+Object.keys(overrides).length+")" : ""}</summary>
    <p>Overrides apply to this restaurant. Dependent features still require their parent features.</p>
    <div className="platform-form-grid">
      {registry.map(feature=><label key={feature.id} className="field">{feature.name}
        <select value={Object.hasOwn(overrides,feature.id)?String(overrides[feature.id]):""} disabled={disabled} onChange={event=>{
          const next={...overrides};
          if(event.target.value === "") delete next[feature.id];
          else next[feature.id]=event.target.value==="true";
          onChange(next);
        }}>
          <option value="">Inherit from plan</option><option value="true">Enable</option><option value="false">Disable</option>
        </select>
      </label>)}
    </div>
  </details>;
}

function FeaturePicker({registry, selected, onChange, disabled}) {
  const [query,setQuery]=useState("");
  const matches=feature=>[feature.module,feature.name,feature.description].some(value=>value.toLowerCase().includes(query.toLowerCase().trim()));
  const modules=Map.groupBy(registry,feature=>feature.module);
  function toggle(features, add) {
    const next=new Set(selected);
    if(add) {
      const include=feature=>{
        next.add(feature.id);
        for(const dependency of feature.dependencies) if(!next.has(dependency)) include(registry.find(row=>row.id===dependency));
      };
      features.forEach(include);
    } else {
      const remove=id=>{
        next.delete(id);
        for(const feature of registry) if(next.has(feature.id)&&feature.dependencies.includes(id)) remove(feature.id);
      };
      features.forEach(feature=>remove(feature.id));
    }
    onChange([...next]);
  }
  return <section className="license-feature-picker">
    <header className="master-section-heading"><h2>Feature access</h2><strong>{selected.length} of {registry.length} enabled</strong></header>
    <label className="master-search search-control"><Search size={16} aria-hidden="true"/><input type="search" aria-label="Search modules and features"
      placeholder="Search modules and features" value={query} onChange={event=>setQuery(event.target.value)}/></label>
    {!registry.some(matches)&&<p>No matching features.</p>}
    {[...modules].map(([module,features])=>{
      const visible=features.filter(matches);
      if(!visible.length)return null;
      const enabled=features.filter(feature=>selected.includes(feature.id)).length;
      return <details key={module} className="license-feature-module" open={query.trim()?true:undefined}>
        <summary>{module} <span>{enabled} / {features.length}</span></summary>
        <div className="license-feature-actions">
          <button type="button" className="button secondary" disabled={disabled||enabled===features.length} onClick={()=>toggle(features,true)}>Select all</button>
          <button type="button" className="button secondary" disabled={disabled||!enabled} onClick={()=>toggle(features,false)}>Deselect all</button>
        </div>
        {visible.map(feature=><label className="license-feature-option" key={feature.id}>
          <input type="checkbox" checked={selected.includes(feature.id)} disabled={disabled||feature.status!=="active"} onChange={event=>toggle([feature],event.target.checked)}/>
          <span><strong>{feature.name}</strong><small>{feature.description}</small>{feature.dependencies.length>0&&
            <small>Requires {feature.dependencies.map(id=>registry.find(row=>row.id===id)?.name).join(", ")}</small>}</span>
        </label>)}
      </details>;
    })}
  </section>;
}

function PlanEditor({api, initial, registry, restaurants, onClose, onSave}) {
  const [form,setForm]=useState(()=>{
    if (!initial) return blank();
    const prices = Object.fromEntries(SUBSCRIPTION_TERMS.flatMap(([months])=>{
      const value=subscriptionTermPrice(initial,months);
      return value===null?[]:[[months,String(value/100)]];
    }));
    return {...initial,price:String(initial.pricePaise/100),termPrices:prices,limits:{...initial.limits}};
  });
  const [preview,setPreview]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
  function field(key,value){setForm(current=>({...current,[key]:value}));setPreview(false);}
  const defaultMonths=Number(form.validityMonths) || {monthly:1,quarterly:3,yearly:12}[form.billingCycle];
  const hasStandardDefault=form.billingCycle!=="lifetime"&&SUBSCRIPTION_TERMS.some(([months])=>months===defaultMonths);
  const customers=restaurants.filter(r=>assignedTo(r,initial));
  const changed=customers.filter(r=>{
    const current=resolveFeatures(initial.featureIds,r.license.overrides);
    const next=resolveFeatures(form.featureIds,r.license.overrides);
    return initial.active!==form.active || initial.expiryPolicy!==form.expiryPolicy ||
      Object.keys(next).some(key=>next[key]!==current[key]) ||
      ["outlets","staff"].some(key=>Number(initial.limits[key]||0)!==Number(form.limits[key]||0));
  });
  async function save(event) {
    event.preventDefault();
    if(busy)return;
    if(initial&&!preview){setPreview(true);return;}
    setBusy(true);setError("");
    try {
      await api("/api/platform/license-plans"+(initial?"/"+encodeURIComponent(initial.code):""),{
        method:initial?"PATCH":"POST",body:{...form,
          pricePaise:Math.round(Number(hasStandardDefault?form.termPrices[defaultMonths]:form.price)*100),
          termPrices:Object.fromEntries(Object.entries(form.termPrices).filter(([,value])=>value!=="")
            .map(([months,value])=>[months,Math.round(Number(value)*100)])),
          validityMonths:Number(form.validityMonths)||null,trialDays:Number(form.trialDays)||null,
          limits:{outlets:Number(form.limits.outlets)||null,staff:Number(form.limits.staff)||null}},
      });
      onSave();
    }catch(err){setError(err.message);}finally{setBusy(false);}
  }
  const input=(key,label,extra={})=><label className="field">{label}<input value={form[key]??""} disabled={busy}
    onChange={event=>field(key,event.target.value)} {...extra}/></label>;
  return <form onSubmit={save} className="license-editor">
    <div className="master-section-heading"><h2>{initial?"Edit licence plan":"Create licence plan"}</h2></div>
    <div className="platform-form-grid">
      {input("name","Licence name",{required:true,maxLength:100})}
      {input("code","Licence code",{required:true,maxLength:48,pattern:"[A-Za-z][A-Za-z0-9_\\-]{1,47}"})}
      {!hasStandardDefault&&input("price","Price (₹)",{required:true,type:"number",min:"0",max:"10000000",step:"0.01"})}
      <label className="field">Billing cycle<select value={form.billingCycle} disabled={busy} onChange={event=>field("billingCycle",event.target.value)}>
        {cycles.map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select></label>
      {form.billingCycle!=="lifetime"&&input("validityMonths","Validity (months)",{type:"number",min:1,max:120,placeholder:"Use billing cycle"})}
      {input("trialDays","Trial period (days)",{type:"number",min:1,max:365})}
      <label className="field">Plan status<select value={form.active?"active":"inactive"} disabled={busy} onChange={event=>field("active",event.target.value==="active")}>
        <option value="active">Active</option><option value="inactive">Inactive</option>
      </select></label>
      <label className="field">On expiry or suspension<select value={form.expiryPolicy} disabled={busy} onChange={event=>field("expiryPolicy",event.target.value)}>
        <option value="read_only">Allow read-only access</option><option value="locked">Lock licensed features</option>
      </select></label>
      {[[ "outlets","Outlet limit"],["staff","Active staff login limit"]].map(([key,label])=><label className="field" key={key}>{label}
        <input type="number" min={1} max={key==="outlets"?100:10000} placeholder="Unlimited" disabled={busy}
          value={form.limits[key]??""} onChange={event=>field("limits",{...form.limits,[key]:event.target.value})}/>
      </label>)}
    </div>
    {form.billingCycle!=="lifetime"&&<fieldset className="license-plan-summary">
      <legend>Prices by subscription term</legend>
      <p>Enter a price for each term you offer. Leave a term blank to leave it unavailable.</p>
      <div className="platform-form-grid">
        {SUBSCRIPTION_TERMS.map(([months,label])=><label className="field" key={months}>
          {label} price (₹){months===defaultMonths?" · default":""}
          <input aria-label={label+" price (₹)"} type="number" min="0" max="10000000" step="0.01"
            required={months===defaultMonths} disabled={busy} value={form.termPrices[months]??""}
            onChange={event=>field("termPrices",{...form.termPrices,[months]:event.target.value})}/>
        </label>)}
      </div>
    </fieldset>}
    <label className="field">Description<textarea rows={2} maxLength={800} disabled={busy} value={form.description} onChange={event=>field("description",event.target.value)}/></label>
    <FeaturePicker registry={registry} selected={form.featureIds} onChange={value=>field("featureIds",value)} disabled={busy}/>
    {preview&&<section className="platform-notice" role="status"><strong>{customers.length} assigned restaurant{customers.length===1?"":"s"}</strong>
      <p>{changed.length} will have changes to access, limits or expiry policy. The current expiry dates stay in place. Price, trial and validity changes apply to future assignments and renewals.</p>
      {changed.length>0&&<p>{changed.slice(0,12).map(row=>row.name).join(", ")}{changed.length>12?" and "+(changed.length-12)+" more":""}</p>}
    </section>}
    {error&&<p role="alert" className="error-message">{error}</p>}
    <div className="platform-actions license-feature-actions">
      <button type="button" className="button secondary" onClick={onClose} disabled={busy}>Cancel</button>
      <button type="submit" className="button primary" disabled={busy}>{busy?"Saving…":initial&&!preview?"Preview changes":"Save licence plan"}</button>
    </div>
  </form>;
}

export default function LicenseManagement({api, record, onRefresh, onEdit, onDetails, initialStatus}) {
  const [tab,setTab]=useState(initialStatus&&initialStatus!=="all"?"customers":"plans"),
    [editor,setEditor]=useState(null),[query,setQuery]=useState(""),[status,setStatus]=useState(initialStatus||"all");
  const plans=record?.licensePlans??[], registry=record?.licenseFeatures??[], restaurants=record?.restaurants??[];
  const statuses=["active","trial","expired","suspended","cancelled","pending","unlicensed","legacy-local-pilot"];
  const statusFilter=restaurant=>status==="all"||status===restaurant.license.effectiveStatus||
    status==="expiring"&&restaurant.license.writeAllowed&&Date.parse(restaurant.license.validUntil)-Date.now()<=30*86400000;
  const filter=value=>value.toLowerCase().includes(query.toLowerCase().trim());
  if (!Array.isArray(record?.licensePlans) || record.restaurantLicenceOptions < RESTAURANT_LICENCE_OPTIONS_VERSION) return <section className="master-section">
    <p role="status">{record ? "Restart the Plateora server to load licence management." : "Loading licence plans…"}</p>
    {record&&<RefreshButton label="Refresh licence management" onClick={onRefresh}/>}
  </section>;
  if(editor) return <PlanEditor key={editor.code||"new"} api={api} initial={editor.code?editor:null} {...{registry,restaurants}}
    onClose={()=>setEditor(null)} onSave={()=>{setEditor(null);onRefresh();}}/>;
  return <section className="master-section license-management">
    <div className="platform-actions" aria-label="Licence management sections">
      {[["plans","Licence plans"],["customers","Customer assignments"],["usage","Usage & status"]].map(([id,label])=>
        <button type="button" className={tab===id?"button primary":"button secondary"} aria-pressed={tab===id} key={id} onClick={()=>{setTab(id);setQuery("");}}>{label}</button>)}
      <RefreshButton label="Refresh licence management" onClick={onRefresh}/>
      {tab==="plans"&&<button type="button" className="button secondary" onClick={()=>setEditor({})}><Plus size={16}/>Create licence plan</button>}
    </div>
    <label className="master-search search-control licence-management-search"><Search size={16} aria-hidden="true"/><input type="search"
      aria-label={tab==="plans"?"Search licence plans":"Search customer licences"} placeholder={tab==="plans"?"Search plans":"Search restaurants, owners or plans"}
      value={query} onChange={event=>setQuery(event.target.value)}/></label>
    {tab!=="plans"&&<label className="field">Licence status filter
      <select value={status} onChange={event=>setStatus(event.target.value)}>
        <option value="all">All statuses</option><option value="expiring">Expiring in 30 days</option>
        {statuses.map(value=><option key={value} value={value}>{value==="legacy-local-pilot"?"Local pilot":value[0].toUpperCase()+value.slice(1)}</option>)}
      </select>
    </label>}
    {tab==="plans"?<div className="platform-table-wrap"><table className="data-table"><thead><tr>
      {["Licence plan","Price","Billing cycle","Features","Customers","Status","Created","Actions"].map(label=><th key={label}>{label}</th>)}
    </tr></thead><tbody>{plans.filter(plan=>filter(plan.name+" "+plan.code)).map(plan=><tr key={plan.code}>
      <td><strong>{plan.name}</strong><small>{plan.code}</small></td><td>{Object.keys(plan.termPrices??{}).length ? SUBSCRIPTION_TERMS.filter(([months])=>Object.hasOwn(plan.termPrices,months)).map(([months,label])=>
        <small key={months}>{label} · {money(plan.termPrices[months])}</small>) : money(plan.pricePaise)}</td>
      <td>{cycles.find(([id])=>id===plan.billingCycle)?.[1]}</td><td>{count(plan.features)}</td><td>{plan.assignedCustomers}</td>
      <td>{plan.active?"Active":"Inactive"}</td><td>{plan.createdAt.slice(0,10)}</td>
      <td><button className="button secondary" type="button" onClick={()=>setEditor(plan)} aria-label={"Edit "+plan.name}><Pencil size={15}/>Edit plan</button></td>
    </tr>)}</tbody></table>{!plans.length&&<p className="platform-empty">No licence plans available.</p>}</div>:
    <>
      {tab==="usage"&&<div className="master-financials">{["active","trial","expired","suspended","cancelled"].map(status=><article key={status}>
        <span>{status[0].toUpperCase()+status.slice(1)}</span><strong>{restaurants.filter(r=>r.license.effectiveStatus===status).length}</strong>
      </article>)}</div>}
      <div className="platform-table-wrap"><table className="data-table"><thead><tr>
        {["Customer","Restaurant","Plan","Status","Starts","Valid through","Features","Subscription","Actions"].map(label=><th key={label}>{label}</th>)}
      </tr></thead><tbody>{restaurants.filter(r=>statusFilter(r)&&filter([r.name,r.license.planName,...r.owners.map(o=>o.name)].join(" "))).map(r=><tr key={r.id}>
        <td>{r.owners.map(owner=>owner.name).join(", ")||"—"}</td><td>{r.name}</td>
        <td>{r.license.planName||(r.legacyLocal?"Local pilot":"Unassigned")}</td><td>{r.license.effectiveStatus}</td>
        <td>{r.license.startsOn||"—"}</td><td>{r.license.validUntil==="9999-12-31"?"Lifetime":r.license.validUntil||"—"}</td>
        <td>{r.legacyLocal?registry.length:count(r.license.features)}</td><td>{r.license.writeAllowed?"Current":r.legacyLocal?"Local":"Inactive"}</td>
        <td><div className="master-row-actions"><button type="button" className="button secondary" onClick={()=>onDetails(r)}>Licence details</button>{!r.legacyLocal&&<button type="button" className="button secondary" onClick={()=>onEdit(r)}>Manage licence</button>}</div></td>
      </tr>)}</tbody></table></div>
    </>}
  </section>;
}
