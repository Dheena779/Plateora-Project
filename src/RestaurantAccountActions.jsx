import {SERVICE_TEMPLATES} from '../server/service-templates.mjs';
import React,{useState} from 'react';
export default function RestaurantAccountActions({restaurant,api,onChanged,onSaved,onBusyChange=()=>{}}){
 const first=restaurant.owners[0];
 const [outlet,setOutlet]=useState(()=>restaurant.outlets[0]??null);
 const [notice,setNotice]=useState('');
 const [form,setForm]=useState({name:restaurant.name,owner:{id:first?.id||'',name:first?.name||'',username:first?.username||'',email:first?.email||'',active:first?.active!==false,newPassword:''}}),[busy,setBusy]=useState(false),[error,setError]=useState(''),[deleting,setDeleting]=useState(false),[confirmation,setConfirmation]=useState(''),[reason,setReason]=useState('');const base=`/api/platform/restaurants/${restaurant.id}`;
 async function save(event){
  event.preventDefault();if(busy)return;
  setBusy(true);onBusyChange(true);setError('');setNotice('');
  try{
   const originalOwner=restaurant.owners.find(owner=>owner.id===form.owner.id);
   const changedOwner=originalOwner&&['name','email','username','active'].some(key=>form.owner[key]!==originalOwner[key]);
   const originalOutlet=restaurant.outlets.find(row=>row.id===outlet?.id);
   const changedOutlet=originalOutlet&&['name','code','address','serviceWorkflow'].some(key=>outlet[key]!==originalOutlet[key]);
   const {restaurant:updated}=await api(base,{method:'PATCH',body:{name:form.name,...(changedOwner&&{owner:form.owner}),...(changedOutlet&&{outlet})}});
   onSaved(updated);
   setNotice('Account setup saved.');
  }catch(failure){setError(failure.message);}
  finally{setBusy(false);onBusyChange(false);}
 }
 async function remove(event){event.preventDefault();if(busy)return;setBusy(true);onBusyChange(true);setError('');try{await api(base,{method:'DELETE',body:{confirmName:confirmation,reason}});onChanged();}catch(failure){setError(failure.message);}finally{setBusy(false);onBusyChange(false);}}
 return <section className="restaurant-account-actions"><h3>Restaurant & owner account</h3><form className="platform-password-form" onSubmit={save}><label className="field">Restaurant business name<input aria-label="Edit restaurant business name" required maxLength={150} value={form.name} onChange={event=>setForm({...form,name:event.target.value})}/></label>{first&&<><label className="field">Owner account<select aria-label="Owner account to edit" value={form.owner.id} onChange={event=>{const owner=restaurant.owners.find(row=>row.id===event.target.value);setForm({...form,owner:{id:owner.id,name:owner.name,username:owner.username,email:owner.email,active:owner.active,newPassword:''}});}}>{restaurant.owners.map(owner=><option key={owner.id} value={owner.id}>{owner.name} · {owner.username||owner.email}</option>)}</select></label><div className="platform-form-grid">{[['name','Owner name'],['username','Owner username'],['email','Contact email address']].map(([key,label])=><label className="field" key={key}>{label}<input aria-label={label} type={key==='newPassword'?'password':key==='email'?'email':'text'} autoComplete={key==='newPassword'?'new-password':'off'} required={!['newPassword','email'].includes(key)} minLength={key==='newPassword'?8:undefined} maxLength={key==='newPassword'?256:key==='username'?64:key==='email'?200:150} value={form.owner[key]} onChange={event=>setForm({...form,owner:{...form.owner,[key]:event.target.value}})}/></label>)}</div><label><input type="checkbox" checked={form.owner.active} onChange={event=>setForm({...form,owner:{...form.owner,active:event.target.checked}})}/> Owner login enabled</label><p>Owner account changes sign out its sessions. A reset password must be changed by the restaurant owner on their next sign-in.</p></>}{outlet&&<>
  <h4>Outlet setup</h4>
  {restaurant.outlets.length>1&&<label className="field">Outlet to edit<select value={outlet.id} onChange={event=>setOutlet(restaurant.outlets.find(row=>row.id===event.target.value))}>{restaurant.outlets.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
  <div className="platform-form-grid">
    <label className="field">Outlet name<input required maxLength={150} value={outlet.name} onChange={event=>setOutlet({...outlet,name:event.target.value})}/></label>
    <label className="field">Outlet code<input required maxLength={30} value={outlet.code} onChange={event=>setOutlet({...outlet,code:event.target.value})}/></label>
    <label className="field">Outlet address<input maxLength={500} value={outlet.address} onChange={event=>setOutlet({...outlet,address:event.target.value})}/></label>
    <label className="field">Service template<select aria-label="Service template" value={outlet.serviceWorkflow} onChange={event=>setOutlet({...outlet,serviceWorkflow:event.target.value})}>
      {outlet.serviceWorkflow==='counter'&&<option value="counter">Counter pickup for dine-in</option>}
      {SERVICE_TEMPLATES.map(template=><option key={template.id} value={template.id}>{template.label}</option>)}
    </select></label>
  </div>
  <p>Service template changes apply to new orders. Existing orders keep their original workflow.</p>
 </>}{notice&&<p role="status">{notice}</p>}
 <button className="button secondary" disabled={busy}>Save account details</button></form>
 <button className="button secondary" disabled={busy} onClick={()=>setDeleting(!deleting)}>Delete restaurant account</button>{deleting&&<form className="platform-password-form" onSubmit={remove}><p>This removes this restaurant's owners, employees, outlets, bills and records from the server. Other restaurants and the master admin stay unchanged. Offline devices can retain their local copies.</p><label className="field">Type {restaurant.name} to confirm<input aria-label="Restaurant deletion confirmation" required value={confirmation} onChange={event=>setConfirmation(event.target.value)}/></label><label className="field">Deletion reason<input aria-label="Restaurant deletion reason" required maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/></label><button className="button primary" disabled={busy||confirmation!==restaurant.name||!reason.trim()}>Permanently delete this restaurant</button></form>}{error&&<p role="alert" className="error-message">{error}</p>}</section>;
}
