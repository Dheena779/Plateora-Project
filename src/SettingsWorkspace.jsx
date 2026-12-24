import {readWorkspace, rememberWorkspace} from './workspace-state.js';
import React,{useEffect,useRef,useState} from 'react';
import {Store,Receipt,Wallet,ShieldCheck,KeyRound,Cloud,Truck,UserRound,ChevronRight,Search} from 'lucide-react';
import RestaurantProfile from './RestaurantProfile.jsx';
import OutletServiceSettings from './OutletServiceSettings.jsx';
import PaymentSettings from './PaymentSettings.jsx';
import {BillHistorySettings} from './BillHistoryControls.jsx';
import {HubStatus} from './HubSetup.jsx';
import OutletAccounts from './OutletAccounts.jsx';
import PlanFeatures from './PlanFeatures.jsx';
import {SettingsView} from './AdminViews.jsx';
import {hasPlanFeature} from '../server/plan-features.mjs';
import StyledSelect from './StyledSelect.jsx';
import {AttendanceLocationSettings} from './AttendancePunches.jsx';

const fields = {
  restaurant: [
    ["Restaurant display name", "brand business company receipt"],
    ["Selected outlet name (printed on bills)", "branch store receipt"],
    ["Owner / contact person", "owner"],
    ["Restaurant phone", "mobile telephone number"],
    ["Restaurant contact email", "mail"],
    ["Restaurant website", "url"],
    ["Restaurant address", "street location"],
  ],
  service: [
    ["Default takeaway flow", "kitchen counter KDS collection token"],
    ["Enable takeaway packaging fees", "packing parcel charges"],
    ["Automatically round new bills to the nearest rupee", "round off roundoff rounding"],
    ["Enable GST on new bills", "enable disable tax"],
    ["Price tax treatment", "tax inclusive exclusive"],
    ["GST rate source", "item outlet default rate"],
    ["CGST rate (%)", "central tax"],
    ["SGST rate (%)", "state tax"],
    ["Restaurant GSTIN", "GST registration number tax invoice"],
  ],
  payments: [
    ["Enable manual UPI", "upi payments"], ["Restaurant UPI ID", "VPA"],
    ["UPI payee name", "merchant payment name"], ["Upload merchant QR image", "upi qr code"],
    ["Enable Cashfree checkout", "gateway online payments"], ["Cashfree environment", "sandbox test live"],
  ],
  bills: [
    ["Allow unpaid bill edits", "change unpaid invoice"], ["Allow unpaid bill cancellations", "delete order"],
    ["Allow paid bill correction notes", "paid invoice"], ["Allow paid bill voids / local credits", "refund"],
  ],
  account: [["Change password", "login reset"]],
  backup: [["Download restaurant data", "export CSV backup download"]],
  delivery: [["Create simulated order", "demo test delivery"]],
  license: [["Plan", "subscription licence package"], ["Status", "expiry licence status"]],
};

function tokens(value) {
  return value.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
}

export default function SettingsWorkspace({data,api,onRefresh,onNotice,onPassword,onProfileChanged,onOutletCreated,activeSection,onSectionChange}) {
  const owner=data.user.role==='owner',settings=owner||data.user.permissions?.settings?.read;
  const attendanceSupervisor=owner || data.user.role==='manager' && data.user.permissions?.attendance?.read;
  const sections=[
    ...(owner?[['restaurant','Restaurant',Store,'Business details and receipt information']]:[]),
    ...(settings?[
      ['service','Service & GST',Receipt,'Order routing, prices and tax configuration'],
      ['payments','Payments',Wallet,'UPI QR and payment preferences'],
      ['bills','Bill controls',ShieldCheck,'Invoice corrections and cancellation permissions'],
      ['license','Licence & outlets',KeyRound,'Your plan, validity and restaurant locations'],
      ['backup','Backups & data',Cloud,'Cloud sync and restaurant data downloads'],
    ]:[]),
    ...(attendanceSupervisor && hasPlanFeature(data.user,'attendance') ? [['attendance-location','Attendance location',Store,'Outlet location and radius for clock-in and clock-out']] : []),
    ['account','Account & security',UserRound,'Your sign-in details and password'],
    ...(settings&&hasPlanFeature(data.user,'integrations')?[['delivery','Delivery tools',Truck,'Online-order connection and test tools']]:[]),
  ];
  const viewKey='restaurant-settings:'+data.user.id;
  const [initialSection]=useState(()=>readWorkspace(viewKey));
  const selected=sections.find(section=>section[0]===(activeSection||initialSection))||sections[0];
  const [visited,setVisited]=useState([selected[0]]),root=useRef(null);
  useEffect(()=>rememberWorkspace(viewKey,selected[0]),[viewKey,selected[0]]);
  const [query,setQuery]=useState(""),[jump,setJump]=useState(null);
  function sectionFields(id) {
    if(id==="license"){
      return [
        ...(data.license?.kind==="licensed-tenant"?[]:fields.license),
        ...(owner&&hasPlanFeature(data.user,"multiple_outlets")?[["Add an outlet","create branch location"]]:[]),
      ];
    }
    if(!owner&&["backup","delivery"].includes(id))return [];
    return fields[id] || [];
  }
  const words=tokens(query);
  const results=words.length ? sections.flatMap(([id,label,,description])=>[
    {id,label,description},
    ...sectionFields(id).map(([field,aliases])=>({id,label:field,description:label,field,aliases})),
  ]).filter(result=>{
    const content=tokens([result.label,result.description,result.aliases].join(" ")).join(" ");
    return words.every(word=>content.includes(word));
  }).slice(0,12) : [];
  useEffect(()=>{
    if(!jump||jump.id!==selected[0])return;
    const content=root.current.querySelector(".settings-section:not([hidden])");
    const heading=root.current.querySelector(".settings-section-heading");
    function focusMatch(fallback=false) {
      const field=jump.field && [...content.querySelectorAll("button,input,select,textarea")]
        .find(control=>control.getAttribute("aria-label")===jump.field || control.tagName==="BUTTON" && control.textContent.trim()===jump.field);
      if(jump.field&&!fallback&&(!field||field.closest('[aria-busy="true"]')))return false;
      const target=field&&!field.matches(":disabled") ? field : field?.closest("label") || heading;
      if(target===heading || target.tagName==="LABEL")target.tabIndex=-1;
      target.focus({preventScroll:true});
      target.scrollIntoView({block:"center",inline:"nearest"});
      setJump(null);
      return true;
    }
    if(focusMatch())return;
    const observer=new MutationObserver(()=>focusMatch());
    observer.observe(content,{childList:true,subtree:true,attributes:true,attributeFilter:["aria-busy","disabled"]});
    const timeout=window.setTimeout(()=>focusMatch(true),3000);
    return ()=>{observer.disconnect();window.clearTimeout(timeout);};
  },[jump,selected[0]]);
  useEffect(()=>setVisited(value=>value.includes(selected[0])?value:[...value,selected[0]]),[selected[0]]);
  useEffect(()=>{
    if(activeSection!==selected[0])onSectionChange(selected[0],{replace:true});
  },[activeSection,selected[0],onSectionChange]);
  function choose(id){if(id!==selected[0])onSectionChange(id);root.current?.closest('.main-content')?.scrollTo({top:0});}
  function openResult(result){choose(result.id);setJump(result);setQuery("");}
  return <section className="settings-workspace" ref={root}>
    <header className="settings-heading">
      <div><h1>Settings</h1><p>Manage your restaurant and account, one section at a time.</p></div>
      <form className="settings-search" role="search" aria-label="Settings" onSubmit={event=>{
        event.preventDefault(); if(results.length)openResult(results[0]);
      }} onKeyDown={event=>{if(event.key==="Escape"&&query){event.stopPropagation();setQuery("");}}}>
        <label className="search-control"><Search size={17} aria-hidden="true"/>
          <input type="search" aria-label="Search settings" placeholder="Search settings" value={query} onChange={event=>setQuery(event.target.value)}/>
        </label>
        {words.length>0&&<div className="settings-search-results">
          {results.length ? <ul aria-label="Matching settings">
            {results.map(result=><li key={result.id+result.label}>
              <button type="button" onClick={()=>openResult(result)}>
                <strong>{result.label}</strong><small>{result.description}</small>
              </button>
            </li>)}
          </ul> : <p role="status">No settings found</p>}
        </div>}
      </form>
    </header>
    <div className="settings-layout">
      <div className="settings-mobile-navigation"><span>Settings section</span><StyledSelect label="Settings section" value={selected[0]} options={sections.map(([value,label])=>({value,label}))} onChange={choose} menuWidth={300}/></div>
      <nav className="settings-navigation" aria-label="Settings sections">{sections.map(([id,label,Icon])=><button key={id} type="button" aria-current={selected[0]===id?'page':undefined} onClick={()=>choose(id)}><Icon size={18}/><span>{label}</span><ChevronRight size={14}/></button>)}</nav>
      <div className="settings-content"><div className="settings-section-heading"><h2>{selected[1]}</h2><p>{selected[3]}</p></div>
        {sections.filter(([id])=>id===selected[0]||visited.includes(id)).map(([id])=><div key={id} hidden={selected[0]!==id} className="settings-section" aria-label={sections.find(section=>section[0]===id)[1]}>
          {id==='restaurant'&&<RestaurantProfile {...{data,api,onNotice}} mode="profile" onChanged={onProfileChanged}/>}
          {id==='service'&&<OutletServiceSettings {...{data,api,onRefresh,onNotice}}/>}
          {id==='payments'&&<PaymentSettings {...{data,api,onRefresh,onNotice}}/>}
          {id==='bills'&&<BillHistorySettings {...{data,api,onNotice}}/>}
          {id==='license'&&<><SettingsView {...{data,api,onRefresh,onNotice}} section="license"/><PlanFeatures license={data.license} user={data.user}/>{owner&&hasPlanFeature(data.user,'multiple_outlets')&&<OutletAccounts api={api} onCreated={onOutletCreated}/>}</>}
          {id==='backup'&&<><HubStatus api={api} user={data.user}/>{owner&&<RestaurantProfile {...{data,api,onNotice}} mode="export" onChanged={onProfileChanged}/>}<section className="admin-panel"><h3>Local storage</h3><p className="inline-note">Saved bills and orders are stored on the restaurant’s local server. Unsaved order drafts are stored in this browser for your account and outlet.</p></section></>}
          {id==='attendance-location'&&<AttendanceLocationSettings {...{data,api,onNotice}} canWrite={owner || !!data.user.permissions?.attendance?.write}/>}
          {id==='account'&&<section className="admin-panel settings-account"><h3>Your account</h3><dl><div><dt>Name</dt><dd>{data.user.name}</dd></div><div><dt>Username</dt><dd>{data.user.username}</dd></div><div><dt>Email</dt><dd>{data.user.email||"Not provided"}</dd></div><div><dt>Role</dt><dd>{data.user.role}</dd></div></dl><button className="button primary" aria-label="Change password" onClick={onPassword}><KeyRound size={16}/>Change password</button></section>}
          {id==='delivery'&&<SettingsView {...{data,api,onRefresh,onNotice}} section="delivery"/>}
        </div>)}
      </div>
    </div>
  </section>;
}
