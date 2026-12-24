import {Capacitor,registerPlugin} from '@capacitor/core';
import {normalizeWorkspaceUrl} from './workspace-policy.mjs';
import config from './build-config.json';
import '@fontsource/poppins/latin-400.css';
import '@fontsource/poppins/latin-600.css';
import '@fontsource/poppins/latin-700.css';
import './style.css';
const Workspace=registerPlugin('Workspace'),native=Capacitor.isNativePlatform();
const field=document.querySelector('#workspace'),form=document.querySelector('#connect-form'),button=document.querySelector('#connect'),error=document.querySelector('#error'),forget=document.querySelector('#forget');
document.querySelector('#version').textContent=`Plateora ${config.version} · Mobile companion`;
document.querySelector('#channel').textContent=config.channel==='pilot'?'Mobile pilot':'Mobile';
document.querySelector('#preview').hidden=native;
function showError(message){error.textContent=message;error.hidden=false;}
field.addEventListener('input',()=>{error.hidden=true;});
function busy(value){button.disabled=value;forget.disabled=value;field.disabled=value;}
async function open(){error.hidden=true;const url=normalizeWorkspaceUrl(field.value,config);busy(true);try{if(native){await Workspace.open({url});forget.hidden=Boolean(config.workspaceUrl);}else{window.location.assign(url);}}finally{busy(false);}}
form.addEventListener('submit',event=>{event.preventDefault();open().catch(e=>showError(e.message||'The workspace could not be opened. Retry your connection.'));});
forget.addEventListener('click',async()=>{if(!window.confirm('Forget this workspace and clear its sign-in session on this phone?'))return;busy(true);try{if(native)await Workspace.forget();field.value=config.workspaceUrl||'';forget.hidden=true;}catch(e){showError(e.message);}finally{busy(false);}});
async function start(){let saved='';if(native){const state=await Workspace.connection();saved=state.url||'';}field.value=config.workspaceUrl||saved;field.readOnly=Boolean(config.workspaceUrl);forget.hidden=!saved||Boolean(config.workspaceUrl);if(config.workspaceUrl){document.querySelector('#explanation').textContent='Your workspace is configured. Open Plateora and sign in with your username and password.';}if(native&&field.value)await open();}
start().catch(e=>showError(e.message||'Plateora could not load its saved connection.'));
