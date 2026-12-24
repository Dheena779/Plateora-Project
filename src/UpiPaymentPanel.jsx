import React, {useEffect, useRef, useState} from 'react';
import QRCode from 'qrcode';
import {QrCode, ShieldCheck, RefreshCw, AlertCircle, Check, Copy, Smartphone, Info, X} from 'lucide-react';
import './upi-payment.css';
import usePaymentQrImage from './usePaymentQrImage.js';

const ACTIVE = new Set(['creating', 'active', 'reconcile']);
const money = value => new Intl.NumberFormat('en-IN', {style:'currency',currency:'INR',minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(value || 0)/100);
const amountPaise = value => {
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(value || ''))) return null;
  const [whole, fraction=''] = String(value).split('.');
  const result=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  return Number.isSafeInteger(result) ? result : null;
};
function safeImage(value) {
  if (!value) return '';
  try { const url=new URL(value,location.origin); return url.origin===location.origin&&url.pathname.startsWith('/api/')?url.href:''; }
  catch { return ''; }
}
function safeCheckout(value, mode) {
  if (!value) return '';
  try {
    const url=new URL(value),loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
    if (url.username||url.password||!(url.protocol==='https:'||mode==='sandbox'&&loopback&&url.protocol==='http:')) return '';
    if (!/^\/(?:api\/)?payments\/cashfree\/checkout\/[^/]+$/.test(url.pathname)) return '';
    return url.href;
  } catch { return ''; }
}
function safeUpi(manual, total) {
  if (!manual?.upiUrl) return '';
  try {
    const url=new URL(manual.upiUrl);
    if (url.protocol!=='upi:'||url.hostname!=='pay'||url.searchParams.get('cu')!=='INR'||amountPaise(url.searchParams.get('am'))!==total||url.searchParams.get('pa')!==manual.upiId||url.searchParams.get('tr')!==manual.reference) return '';
    return url.href;
  } catch { return ''; }
}
function useQr(text) {
  const [result,setResult]=useState({url:'',error:''});
  useEffect(()=>{
    let cancelled=false;setResult({url:'',error:''});if(!text)return;
    QRCode.toDataURL(text,{width:280,margin:3,errorCorrectionLevel:'M',color:{dark:'#000000',light:'#ffffff'}})
      .then(url=>{if(!cancelled)setResult({url,error:''});})
      .catch(()=>{if(!cancelled)setResult({url:'',error:'The QR code could not be generated. Reload the payment details.'});});
    return()=>{cancelled=true;};
  },[text]);
  return result;
}

export function SplitUpiQr({ order, api, outletId, amount, onConfirm, confirmed, disabled }) {
  const [bill, setBill] = useState(null), [error, setError] = useState('');
  const binding = `${outletId}:${order.id}:${order.revision}:${order.totalPaise}`;
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    api(`/api/orders/${order.id}/upi`, { method: 'POST', signal: controller.signal,
      body: { outletId, revision: order.revision, expectedTotalPaise: order.totalPaise },
    }).then(result => {
      if (!controller.signal.aborted && result.orderRevision === order.revision) setBill({ binding, manual: result.manual });
    }).catch(failure => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [api, binding, outletId, order.id, order.revision, order.totalPaise]);
  const manual = bill?.binding === binding ? bill.manual : null;
  const stored = manual?.enabled ? safeImage(manual.qrImageUrl) : '';
  const image = usePaymentQrImage(api, stored, binding);
  const uri = manual?.enabled ? safeUpi(manual, order.totalPaise) : '';
  let splitUri = '';
  if (uri && !stored) {
    const url = new URL(uri);
    url.searchParams.set('am', (amount / 100).toFixed(2));
    splitUri = url.href;
  }
  const generated = useQr(splitUri);
  return <section className="upp-panel" aria-label="Split UPI payment">
    <p><strong>UPI portion · {money(amount)}</strong></p>
    {stored ? <div className="upp-qr-display"><div className="upp-qr-frame">
      {image.url ? <img src={image.url} alt="Uploaded static restaurant UPI QR" /> : image.error ? <div>
        <p role="alert">{image.error}</p><button type="button" className="button secondary" onClick={image.reload}>Reload uploaded QR</button>
      </div> : <p role="status">Loading uploaded QR…</p>}
    </div><p>Ask the customer to enter {money(amount)} after scanning.</p></div> : splitUri ? <div className="upp-qr-frame">
      {generated.url ? <img src={generated.url} alt={`Split UPI QR for ${money(amount)}`} /> : <p>{generated.error || 'Generating QR…'}</p>}
    </div> : <p role="status">{error || (manual ? 'A restaurant QR is not configured for this outlet.' : 'Loading payment details…')}</p>}
    <label className="upp-check upp-funds-confirmation"><input type="checkbox" checked={confirmed} disabled={disabled || !manual || manual.manualBlocked} onChange={event => onConfirm(event.target.checked)} /><span>Cashier confirmed funds received</span></label>
  </section>;
}

export default function UpiPaymentPanel({order,api,outletId,onVerified,onManualReady,onGatewayPending}) {
  const [loading,setLoading]=useState(true),[version,setVersion]=useState(0),[manual,setManual]=useState(null),[manualRevision,setManualRevision]=useState(null),[manualBinding,setManualBinding]=useState('');
  const [cashfree,setCashfree]=useState(null),[intent,setIntent]=useState(null),[mode,setMode]=useState('manual'),[qrMode,setQrMode]=useState('generated');
  const [confirmed,setConfirmed]=useState(false),[phone,setPhone]=useState(''),[busy,setBusy]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[unknownCreate,setUnknownCreate]=useState(false);
  const callbacks=useRef({}),mounted=useRef(false),finished=useRef(false),createAttempt=useRef(null),checking=useRef(false),currentBinding=useRef('');
  const qrFrame=useRef(null);
  callbacks.current={onVerified,onManualReady,onGatewayPending};
  const binding=`${outletId}:${order.id}:${order.revision}:${order.totalPaise}`;
  currentBinding.current=binding;
  const active=Boolean(intent&&ACTIVE.has(intent.status)),blocked=active||unknownCreate||busy==='creating';
  const sameBill=manualBinding===binding&&manual?.amountPaise===order.totalPaise&&manual?.currency==='INR'&&manualRevision===order.revision;
  const manualReady=!loading&&!busy&&!blocked&&mode==='manual'&&sameBill&&confirmed;
  const uri=sameBill&&manual?.enabled?safeUpi(manual,order.totalPaise):'',generated=useQr(uri),stored=sameBill?safeImage(manual?.qrImageUrl):'';
  const storedImage=usePaymentQrImage(api,stored,manual);
  const intentMatches=intent?.amountPaise===order.totalPaise&&intent?.currency==='INR';
  const checkout=intentMatches?safeCheckout(intent?.checkoutUrl,intent?.mode):'',checkoutQr=useQr(checkout);
  useEffect(()=>{if(mode!=='manual'||loading||!(storedImage.url||generated.url))return;const frame=requestAnimationFrame(()=>qrFrame.current?.scrollIntoView({block:'nearest',inline:'nearest'}));return()=>cancelAnimationFrame(frame);},[mode,loading,qrMode,storedImage.url,generated.url]);
  useEffect(()=>{callbacks.current.onManualReady?.(manualReady);},[manualReady]);
  useEffect(()=>{callbacks.current.onGatewayPending?.(loading||blocked);},[loading,blocked]);
  useEffect(()=>()=>{callbacks.current.onManualReady?.(false);},[]);

  async function acceptVerified(result) {
    if (!result?.verified||result.order?.paymentStatus!=='paid'||String(result.order.id)!==String(order.id)||Number(result.order.totalPaise)!==order.totalPaise) return false;
    if (finished.current) return true;
    finished.current=true;setConfirmed(false);setUnknownCreate(false);createAttempt.current=null;
    callbacks.current.onManualReady?.(false);callbacks.current.onGatewayPending?.(false);
    try { await callbacks.current.onVerified?.(result.order,result.verification); }
    catch (failure) { finished.current=false;throw failure; }
    return true;
  }
  useEffect(()=>{
    mounted.current=true;let cancelled=false;const controller=new AbortController();
    setLoading(true);setError('');setNotice('');setConfirmed(false);setIntent(null);setManual(null);setManualRevision(null);setCashfree(null);setUnknownCreate(false);createAttempt.current=null;finished.current=false;
    const relevant=()=>!cancelled&&currentBinding.current===binding;
    const review={outletId,revision:order.revision,expectedTotalPaise:order.totalPaise};
    Promise.allSettled([
      api(`/api/orders/${order.id}/upi`,{method:'POST',body:review,signal:controller.signal}),
      api(`/api/orders/${order.id}/cashfree?outletId=${encodeURIComponent(outletId)}`,{signal:controller.signal}),
    ]).then(async results=>{
      if(!relevant())return;
      const [display,recovery]=results;
      if(display.status==='fulfilled') {
        setManual(display.value.manual||null);setManualRevision(display.value.orderRevision??null);setManualBinding(binding);setCashfree(display.value.cashfree||null);
        setQrMode(display.value.manual?.qrImageUrl?'uploaded':'generated');
        if(display.value.activeIntent){setIntent(display.value.activeIntent);setMode('cashfree');}
      }
      if(recovery.status==='fulfilled') {
        setCashfree(recovery.value.cashfree||display.value?.cashfree||null);
        if(recovery.value.intent){setIntent(recovery.value.intent);if(ACTIVE.has(recovery.value.intent.status)||recovery.value.intent.status==='paid')setMode('cashfree');}
        if(recovery.value.intent?.status==='paid') {
          const paid=await api(`/api/orders/${order.id}/cashfree/verify`,{method:'POST',body:{outletId,intentId:recovery.value.intent.id}});
          if(relevant())await acceptVerified(paid);
        }
      }
      if(!relevant())return;
      if(display.status==='rejected'&&display.reason?.name!=='AbortError')setError(display.reason.message||'UPI display could not be loaded.');
      else if(recovery.status==='rejected'&&recovery.reason?.name!=='AbortError')setError(recovery.reason.message||'Existing payment status could not be checked.');
      if(recovery.status==='rejected')setUnknownCreate(true);
    }).catch(failure=>{if(relevant()&&failure.name!=='AbortError')setError(failure.message||'Payment details could not be loaded.');})
      .finally(()=>{if(relevant())setLoading(false);});
    return()=>{cancelled=true;mounted.current=false;controller.abort();};
  },[api,outletId,order.id,order.revision,order.totalPaise,version]);

  async function createCheckout() {
    if(busy||finished.current)return;
    if(!createAttempt.current) {
      const customerPhone=phone.replace(/[\s()+-]/g,'');
      if(!/^\d{10,15}$/.test(customerPhone)){setError('Enter the customer’s actual phone number using 10 to 15 digits.');return;}
      createAttempt.current={outletId,commandId:crypto.randomUUID(),revision:order.revision,expectedTotalPaise:order.totalPaise,customerPhone};
    }
    const startedBinding=currentBinding.current;
    setBusy('creating');setError('');setNotice('');setConfirmed(false);callbacks.current.onManualReady?.(false);callbacks.current.onGatewayPending?.(true);
    try {
      const result=await api(`/api/orders/${order.id}/cashfree`,{method:'POST',body:createAttempt.current});
      if(!mounted.current||currentBinding.current!==startedBinding)return;
      setIntent(result.intent||null);setUnknownCreate(false);setMode('cashfree');
      if(!result.intent)throw new Error('The payment server did not return a checkout attempt. Check the existing attempt before trying again.');
      if(result.intent.status==='paid')await acceptVerified(await api(`/api/orders/${order.id}/cashfree/verify`,{method:'POST',body:{outletId,intentId:result.intent.id}}));
      else setNotice(result.intent.mode==='sandbox'?'Test checkout created. Sandbox payments do not transfer real money.':'Checkout created. Waiting for server-verified payment.');
    } catch(failure) {
      if(!mounted.current||currentBinding.current!==startedBinding)return;
      const uncertain=!failure.status||failure.status>=500;setUnknownCreate(uncertain);setError(uncertain?`${failure.message} Retry the same checkout request to confirm its result.`:failure.message);
      if(!uncertain)createAttempt.current=null;
      try {
        const recovery=await api(`/api/orders/${order.id}/cashfree?outletId=${encodeURIComponent(outletId)}`);
        if(!mounted.current||currentBinding.current!==startedBinding)return;
        setCashfree(recovery.cashfree||null);setIntent(recovery.intent||null);
        if(recovery.intent){setMode('cashfree');setUnknownCreate(false);}
        else if(failure.status){setUnknownCreate(false);createAttempt.current=null;}
      } catch { /* Retain the frozen attempt until its result can be checked. */ }
    } finally {if(mounted.current&&currentBinding.current===startedBinding)setBusy('');}
  }
  async function checkPayment({quiet=false,cancel=false}={}) {
    if(checking.current||finished.current||!intent)return;
    checking.current=true;const startedBinding=currentBinding.current;
    if(!quiet)setBusy(cancel?'cancelling':'checking');
    if(!quiet){setError('');setNotice('');}
    try {
      const result=await api(`/api/orders/${order.id}/cashfree/${cancel?'cancel':'verify'}`,{method:'POST',body:{outletId,intentId:intent.id}});
      if(!mounted.current||currentBinding.current!==startedBinding)return;
      if(result.verified===true) {
        if(await acceptVerified(result)){if(result.intent)setIntent(result.intent);return;}
        setUnknownCreate(true);
        throw new Error('The verified response does not match this bill. Keep the payment locked and ask a supervisor to reconcile it.');
      }
      if(result.intent)setIntent(result.intent);
      if(['cancelled','expired','creation_failed'].includes(result.status)||result.cancelled){createAttempt.current=null;setUnknownCreate(false);setNotice('The checkout is closed. You can start another checkout or confirm a manual payment.');}
      else if(!quiet)setNotice('Payment has not been verified yet. A scan or screenshot does not confirm receipt.');
    } catch(failure) {if(mounted.current&&currentBinding.current===startedBinding&&!quiet)setError(failure.message||'The payment status could not be verified.');}
    finally {checking.current=false;if(!quiet&&mounted.current&&currentBinding.current===startedBinding)setBusy('');}
  }
  useEffect(()=>{
    if(!intent||!ACTIVE.has(intent.status)||mode!=='cashfree'||loading)return;
    let ended=false,timer,attempts=0;
    const tick=async()=>{if(ended||finished.current)return;if(attempts++>=45){setNotice('Automatic checks have paused. Use Check payment status to continue.');return;}await checkPayment({quiet:true});if(!ended&&!finished.current)timer=setTimeout(tick,4000);};
    timer=setTimeout(tick,4000);return()=>{ended=true;clearTimeout(timer);};
  },[intent?.id,intent?.status,mode,loading]);
  function chooseMode(next){if(blocked&&next==='manual')return;setConfirmed(false);setError('');setNotice('');setMode(next);}
  async function copyCheckout(){try{await navigator.clipboard.writeText(checkout);setNotice('Checkout link copied. Share it with this customer only.');}catch{setNotice('Select and copy the checkout link below.');}}

  return <section className="upp-panel" aria-label="UPI payment options" aria-busy={loading}>
    <div className="upp-payment-tabs" role="group" aria-label="UPI confirmation method">
      <button type="button" aria-pressed={mode==='manual'} className={mode==='manual'?'active':''} disabled={loading||!!busy||blocked} onClick={()=>chooseMode('manual')}><QrCode size={15}/>Manual UPI</button>
      <button type="button" aria-pressed={mode==='cashfree'} className={mode==='cashfree'?'active':''} disabled={loading||!!busy} onClick={()=>chooseMode('cashfree')}><ShieldCheck size={15}/>Cashfree verification</button>
    </div>
    {loading&&<p className="upp-help" role="status">Loading bill payment details…</p>}
    {error&&<div className="upp-error" role="alert"><AlertCircle size={16}/><p>{error}</p></div>}
    {notice&&<p className="upp-payment-notice" role="status">{notice}</p>}
    {!loading&&mode==='manual'&&<>
      <div className="upp-payee-summary"><div><span>Customer pays</span><strong>{money(order.totalPaise)}</strong></div><div><span>Payee</span><strong>{manual?.payeeName||manual?.upiId||'Confirm in the banking app'}</strong>{manual?.upiId&&<small>{manual.upiId}</small>}</div></div>
      {manual?.enabled&&sameBill&&(uri||stored)?<>
        {uri&&stored&&<div className="upp-qr-choice" role="group" aria-label="UPI QR source"><button type="button" aria-pressed={qrMode==='generated'} onClick={()=>{setQrMode('generated');setConfirmed(false);}}>Bill-specific QR</button><button type="button" aria-pressed={qrMode==='uploaded'} onClick={()=>{setQrMode('uploaded');setConfirmed(false);}}>Uploaded QR</button></div>}
        <div className="upp-qr-display"><div className="upp-qr-frame" ref={qrFrame}>{(qrMode==='uploaded'||!uri)&&stored?(storedImage.url?<img src={storedImage.url} alt="Uploaded static restaurant UPI QR"/>:storedImage.error?<div><p role="alert">{storedImage.error}</p><button type="button" className="button secondary" onClick={()=>{setConfirmed(false);storedImage.reload();}}>Reload uploaded QR</button></div>:<p role="status">Loading uploaded QR…</p>):generated.url?<img src={generated.url} alt={`Bill-specific UPI QR for ${money(order.totalPaise)}`}/>:<p>Generating QR…</p>}</div><p>{(qrMode==='uploaded'||!uri)&&stored?'This uploaded QR has no bill-bound amount. Confirm the payee and ask the customer to enter the exact amount above.':'Scan this QR in a UPI app. The amount and bill reference are included.'}</p></div>
        {generated.error&&qrMode!=='uploaded'&&<p className="upp-error" role="alert">{generated.error}</p>}
        <p className="upp-reference">Bill reference: <strong>{manual.reference}</strong></p>
      </>:<div className="upp-inline-note"><Info size={16}/><p>{sameBill?(manual?.hasQrImage&&!manual?.enabled?'A restaurant QR is saved, but its display is disabled. Ask the owner to enable manual UPI in Settings → Payments and save.':'A restaurant QR is not configured. Confirm the exact funds received through your banking app before recording this manual UPI payment.'):'Payment details must match this saved bill. Reload the payment details or reopen the bill before continuing.'}</p></div>}
      <label className="upp-check upp-funds-confirmation"><input type="checkbox" aria-label="Cashier confirmed funds received" checked={confirmed} disabled={!sameBill||loading||!!busy||blocked} onChange={event=>setConfirmed(event.target.checked)}/><span>Cashier confirmed funds received</span></label>
      <p className="upp-help">Check the transaction in your bank or merchant app. This checkbox records your confirmation; it does not verify the bank payment automatically.</p>
    </>}
    {!loading&&mode==='cashfree'&&<>
      <div className="upp-gateway-intro"><ShieldCheck size={20}/><div><h3>Verified online payment</h3><p>The customer opens Cashfree on their phone. Plateora settles this bill only after the server confirms the matching successful payment.</p></div></div>
      {intent?.mode==='sandbox'&&<p className="upp-sandbox">Sandbox checkout · test payments do not transfer real money.</p>}
      {active&&!intentMatches&&<p className="upp-error" role="alert">The checkout amount or currency does not match this bill. Verify or cancel it before collecting payment.</p>}
      {checkout&&active&&<div className="upp-qr-display"><div className="upp-qr-frame">{checkoutQr.url?<img src={checkoutQr.url} alt={`Cashfree checkout QR for ${money(intent.amountPaise)}`}/>:<p>Generating checkout QR…</p>}</div><p>Scan to open secure checkout for <strong>{money(intent.amountPaise)}</strong>.</p><button type="button" className="button secondary" onClick={copyCheckout}><Copy size={14}/>Copy checkout link</button><input aria-label="Customer checkout link" className="upp-checkout-link" readOnly value={checkout} onFocus={event=>event.target.select()}/></div>}
      {active&&!checkout&&<div className="upp-inline-note"><AlertCircle size={16}/><p>The checkout attempt is saved, but a customer link is not available. Verify or cancel this attempt before recording another payment.</p></div>}
      {checkoutQr.error&&<p className="upp-error" role="alert">{checkoutQr.error}</p>}
      {!active&&!unknownCreate&&<>
        <label className="upp-customer-phone">Customer phone number<input aria-label="Cashfree customer phone" type="tel" autoComplete="tel" inputMode="tel" maxLength={20} value={phone} disabled={!!busy} onChange={event=>setPhone(event.target.value)} placeholder="Customer’s actual phone number"/></label>
        <button type="button" className="button primary upp-start-checkout" disabled={!!busy||!cashfree?.enabled||!cashfree?.ready} onClick={createCheckout}><Smartphone size={16}/>{busy==='creating'?'Creating checkout…':'Create Cashfree checkout'}</button>
        {(!cashfree?.enabled||!cashfree?.ready)&&<p className="upp-help">{cashfree?.reason||'Cashfree needs merchant credentials on the server and a public HTTPS checkout origin. Use manual UPI while the owner connects it.'}</p>}
      </>}
      {unknownCreate&&<div className="upp-inline-note"><AlertCircle size={16}/><div><p>The last checkout request is unconfirmed. Retry that same request before using another payment method.</p>{createAttempt.current?<button type="button" className="button secondary" disabled={!!busy} onClick={createCheckout}>Retry saved checkout request</button>:<button type="button" className="button secondary" disabled={!!busy} onClick={()=>setVersion(value=>value+1)}>Reload payment status</button>}</div></div>}
      {intent&&<div className="upp-gateway-status"><span>Checkout status: <strong>{intent.status.replaceAll('_',' ')}</strong></span><small>Reference: {intent.providerOrderId}</small></div>}
      {intent&&(active||intent.status==='paid')&&<div className="upp-gateway-actions"><button type="button" className="button primary" disabled={!!busy} onClick={()=>checkPayment()}><RefreshCw size={15}/>{busy==='checking'?'Checking payment…':'Check payment status'}</button>{active&&<button type="button" className="button secondary" disabled={!!busy} onClick={()=>checkPayment({cancel:true})}><X size={15}/>{busy==='cancelling'?'Checking cancellation…':'Cancel pending checkout'}</button>}</div>}
      {blocked&&<p className="upp-help">Manual payment recording is locked while this Cashfree attempt is pending. Closing the dialog does not cancel a checkout.</p>}
    </>}
    {!loading&&error&&<button type="button" className="button ghost upp-reload" disabled={!!busy||Boolean(createAttempt.current)} onClick={()=>setVersion(value=>value+1)}><RefreshCw size={14}/>Reload payment details</button>}
  </section>;
}
