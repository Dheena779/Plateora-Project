import {imageDimensions} from './raster-image.mjs';
import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';

// Cashfree PG REST: pinned to the documented 2026-01-01 API. Merchant secrets
// stay in the server credential resolver and are never persisted or returned.
export const CASHFREE_API_VERSION='2026-01-01';
const MAX_IMAGE=512*1024,MAX_PIXELS=4_000_000,MAX_WEBHOOK=1024*1024;
const ACTIVE_STATES=['creating','active','reconcile'];
const MODES=['sandbox','live'];
const BASE={sandbox:'https://sandbox.cashfree.com/pg',live:'https://api.cashfree.com/pg'};
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const hash=value=>createHash('sha256').update(value).digest('hex');
const amountString=paise=>`${Math.floor(paise/100)}.${String(paise%100).padStart(2,'0')}`;
const own=(object,key)=>plain(object)&&Object.hasOwn(object,key)?object[key]:undefined;

export function environmentCashfreeCredentials({businessId,outletId,mode},env=process.env){
  try{
    const accounts=JSON.parse(env.MALAR_CASHFREE_ACCOUNTS||'{}'),business=own(accounts,businessId);
    const outlet=own(own(business,'outlets'),outletId),entry=own(outlet,mode)||own(business,mode);
    if(!plain(entry)||typeof entry.clientId!=='string'||!entry.clientId.trim()||typeof entry.clientSecret!=='string'||!entry.clientSecret)return null;
    return {clientId:entry.clientId.trim(),clientSecret:entry.clientSecret,returnUrl:entry.returnUrl,notifyUrl:entry.notifyUrl};
  }catch{return null;}
}

export function verifyCashfreeWebhookSignature(rawBody,headers,secret,{now=Date.now(),toleranceMs=300_000}={}){
  if(!Buffer.isBuffer(rawBody)||rawBody.length>MAX_WEBHOOK||typeof secret!=='string'||!secret)return false;
  const timestamp=headers?.['x-webhook-timestamp'],signature=headers?.['x-webhook-signature'];
  if(typeof timestamp!=='string'||!/^\d{13}$/.test(timestamp)||typeof signature!=='string'||!/^[A-Za-z0-9+/]{43}=$/.test(signature))return false;
  const when=Number(timestamp);if(!Number.isSafeInteger(when)||Math.abs(now-when)>toleranceMs)return false;
  const expected=createHmac('sha256',secret).update(timestamp,'utf8').update(rawBody).digest(),received=Buffer.from(signature,'base64');
  return received.length===expected.length&&timingSafeEqual(received,expected);
}

export function validateQrImage(value,fail){
  if(!plain(value)||!['image/png','image/jpeg','image/webp'].includes(value.mimeType)||typeof value.base64!=='string'||!value.base64||value.base64.length>Math.ceil(MAX_IMAGE/3)*4||!/^[A-Za-z0-9+/]*={0,2}$/.test(value.base64))fail(400,'Upload a PNG, JPG or WEBP QR image up to 512 KB.');
  const bytes=Buffer.from(value.base64,'base64');if(bytes.length>MAX_IMAGE||bytes.toString('base64')!==value.base64)fail(400,'The QR image encoding is invalid.');
  const size=imageDimensions(bytes,value.mimeType);if(!size||size.some(number=>number<1||number>4096)||size[0]*size[1]>MAX_PIXELS)fail(400,'The QR image must be a valid raster image up to four megapixels.');
  return {bytes,mimeType:value.mimeType};
}

export function financialFingerprint(db,order){
  const keys=['id','outlet_id','order_type','source','channel','fulfillment_mode','tax_config_json','tax_breakdown_source','subtotal_paise','delivery_fee_paise','discount_paise','discount_type','discount_value','discount_reason','tax_paise','cgst_paise','sgst_paise','unallocated_tax_paise','taxable_paise','base_subtotal_paise','total_paise','round_off_paise','round_off_mode','round_off_target_paise','round_off_reason'];
  const lineKeys=['id','menu_item_id','name','price_paise','quantity','notes','tax_bps','tax_mode','cgst_bps','sgst_bps','cgst_paise','sgst_paise','unallocated_tax_paise','tax_paise','discount_paise','taxable_paise','base_subtotal_paise','tax_breakdown_source','preparation_mode'];
  const snapshot=Object.fromEntries(keys.map(key=>[key,order[key]??null]));
  if (order.packaging_fee_per_item_paise) snapshot.packagingFeePerItemPaise = order.packaging_fee_per_item_paise;
  snapshot.lines=db.prepare('SELECT * FROM order_items WHERE order_id=? ORDER BY id').all(order.id).map(line=>Object.fromEntries(lineKeys.map(key=>[key,line[key]??null])));
  if (order.packaging_uses_menu) {
    snapshot.packagingRates = db.prepare('SELECT packaging_rate_paise FROM order_items WHERE order_id=? ORDER BY id')
      .all(order.id).map(line => line.packaging_rate_paise);
  }
  return hash(JSON.stringify(snapshot));
}

export function createUpiPayments(ctx,{fetchImpl=globalThis.fetch,credentialResolver=environmentCashfreeCredentials,publicOrigin=()=>process.env.MALAR_PUBLIC_ORIGIN||'',now=()=>Date.now(),timeoutMs=12_000,webhookToleranceMs=300_000,checkoutLifetimeMs=20*60_000}={}){
  const {db,fail,permission,outletFor,transaction}=ctx,tx=fn=>transaction(db,fn),inflight=new Map();
  const text=(value,label,max=150,optional=false)=>{
    if(typeof value!=='string'||value.length>max||(!optional&&!value.trim()))fail(400,`${label} is invalid.`);return value.trim();
  };
  db.exec(`CREATE TABLE IF NOT EXISTS outlet_payment_settings(
    outlet_id TEXT PRIMARY KEY REFERENCES outlets(id),business_id TEXT NOT NULL,
    manual_enabled INTEGER NOT NULL DEFAULT 0,upi_id TEXT NOT NULL DEFAULT '',payee_name TEXT NOT NULL DEFAULT '',
    qr_mime TEXT,qr_image BLOB,cashfree_enabled INTEGER NOT NULL DEFAULT 0,cashfree_mode TEXT NOT NULL DEFAULT 'sandbox',updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cashfree_intents(
    id TEXT PRIMARY KEY,business_id TEXT NOT NULL,outlet_id TEXT NOT NULL REFERENCES outlets(id),order_id TEXT NOT NULL REFERENCES orders(id),
    order_revision INTEGER NOT NULL,amount_paise INTEGER NOT NULL,financial_hash TEXT NOT NULL,currency TEXT NOT NULL DEFAULT 'INR',
    mode TEXT NOT NULL,account_fingerprint TEXT NOT NULL,provider_order_id TEXT NOT NULL UNIQUE,idempotency_key TEXT NOT NULL,
    request_json TEXT NOT NULL,payment_session_id TEXT,state TEXT NOT NULL,initiated_by_id TEXT NOT NULL,
    initiated_by_name TEXT NOT NULL,initiated_by_role TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
    verified_payment_id TEXT,verified_at TEXT,last_error TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX IF NOT EXISTS cashfree_one_active_bill ON cashfree_intents(business_id,outlet_id,order_id) WHERE state IN ('creating','active','reconcile');
    CREATE TABLE IF NOT EXISTS cashfree_verified_payments(
      mode TEXT NOT NULL,account_fingerprint TEXT NOT NULL,provider_payment_id TEXT NOT NULL,
      intent_id TEXT NOT NULL REFERENCES cashfree_intents(id),business_id TEXT NOT NULL,outlet_id TEXT NOT NULL,
      order_id TEXT NOT NULL,amount_paise INTEGER NOT NULL,currency TEXT NOT NULL,verified_at TEXT NOT NULL,
      PRIMARY KEY(mode,account_fingerprint,provider_payment_id),UNIQUE(intent_id));
    CREATE TABLE IF NOT EXISTS cashfree_webhook_receipts(
      event_hash TEXT PRIMARY KEY,intent_id TEXT NOT NULL REFERENCES cashfree_intents(id),provider_payment_id TEXT,
      event_type TEXT NOT NULL,received_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cashfree_checkout_tokens(
      token_hash TEXT PRIMARY KEY,intent_id TEXT NOT NULL REFERENCES cashfree_intents(id),expires_at INTEGER NOT NULL,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS cashfree_checkout_intent ON cashfree_checkout_tokens(intent_id);`);
  const iso=()=>new Date(now()).toISOString();
  function authorize(user,outletId,module='billing',write=false){
    const current=db.prepare('SELECT * FROM users WHERE id=?').get(user?.id);
    if(!current||current.active===0)fail(403,'Your account no longer has access.');
    permission(current,module,write);const outlet=outletFor(current,outletId);
    if(!outlet?.business_id||current.business_id!==outlet.business_id)fail(403,'This outlet belongs to another restaurant account.');
    return {user:current,outlet};
  }
  const settingsRow=outlet=>db.prepare('SELECT * FROM outlet_payment_settings WHERE outlet_id=? AND business_id=?').get(outlet.id,outlet.business_id);
  function credentials(outlet,mode){
    const value=credentialResolver({businessId:outlet.business_id,outletId:outlet.id,mode});
    return plain(value)&&typeof value.clientId==='string'&&value.clientId&&typeof value.clientSecret==='string'&&value.clientSecret?value:null;
  }
  function checkoutOrigin(mode){
    const value=typeof publicOrigin==='function'?publicOrigin():publicOrigin;
    if(!value)return null;
    try {const url=new URL(value);if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||!['https:','http:'].includes(url.protocol))return null;
      const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
      if(url.protocol!=='https:'&&!(mode==='sandbox'&&local))return null;
      if(mode==='live'&&local)return null;
      return url.origin;
    } catch{return null;}
  }
  function gatewayAvailability(outlet){
    const row=settingsRow(outlet),mode=row?.cashfree_mode||'sandbox',enabled=Boolean(row?.cashfree_enabled),configured=Boolean(credentials(outlet,mode)),origin=checkoutOrigin(mode);
    return {enabled,mode,configured,ready:enabled&&configured&&Boolean(origin),apiVersion:CASHFREE_API_VERSION,reason:!enabled?'Cashfree checkout is disabled.':!configured?'Cashfree merchant credentials must be configured on the server.':!origin?'Configure a public HTTPS checkout origin on the server; local HTTP is accepted only for sandbox testing.':mode==='sandbox'?'Sandbox checkout is configured; test payments do not move real money.':'Cashfree checkout is configured. Payment is recorded only after server verification.'};
  }
  function assertPaymentEnvironment(order,mode){
    if(mode==='sandbox'&&order.source!=='simulation')fail(409,'Use a simulated test order, or configure live payments for a real bill. Sandbox payments cannot settle an ordinary sale.');
    if(mode==='live'&&order.source==='simulation')fail(400,'Simulated orders cannot collect a real gateway payment.');
  }
  function gatewayForOrder(outlet,order){const availability=gatewayAvailability(outlet);try{assertPaymentEnvironment(order,availability.mode);}catch(error){return {...availability,ready:false,reason:error.message};}return availability;}
  function requiredCredentials(outlet,mode,accountFingerprint){
    const value=credentials(outlet,mode);if(!value)fail(503,'Cashfree merchant credentials are not configured on the server. Manual payment recording remains available.');
    if(accountFingerprint&&hash(value.clientId)!==accountFingerprint)fail(409,'The Cashfree merchant account changed. Restore the original merchant connection to verify this payment.');return value;
  }
  const imageUrl=outletId=>`/api/payment-settings/qr?outletId=${encodeURIComponent(outletId)}`;
  function shapeSettings(outlet){const row=settingsRow(outlet);return {outletId:outlet.id,manualUpi:{enabled:Boolean(row?.manual_enabled),upiId:row?.upi_id||'',payeeName:row?.payee_name||'',hasQrImage:Boolean(row?.qr_image),qrImageUrl:row?.qr_image?imageUrl(outlet.id):null},cashfree:gatewayAvailability(outlet)};}
  function getSettings(user,outletId){const auth=authorize(user,outletId,'settings');return shapeSettings(auth.outlet);}
  function saveSettings(user,outletId,body){
    const auth=authorize(user,outletId,'settings',true);if(auth.user.role!=='owner')fail(403,'Only the restaurant owner can change payment settings.');
    if(!plain(body)||Object.keys(body).some(key=>!['outletId','commandId','manualUpi','cashfree','qrImage'].includes(key)))fail(400,'Provide only manual UPI and Cashfree display settings. Merchant secrets are server configuration.');
    const existing=settingsRow(auth.outlet),manual=body.manualUpi??{},cashfree=body.cashfree??{};
    if(!plain(manual)||!plain(cashfree)||Object.keys(manual).some(key=>!['enabled','upiId','payeeName'].includes(key))||Object.keys(cashfree).some(key=>!['enabled','mode'].includes(key)))fail(400,'Payment settings are invalid.');
    const enabled=manual.enabled??Boolean(existing?.manual_enabled),gateway=cashfree.enabled??Boolean(existing?.cashfree_enabled),mode=cashfree.mode??existing?.cashfree_mode??'sandbox';
    if(typeof enabled!=='boolean'||typeof gateway!=='boolean'||!MODES.includes(mode))fail(400,'Choose valid payment enablement and Cashfree environment.');
    const upiId=text(manual.upiId??existing?.upi_id??'','UPI ID',300,true),payeeName=text(manual.payeeName??existing?.payee_name??'','Payee name',100,true);
    if(upiId&&!/^[A-Za-z0-9][A-Za-z0-9._-]{1,255}@[A-Za-z][A-Za-z0-9._-]{1,63}$/.test(upiId))fail(400,'Enter a valid UPI ID such as restaurant@bank.');
    const qr=body.qrImage===undefined?{bytes:existing?.qr_image??null,mimeType:existing?.qr_mime??null}:body.qrImage===null?{bytes:null,mimeType:null}:validateQrImage(body.qrImage,fail);
    if(enabled&&!(upiId&&payeeName)&&!qr.bytes)fail(400,'Enter a UPI ID and payee name, or upload the restaurant QR image.');
    return tx(()=>{db.prepare(`INSERT INTO outlet_payment_settings(outlet_id,business_id,manual_enabled,upi_id,payee_name,qr_mime,qr_image,cashfree_enabled,cashfree_mode,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(outlet_id) DO UPDATE SET manual_enabled=excluded.manual_enabled,upi_id=excluded.upi_id,payee_name=excluded.payee_name,qr_mime=excluded.qr_mime,qr_image=excluded.qr_image,cashfree_enabled=excluded.cashfree_enabled,cashfree_mode=excluded.cashfree_mode,updated_at=excluded.updated_at WHERE outlet_payment_settings.business_id=excluded.business_id`).run(auth.outlet.id,auth.outlet.business_id,Number(enabled),upiId,payeeName,qr.mimeType,qr.bytes,Number(gateway),mode,iso());ctx.audit?.(auth.user,auth.outlet.id,'payment.settings_updated',auth.outlet.id);return shapeSettings(auth.outlet);});
  }
  function getQrImage(user,outletId){
    let auth;try{auth=authorize(user,outletId,'settings');}catch(error){if(error.status!==403)throw error;auth=authorize(user,outletId,'billing');}
    const row=settingsRow(auth.outlet);if(!row?.qr_image)fail(404,'No restaurant QR image is configured.');
    return {bytes:Buffer.from(row.qr_image),mimeType:row.qr_mime,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Disposition':'inline'}};
  }
  function orderFor(user,outletId,orderId,write=true){const auth=authorize(user,outletId,'billing',write);if(write&&!['owner','manager','cashier'].includes(auth.user.role))fail(403,'A cashier or supervisor must manage payment.');const order=ctx.findOrder(orderId,auth.outlet.id);if(!order)fail(404,'Order not found.');return {...auth,order};}
  function review(order,body){if(!Number.isSafeInteger(body?.revision)||!Number.isSafeInteger(body?.expectedTotalPaise)||body.revision!==order.revision||body.expectedTotalPaise!==order.total_paise)fail(409,'The bill changed. Refresh and review its amount before continuing.');if(order.status!=='open'||order.payment_status==='paid')fail(409,'This bill is no longer awaiting payment.');if(!Number.isSafeInteger(order.total_paise)||order.total_paise<=0)fail(409,'This bill has no positive amount to collect.');}
  function manualForOrder(user,outletId,orderId,body){
    const auth=orderFor(user,outletId,orderId);review(auth.order,body);const cfg=shapeSettings(auth.outlet),active=activeFor(auth.order.id);
    const reference=`MLR-${auth.order.id.replaceAll('-','').slice(0,20)}-${auth.order.revision}`;
    let upiUrl=null;if(cfg.manualUpi.enabled&&cfg.manualUpi.upiId){const params=new URLSearchParams({pa:cfg.manualUpi.upiId,pn:cfg.manualUpi.payeeName,am:amountString(auth.order.total_paise),cu:'INR',tr:reference,tn:`Plateora ${auth.order.number}`});upiUrl=`upi://pay?${params}`;}
    return {manual:{...cfg.manualUpi,qrImageUrl:cfg.manualUpi.enabled?cfg.manualUpi.qrImageUrl:null,upiUrl,amountPaise:auth.order.total_paise,reference,currency:'INR',requiresManualConfirmation:true,verified:false,staticQrAmountBound:false,manualBlocked:Boolean(active)},cashfree:gatewayForOrder(auth.outlet,auth.order),activeIntent:active?publicIntent(active):null,orderRevision:auth.order.revision,order:ctx.orderShape(auth.order)};
  }
  function checkoutFor(row,create=false){
    const origin=checkoutOrigin(row.mode);if(!origin||!ACTIVE_STATES.includes(row.state))return null;
    let previous;try{previous=new URL(JSON.parse(row.request_json).order_meta?.return_url);}catch{}
    if(previous&&previous.origin===origin){const token=/^\/payments\/cashfree\/checkout\/([a-f0-9]{64})$/.exec(previous.pathname)?.[1];const saved=token&&db.prepare('SELECT expires_at FROM cashfree_checkout_tokens WHERE token_hash=? AND intent_id=?').get(hash(token),row.id);if(saved&&saved.expires_at>now())return origin+previous.pathname;}
    if(!create)return null;
    const token=randomBytes(32).toString('hex'),expires=Math.min(now()+checkoutLifetimeMs,Date.parse(row.created_at)+checkoutLifetimeMs);
    if(expires<=now())return null;
    db.prepare('DELETE FROM cashfree_checkout_tokens WHERE expires_at<?').run(now());
    db.prepare('INSERT INTO cashfree_checkout_tokens(token_hash,intent_id,expires_at,created_at) VALUES (?,?,?,?)').run(hash(token),row.id,expires,iso());
    return `${origin}/payments/cashfree/checkout/${token}`;
  }
  const publicIntent=row=>({id:row.id,provider:'cashfree',providerOrderId:row.provider_order_id,paymentSessionId:row.payment_session_id,checkoutUrl:checkoutFor(row),mode:row.mode,amountPaise:row.amount_paise,currency:row.currency,orderRevision:row.order_revision,status:row.state,createdAt:row.created_at,verifiedAt:row.verified_at||null,paymentId:row.verified_payment_id||null});
  const activeFor=orderId=>db.prepare("SELECT * FROM cashfree_intents WHERE order_id=? AND state IN ('creating','active','reconcile') ORDER BY created_at DESC LIMIT 1").get(orderId);
  function assertFinancialEditAllowed(orderId,path=''){
    if(!/\/(?:items|discount|roundoff|cancel|merge|pay|move|edit|delete|void|loyalty)(?:$|\?)/.test(path)&&!['items','discount','roundoff','cancel','merge','pay','move','edit','delete','void','loyalty'].includes(path))return;
    if(activeFor(orderId))fail(409,'This bill has an active Cashfree payment. Verify or cancel it before changing the bill or recording another payment.');
  }
  function intentFor(auth,body={}){const row=body.intentId?db.prepare('SELECT * FROM cashfree_intents WHERE id=? AND order_id=? AND outlet_id=? AND business_id=?').get(body.intentId,auth.order.id,auth.outlet.id,auth.outlet.business_id):db.prepare('SELECT * FROM cashfree_intents WHERE order_id=? AND outlet_id=? AND business_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(auth.order.id,auth.outlet.id,auth.outlet.business_id);if(!row)fail(404,'No Cashfree payment was started for this bill.');return row;}
  async function provider(intent,outlet,path,{method='GET',body}={}){
    const creds=requiredCredentials(outlet,intent.mode,intent.account_fingerprint);let response;
    try{response=await fetchImpl(BASE[intent.mode]+path,{method,redirect:'error',signal:AbortSignal.timeout(timeoutMs),headers:{'Content-Type':'application/json','Accept':'application/json','x-api-version':CASHFREE_API_VERSION,'x-client-id':creds.clientId,'x-client-secret':creds.clientSecret,'x-request-id':randomUUID(),...(method==='POST'?{'x-idempotency-key':intent.idempotency_key}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});}
    catch{const error=new Error('Cashfree could not be reached. Retry to confirm the same payment attempt.');error.status=503;throw error;}
    let data;try{const raw=await response.text();if(raw.length>1_000_000)throw new Error();data=JSON.parse(raw);}catch{fail(502,'Cashfree returned an unreadable response. Retry status verification.');}
    if(!response.ok){const error=new Error(response.status===401||response.status===403?'Cashfree merchant credentials were rejected. Ask the owner to review the server connection.':'Cashfree could not complete the request. Retry or check the merchant dashboard.');error.status=502;error.providerStatus=response.status;throw error;}
    return data;
  }
  function toPaise(value){if(typeof value!=='number'&&typeof value!=='string')return null;const number=Number(value);if(!Number.isFinite(number)||number<0||Math.abs(number*100-Math.round(number*100))>1e-6)return null;const result=Math.round(number*100);return Number.isSafeInteger(result)?result:null;}
  function validateProviderOrder(intent,data){if(!plain(data)||data.order_id!==intent.provider_order_id||data.order_currency!=='INR'||toPaise(data.order_amount)!==intent.amount_paise)fail(409,'The Cashfree order does not match this bill amount and currency. Reconciliation is required.');}
  function safeProviderUrl(value,label){if(value===undefined||value===null||value==='')return undefined;let url;try{url=new URL(value);}catch{fail(503,`The server ${label} URL is invalid.`);}if(url.protocol!=='https:'||url.username||url.password)fail(503,`The server ${label} URL must use HTTPS.`);return url.href;}
  async function createCashfreeOrder(user,outletId,orderId,body){
    let auth=orderFor(user,outletId,orderId);review(auth.order,body);
    if(auth.order.total_paise<100)fail(400,'Cashfree requires an order amount of at least ₹1.');
    const cfg=shapeSettings(auth.outlet);if(!cfg.cashfree.enabled)fail(409,'Cashfree is not enabled for this outlet.');assertPaymentEnvironment(auth.order,cfg.cashfree.mode);const creds=requiredCredentials(auth.outlet,cfg.cashfree.mode);if(!cfg.cashfree.ready)fail(503,cfg.cashfree.reason);
    const phone=text(body.customerPhone,'Customer phone',15);if(!/^\d{10,15}$/.test(phone))fail(400,'Enter the customer phone number using 10 to 15 digits.');
    const email=body.customerEmail===undefined?'':text(body.customerEmail,'Customer email',254,true);if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'Customer email is invalid.');
    let intent=tx(()=>{let existing=activeFor(auth.order.id);if(existing){if(existing.business_id!==auth.outlet.business_id||existing.outlet_id!==auth.outlet.id||existing.financial_hash!==financialFingerprint(db,auth.order))fail(409,'An earlier Cashfree payment still needs verification or cancellation.');if(existing.mode!==cfg.cashfree.mode||existing.account_fingerprint!==hash(creds.clientId))fail(409,'Restore the original Cashfree merchant environment before verifying this payment.');const request=JSON.parse(existing.request_json);if(request.customer_details.customer_phone!==phone||String(request.customer_details.customer_email||'')!==email)fail(409,'Retry the original customer details or cancel the existing payment first.');return existing;}
      const id=randomUUID(),providerId=`malar_${id.replaceAll('-','')}`,created=iso(),customerId=`malar_${hash(auth.order.id).slice(0,24)}`;
      const meta={payment_methods:'upi'},returnUrl=safeProviderUrl(creds.returnUrl,'Cashfree return'),notifyUrl=safeProviderUrl(creds.notifyUrl,'Cashfree webhook');if(returnUrl)meta.return_url=returnUrl;if(notifyUrl)meta.notify_url=notifyUrl;
      const request={order_id:providerId,order_amount:auth.order.total_paise/100,order_currency:'INR',customer_details:{customer_id:customerId,customer_phone:phone,...(email?{customer_email:email}:{}),customer_name:auth.order.customer_name||'Restaurant customer'},order_meta:meta,order_expiry_time:new Date(now()+checkoutLifetimeMs).toISOString(),order_note:`Plateora ${auth.order.number}`};
      db.prepare(`INSERT INTO cashfree_intents(id,business_id,outlet_id,order_id,order_revision,amount_paise,financial_hash,mode,account_fingerprint,provider_order_id,idempotency_key,request_json,state,initiated_by_id,initiated_by_name,initiated_by_role,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'creating',?,?,?,?,?)`).run(id,auth.outlet.business_id,auth.outlet.id,auth.order.id,auth.order.revision,auth.order.total_paise,financialFingerprint(db,auth.order),cfg.cashfree.mode,hash(creds.clientId),providerId,id,JSON.stringify(request),auth.user.id,auth.user.name,auth.user.role,created,created);
      let createdIntent=db.prepare('SELECT * FROM cashfree_intents WHERE id=?').get(id);
      request.order_meta.return_url=checkoutFor(createdIntent,true)+'?returned=1';
      request.order_meta.notify_url=`${checkoutOrigin(cfg.cashfree.mode)}/api/payments/cashfree/webhook/${encodeURIComponent(auth.outlet.id)}`;
      db.prepare('UPDATE cashfree_intents SET request_json=? WHERE id=?').run(JSON.stringify(request),id);
      return db.prepare('SELECT * FROM cashfree_intents WHERE id=?').get(id);
    });
    if(intent.state==='active'&&intent.payment_session_id)return {intent:publicIntent(intent),order:ctx.orderShape(auth.order)};
    if(intent.state==='reconcile')fail(409,'This Cashfree payment needs verification before a new checkout can be opened.');
    if(!inflight.has(intent.id))inflight.set(intent.id,(async()=>{
      try{let remote;try{remote=await provider(intent,auth.outlet,'/orders',{method:'POST',body:JSON.parse(intent.request_json)});}catch(error){if(error.providerStatus===409)remote=await provider(intent,auth.outlet,`/orders/${encodeURIComponent(intent.provider_order_id)}`);else throw error;}
        validateProviderOrder(intent,remote);if(typeof remote.payment_session_id!=='string'||!remote.payment_session_id||remote.payment_session_id.length>6000)fail(502,'Cashfree did not return a valid checkout session.');
        db.prepare("UPDATE cashfree_intents SET payment_session_id=?,state='active',last_error='',updated_at=? WHERE id=? AND state='creating'").run(remote.payment_session_id,iso(),intent.id);
      }catch(error){if(error.providerStatus>=400&&error.providerStatus<500&&![409,429].includes(error.providerStatus))db.prepare("UPDATE cashfree_intents SET state='creation_failed',last_error='provider_rejected',updated_at=? WHERE id=? AND state='creating'").run(iso(),intent.id);throw error;}
    })().finally(()=>inflight.delete(intent.id)));
    await inflight.get(intent.id);auth=orderFor(user,outletId,orderId);intent=db.prepare('SELECT * FROM cashfree_intents WHERE id=?').get(intent.id);
    if(financialFingerprint(db,auth.order)!==intent.financial_hash)fail(409,'This bill changed while Cashfree was creating the payment. Verify or cancel the existing attempt.');
    return {intent:publicIntent(intent),order:ctx.orderShape(auth.order)};
  }
  function getCashfreeOrder(user,outletId,orderId){
    const auth=orderFor(user,outletId,orderId,false),row=db.prepare('SELECT * FROM cashfree_intents WHERE order_id=? AND outlet_id=? AND business_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(auth.order.id,auth.outlet.id,auth.outlet.business_id);
    return {intent:row?publicIntent(row):null,order:ctx.orderShape(auth.order),cashfree:gatewayForOrder(auth.outlet,auth.order)};
  }
  function checkoutPage(token,{returned=false}={}){
    if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))fail(404,'Checkout link not found.');
    const saved=db.prepare('SELECT * FROM cashfree_checkout_tokens WHERE token_hash=?').get(hash(token));
    if(!saved)fail(404,'Checkout link not found.');
    if(saved.expires_at<=now())fail(410,'This checkout link has expired. Ask the cashier to verify or cancel the existing payment.');
    const intent=db.prepare('SELECT * FROM cashfree_intents WHERE id=?').get(saved.intent_id),outlet=db.prepare('SELECT * FROM outlets WHERE id=? AND business_id=?').get(intent?.outlet_id,intent?.business_id);
    if(!intent||!outlet)fail(404,'Checkout link not found.');
    const order=ctx.findOrder(intent.order_id,outlet.id),paid=intent.state==='paid'&&order.payment_status==='paid';
    assertPaymentEnvironment(order,intent.mode);
    const available=intent.state==='active'&&order.status==='open'&&order.payment_status!=='paid'&&financialFingerprint(db,order)===intent.financial_hash;
    if(!paid&&!available)fail(409,'This checkout cannot accept payment. Ask the cashier to verify the bill.');
    const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
    const nonce=randomBytes(18).toString('base64'),json=value=>JSON.stringify(value).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
    const message=paid?'Payment recorded. You can return to the restaurant counter.':returned?'Your payment is awaiting server confirmation. Please ask the cashier to check its status.':'Pay this frozen bill through Cashfree. The restaurant records payment only after server verification.';
    const launch=available&&!returned;
    const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Plateora secure checkout</title><style nonce="${nonce}">body{font:16px system-ui,sans-serif;background:#f4f7fb;color:#213047;margin:0;padding:24px}main{background:#fff;border:1px solid #d9e2ee;border-radius:18px;max-width:440px;margin:8vh auto;padding:28px}h1{font-size:24px}.amount{font-size:32px;font-weight:700}p{line-height:1.6}button{padding:14px 20px;border:0;border-radius:10px;background:#1958cb;color:white;font:inherit;cursor:pointer}button:disabled{opacity:.55}small{display:block;color:#52627b;margin-top:20px}</style>${launch?`<script src="https://sdk.cashfree.com/js/v3/cashfree.js" defer></script>`:''}</head><body><main><h1>${escape(outlet.name)}</h1><p>Bill ${escape(order.number)}</p><p class="amount">₹${amountString(intent.amount_paise)}</p><p id="status">${escape(message)}</p>${launch?'<button type="button" id="pay">Continue to Cashfree</button>':''}<small>${intent.mode==='sandbox'?'Sandbox / test payment. No real money moves.':'Payment handled by Cashfree Payments.'}</small></main>${launch?`<script nonce="${nonce}">document.getElementById('pay').addEventListener('click',async function(){const button=this;button.disabled=true;try{if(typeof Cashfree!=='function')throw new Error('unavailable');const client=Cashfree({mode:${json(intent.mode==='live'?'production':'sandbox')}});await client.checkout({paymentSessionId:${json(intent.payment_session_id)},redirectTarget:'_self'});}catch{document.getElementById('status').textContent='Checkout could not be opened. Check your connection and ask the cashier to verify the payment before trying again.';button.disabled=false;}});</script>`:''}</body></html>`;
    return {html,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}' https://sdk.cashfree.com; style-src 'nonce-${nonce}'; connect-src https://*.cashfree.com; frame-src https://*.cashfree.com; img-src data: https://*.cashfree.com; font-src https://*.cashfree.com; form-action https:; base-uri 'none'; object-src 'none'; frame-ancestors 'none'`}};
  }
  async function gatewayState(intent,outlet){const remote=await provider(intent,outlet,`/orders/${encodeURIComponent(intent.provider_order_id)}`);validateProviderOrder(intent,remote);const payments=await provider(intent,outlet,`/orders/${encodeURIComponent(intent.provider_order_id)}/payments`);if(!Array.isArray(payments))fail(502,'Cashfree payment status is unreadable.');return {remote,payments};}
  function successfulPayment(intent,payments){
    const successes=payments.filter(row=>row?.payment_status==='SUCCESS'),byId=new Map();
    for(const row of successes){const key=String(row.cf_payment_id),prior=byId.get(key);if(prior&&JSON.stringify(prior)!==JSON.stringify(row))fail(409,'Cashfree returned conflicting records for the same payment. Reconciliation is required.');byId.set(key,row);}
    const candidates=[...byId.values()];if(!candidates.length)return null;
    if(candidates.length!==1)fail(409,'More than one successful payment needs merchant reconciliation.');const value=candidates[0];
    if(!['string','number'].includes(typeof value.cf_payment_id)||!/^\d{1,40}$/.test(String(value.cf_payment_id))||value.order_id!==intent.provider_order_id||value.payment_currency!=='INR'||value.order_currency!=='INR'||toPaise(value.payment_amount)!==intent.amount_paise||toPaise(value.order_amount)!==intent.amount_paise||value.is_captured!==true)fail(409,'The successful Cashfree payment does not match this bill. Reconciliation is required.');
    if(!(value.payment_group==='upi'||String(value.payment_group||'').startsWith('upi_')||plain(value.payment_method?.upi)))fail(409,'Cashfree returned a payment method outside this UPI checkout. Merchant reconciliation is required.');return value;
  }
  function evidenceForOrder(orderId){const row=db.prepare("SELECT i.mode,i.provider_order_id,p.provider_payment_id,p.verified_at,p.amount_paise FROM cashfree_verified_payments p JOIN cashfree_intents i ON i.id=p.intent_id WHERE p.order_id=?").get(orderId);return row?{provider:'cashfree',verified:true,mode:row.mode,providerOrderId:row.provider_order_id,paymentId:row.provider_payment_id,verifiedAt:row.verified_at,amountPaise:row.amount_paise}:null;}
  function finalize(intent,outlet,payment){
    const paymentId=String(payment.cf_payment_id),existing=db.prepare('SELECT * FROM cashfree_verified_payments WHERE mode=? AND account_fingerprint=? AND provider_payment_id=?').get(intent.mode,intent.account_fingerprint,paymentId);
    if(existing&&existing.intent_id!==intent.id)fail(409,'This Cashfree transaction is already bound to another bill.');
    const order=ctx.findOrder(intent.order_id,outlet.id);
    assertPaymentEnvironment(order,intent.mode);
    if(existing&&order.payment_status==='paid')return {verified:true,status:'paid',intent:publicIntent(db.prepare('SELECT * FROM cashfree_intents WHERE id=?').get(intent.id)),order:ctx.orderShape(order),verification:evidenceForOrder(order.id)};
    if(financialFingerprint(db,order)!==intent.financial_hash||order.total_paise!==intent.amount_paise||order.status!=='open'||order.payment_status==='paid')fail(409,'A Cashfree payment was received for a changed or already settled bill. Merchant reconciliation is required.');
    if(typeof ctx.settleVerifiedPayment!=='function')fail(503,'Verified payment settlement is not connected on this server. No bill was changed.');
    return tx(()=>{
      const fresh=ctx.findOrder(intent.order_id,outlet.id),proof=db.prepare('SELECT * FROM cashfree_verified_payments WHERE mode=? AND account_fingerprint=? AND provider_payment_id=?').get(intent.mode,intent.account_fingerprint,paymentId);
      if(proof){if(proof.intent_id!==intent.id)fail(409,'The Cashfree transaction belongs to another bill.');return {verified:true,status:'paid',intent:publicIntent(db.prepare('SELECT * FROM cashfree_intents WHERE id=?').get(intent.id)),order:ctx.orderShape(fresh),verification:evidenceForOrder(fresh.id)};}
      if(fresh.status!=='open'||fresh.payment_status==='paid'||financialFingerprint(db,fresh)!==intent.financial_hash)fail(409,'The bill changed before verified payment could be recorded.');
      const verifiedAt=iso(),actor={id:intent.initiated_by_id,name:intent.initiated_by_name,role:intent.initiated_by_role,business_id:intent.business_id};
      db.prepare('INSERT INTO cashfree_verified_payments(mode,account_fingerprint,provider_payment_id,intent_id,business_id,outlet_id,order_id,amount_paise,currency,verified_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(intent.mode,intent.account_fingerprint,paymentId,intent.id,intent.business_id,outlet.id,fresh.id,intent.amount_paise,'INR',verifiedAt);
      const result=ctx.settleVerifiedPayment({order:fresh,actor,payment:{provider:'cashfree',paymentId,providerOrderId:intent.provider_order_id,amountPaise:intent.amount_paise,method:'upi',expectedTotalPaise:intent.amount_paise,revision:fresh.revision,verifiedAt}});if(result&&typeof result.then==='function')fail(500,'Payment settlement must be synchronous and transactional.');
      const settled=ctx.findOrder(intent.order_id,outlet.id);if(settled.status!=='closed'||settled.payment_status!=='paid'||settled.total_paise!==intent.amount_paise)fail(500,'Verified settlement did not complete atomically.');
      db.prepare("UPDATE cashfree_intents SET state='paid',verified_payment_id=?,verified_at=?,last_error='',updated_at=? WHERE id=?").run(paymentId,verifiedAt,verifiedAt,intent.id);ctx.audit?.(actor,outlet.id,'payment.cashfree_verified',fresh.id);
      return {verified:true,status:'paid',intent:publicIntent(db.prepare('SELECT * FROM cashfree_intents WHERE id=?').get(intent.id)),order:ctx.orderShape(settled),verification:evidenceForOrder(settled.id)};
    });
  }
  async function verifyIntent(intent,outlet,{expectedPaymentId}={}){
    if(intent.state==='paid'){if(expectedPaymentId&&intent.verified_payment_id!==expectedPaymentId)fail(409,'Webhook transaction differs from the verified Cashfree transaction.');const order=ctx.findOrder(intent.order_id,outlet.id);return {verified:true,status:'paid',intent:publicIntent(intent),order:ctx.orderShape(order),verification:evidenceForOrder(order.id)};}
    const {remote,payments}=await gatewayState(intent,outlet),payment=successfulPayment(intent,payments);
    if(payment&&expectedPaymentId&&String(payment.cf_payment_id)!==expectedPaymentId)fail(409,'Webhook transaction differs from the verified Cashfree transaction.');
    if(remote.order_status==='PAID'&&payment){try{return finalize(intent,outlet,payment);}catch(error){db.prepare("UPDATE cashfree_intents SET state='reconcile',last_error='verified_settlement_needs_review',updated_at=? WHERE id=? AND state<>'paid'").run(iso(),intent.id);throw error;}}
    if(payment||remote.order_status==='PAID')fail(409,'Cashfree payment confirmation is incomplete. Retry verification before recording another payment.');
    if(['EXPIRED','TERMINATED'].includes(remote.order_status)){
      if(payments.some(row=>row?.payment_status==='PENDING'))fail(409,'Cashfree still reports a pending transaction. Wait for final confirmation before recording another payment.');
      db.prepare("UPDATE cashfree_intents SET state=?,last_error='',updated_at=? WHERE id=? AND state<>'paid'").run(remote.order_status==='EXPIRED'?'expired':'cancelled',iso(),intent.id);
    }
    const fresh=db.prepare('SELECT * FROM cashfree_intents WHERE id=?').get(intent.id);return {verified:false,status:['expired','cancelled'].includes(fresh.state)?fresh.state:'pending',intent:publicIntent(fresh),order:ctx.orderShape(ctx.findOrder(intent.order_id,outlet.id))};
  }
  async function verifyCashfreeOrder(user,outletId,orderId,body={}){let auth=orderFor(user,outletId,orderId),intent=intentFor(auth,body);const result=await verifyIntent(intent,auth.outlet);auth=orderFor(user,outletId,orderId);return {...result,order:ctx.orderShape(auth.order)};}
  async function cancelCashfreeOrder(user,outletId,orderId,body={}){
    const auth=orderFor(user,outletId,orderId),intent=intentFor(auth,body);if(intent.state==='paid')return verifyIntent(intent,auth.outlet);
    const before=await gatewayState(intent,auth.outlet),successPayment=successfulPayment(intent,before.payments);if(before.remote.order_status==='PAID'&&successPayment)return verifyIntent(intent,auth.outlet);if(successPayment||before.remote.order_status==='PAID')fail(409,'A payment is awaiting confirmation. Verify it before cancelling.');
    if(!['EXPIRED','TERMINATED'].includes(before.remote.order_status))await provider(intent,auth.outlet,`/orders/${encodeURIComponent(intent.provider_order_id)}`,{method:'PATCH',body:{order_status:'TERMINATED'}});
    const result=await verifyIntent(intent,auth.outlet);return {...result,cancelled:result.status==='cancelled'||result.status==='expired'};
  }
  async function handleWebhook(outletId,rawBody,headers){
    const outlet=db.prepare('SELECT * FROM outlets WHERE id=?').get(outletId);if(!outlet?.business_id)fail(404,'Payment outlet not found.');if(!Buffer.isBuffer(rawBody)||rawBody.length>MAX_WEBHOOK)fail(400,'Webhook body is invalid.');
    const matched=[];for(const mode of MODES){const creds=credentials(outlet,mode);if(creds&&verifyCashfreeWebhookSignature(rawBody,headers,creds.clientSecret,{now:now(),toleranceMs:webhookToleranceMs}))matched.push({mode,fingerprint:hash(creds.clientId)});}
    if(!matched.length)fail(401,'Cashfree webhook signature is invalid or expired.');let event;try{event=JSON.parse(rawBody.toString('utf8'));}catch{fail(400,'Webhook JSON is invalid.');}
    const remoteOrder=event?.data?.order,remotePayment=event?.data?.payment;if(!plain(remoteOrder)||typeof remoteOrder.order_id!=='string')fail(400,'Webhook order is missing.');
    const intent=db.prepare('SELECT * FROM cashfree_intents WHERE provider_order_id=? AND outlet_id=? AND business_id=?').get(remoteOrder.order_id,outlet.id,outlet.business_id);if(!intent||!matched.some(row=>row.mode===intent.mode&&row.fingerprint===intent.account_fingerprint))fail(403,'Webhook does not belong to this outlet and merchant account.');
    validateProviderOrder(intent,remoteOrder);
    if(event.type!=='PAYMENT_SUCCESS_WEBHOOK'||remotePayment?.payment_status!=='SUCCESS')return {received:true,ignored:true};
    if(!['string','number'].includes(typeof remotePayment.cf_payment_id)||remotePayment.payment_currency!=='INR'||toPaise(remotePayment.payment_amount)!==intent.amount_paise)fail(409,'Webhook payment amount or currency does not match this bill.');
    const eventHash=hash(Buffer.concat([Buffer.from(intent.mode),rawBody])),prior=db.prepare('SELECT 1 FROM cashfree_webhook_receipts WHERE event_hash=?').get(eventHash);if(prior&&intent.state==='paid')return {received:true,duplicate:true,verified:true};
    const result=await verifyIntent(intent,outlet,{expectedPaymentId:String(remotePayment.cf_payment_id)});if(!result.verified)return {received:true,verified:false,status:result.status};
    if(result.intent.paymentId!==String(remotePayment.cf_payment_id))fail(409,'Webhook transaction differs from the verified Cashfree transaction.');
    db.prepare('INSERT OR IGNORE INTO cashfree_webhook_receipts(event_hash,intent_id,provider_payment_id,event_type,received_at) VALUES (?,?,?,?,?)').run(eventHash,intent.id,String(remotePayment.cf_payment_id),event.type,iso());return {received:true,verified:true,duplicate:Boolean(prior),order:result.order};
  }
  async function route({method,path,body={},user,outlet,params}){
    const outletId=outlet?.id||(method==='GET'?params?.get('outletId'):body.outletId);
    if(path==='/api/payment-settings'&&method==='GET')return getSettings(user,outletId);
    if(path==='/api/payment-settings'&&method==='PATCH')return saveSettings(user,outletId,body);
    const match=/^\/api\/orders\/([^/]+)\/(upi|cashfree)(?:\/(verify|cancel))?$/.exec(path);if(!match)return undefined;
    if(method==='GET'&&match[2]==='cashfree'&&!match[3])return getCashfreeOrder(user,outletId,match[1]);
    if(method!=='POST')fail(405,'Payment actions require POST.');if(match[2]==='upi'){if(match[3])fail(404,'UPI display has no gateway action.');return manualForOrder(user,outletId,match[1],body);}
    if(match[2]==='cashfree'&&!match[3])return createCashfreeOrder(user,outletId,match[1],body);
    if(match[3]==='verify')return verifyCashfreeOrder(user,outletId,match[1],body);if(match[3]==='cancel')return cancelCashfreeOrder(user,outletId,match[1],body);
    return undefined;
  }
  return {route,getSettings,saveSettings,getQrImage,manualForOrder,getCashfreeOrder,createCashfreeOrder,verifyCashfreeOrder,cancelCashfreeOrder,handleWebhook,checkoutPage,assertFinancialEditAllowed,evidenceForOrder,resolveVerifiedPayment:finalize};
}
