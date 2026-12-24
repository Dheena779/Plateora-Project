import React,{useEffect,useState} from 'react';
import {ShieldCheck,RefreshCw,Cloud} from 'lucide-react';
import './platform-admin.css';

export {default} from './AccountSetup.jsx';
export function HubStatus({api,user}){
 const [status,setStatus]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{let active=true;const load=()=>api('/api/hub/status').then(value=>{if(active)setStatus(value);}).catch(()=>{});load();const timer=setInterval(load,30000);return()=>{active=false;clearInterval(timer);};},[api]);
 if(!status?.enabled)return null;
 async function sync(){setBusy(true);setError('');try{await api('/api/hub/sync',{method:'POST',body:{}});setStatus(await api('/api/hub/status'));}catch(failure){setError(failure.message);}finally{setBusy(false);}}
 return <section className="admin-panel"><h2><Cloud size={20}/> Cloud backup & licence</h2><p>{status.writeAllowed?'Offline billing enabled':'Billing permission requires synchronization'} · Licence valid offline through {status.offlineValidUntil?new Date(status.offlineValidUntil).toLocaleString('en-IN'):'—'}</p><p>Last synchronized: {status.lastSync?new Date(status.lastSync).toLocaleString('en-IN'):'Never'} · {status.pending?'Changes queued':'Automatic sync after changes; retry every 5 seconds'}</p>{(error||status.lastError)&&<p className="error-message" role="alert">{error||status.lastError}</p>}{user.role==='owner'&&<button className="button secondary" disabled={busy} onClick={sync}><RefreshCw size={16}/>{busy?'Synchronizing…':'Sync now'}</button>}<p className="inline-note">Keep this computer running for restaurant devices connected to its local server. A separate off-site backup should also be configured by your application provider.</p></section>;
}
