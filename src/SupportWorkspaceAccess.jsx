import React,{useId,useState} from 'react';
import {Modal} from './ui.jsx';

export default function SupportWorkspaceAccess({support,api,onChange,onExit}) {
  const [confirm,setConfirm]=useState(false);
  const [reason,setReason]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const formId=useId();
  const editing=support.access==='edit';
  const path='/api/platform/restaurants/'+encodeURIComponent(support.businessId)+'/support/access';

  async function change(access) {
    setBusy(true);
    setError('');
    try {
      const value=await api(path,{method:'PATCH',body:{access,reason,confirmed:true}});
      onChange(value);
      setConfirm(false);
      setReason('');
    }catch(err){setError(err.message);}
    finally{setBusy(false);}
  }

  return <>
    <div className={editing?'platform-notice support-workspace-access':'license-readonly-banner support-workspace-access'}>
      <div><strong role="status">{editing?'Edit access enabled':'Read-only restaurant view'}</strong> · {support.businessName}</div>
      <div className="platform-actions">
        {editing?<button type="button" className="button secondary" disabled={busy} onClick={()=>change('view')}>Return to read-only</button>:
          <button type="button" className="button secondary" disabled={busy} onClick={()=>{setError('');setConfirm(true);}}>Edit workspace</button>}
        <button type="button" className="button secondary" disabled={busy} onClick={onExit}>Return to operator console</button>
      </div>
      {!confirm&&error&&<p className="error-message" role="alert">{error}</p>}
    </div>
    {confirm&&<Modal title="Enable restaurant edit access" onClose={()=>{if(!busy)setConfirm(false);}} footer={<>
      <button type="button" className="button secondary" disabled={busy} onClick={()=>setConfirm(false)}>Cancel</button>
      <button type="submit" form={formId} className="button primary" disabled={busy||!reason.trim()}>{busy?'Enabling…':'Confirm edit access'}</button>
    </>}>
      <form id={formId} className="platform-password-form" onSubmit={event=>{event.preventDefault();if(!busy&&reason.trim())change('edit');}}>
        <p>Changes apply to {support.businessName}. This includes adding and editing menu items and managing staff. Administrator activity records the reason and actions.</p>
        <label className="field">Reason for edit access
          <textarea required maxLength={500} value={reason} onChange={event=>setReason(event.target.value)} disabled={busy}/>
        </label>
        {error&&<p className="error-message" role="alert">{error}</p>}
      </form>
    </Modal>}
  </>;
}
