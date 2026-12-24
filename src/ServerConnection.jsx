import React from 'react';
import {Modal} from './ui.jsx';
export default function ServerConnection({onClose}){
 const origin=typeof window==='undefined'?'':window.location.origin;
 const local=origin&&['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname);
 return <Modal title="Workspace connection" onClose={onClose} footer={<button className="button primary" onClick={onClose}>Done</button>}><label className="field">Connected workspace address<input aria-label="Connected workspace address" readOnly value={origin}/></label><p>This workspace shows the accounts and restaurant data belonging to this server. Desktop, web and mobile must use the same restaurant service.</p>{local?<p className="inline-note">You can use this exact address in another browser on this computer. On another device, a loopback address points to that device. Use your administrator’s hosted HTTPS address or configured restaurant hub address.</p>:<p className="inline-note">Use this hosted workspace address on your other devices and sign in with the same username.</p>}</Modal>;
}
