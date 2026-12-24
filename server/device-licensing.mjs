import {randomBytes,randomUUID,createHash,createPublicKey,createPrivateKey,sign,verify} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {transaction} from './database.mjs';
import {createAccountDevices} from './account-devices.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');
const keyDigest=value=>digest(createPublicKey(value).export({type:'spki',format:'pem'}).toString());
const day=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
export const activationMessage=body=>JSON.stringify({purpose:'MALAR-ACTIVATE-V1',code:String(body.code||'').replace(/[^A-Z0-9]/gi,'').toUpperCase(),deviceId:body.deviceId,publicKey:body.publicKey,kind:body.kind});
export function verifyDeviceCertificate(certificate,publicKey,{now=Date.now(),deviceId,devicePublicKey,businessId}={}){
  try{
    const [encoded,signature,...extra]=certificate.split('.');if(extra.length||!encoded||!signature)return null;
    const bytes=Buffer.from(encoded,'base64url');if(!verify(null,bytes,createPublicKey(publicKey),Buffer.from(signature,'base64url')))return null;
    const value=JSON.parse(bytes);if(value.version!==1||value.issuer!=='MALAR'||!Number.isFinite(value.validUntil)||!Number.isFinite(value.issuedAt)||value.validUntil<=now||value.issuedAt>now+300000)return null;
    if(deviceId&&value.deviceId!==deviceId||businessId&&value.businessId!==businessId||devicePublicKey&&value.deviceKeyHash!==keyDigest(devicePublicKey))return null;
    return value;
  }catch{return null;}
}

export function createDeviceLicensing(ctx,{privateKey,publicKey,now=Date.now,env=process.env}={}){
  const {db,fail,text,platform,audit}=ctx;
  if(!privateKey&&env.MALAR_LICENSE_PRIVATE_KEY_FILE)privateKey=readFileSync(env.MALAR_LICENSE_PRIVATE_KEY_FILE,'utf8');
  const signingKey=privateKey?createPrivateKey(privateKey):null;
  if(signingKey&&signingKey.asymmetricKeyType!=='ed25519')throw new Error('Plateora licence issuer requires an Ed25519 private key.');
  const verificationKey=signingKey?createPublicKey(signingKey):publicKey?createPublicKey(publicKey):null;
  const publicPem=verificationKey?.export({type:'spki',format:'pem'}).toString()||null;
  db.exec(`CREATE TABLE IF NOT EXISTS activation_codes(id TEXT PRIMARY KEY,business_id TEXT NOT NULL REFERENCES businesses(id),code_hash TEXT NOT NULL UNIQUE,label TEXT NOT NULL,device_limit INTEGER NOT NULL,offline_days INTEGER NOT NULL,disabled INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,created_by TEXT NOT NULL REFERENCES users(id));
    CREATE TABLE IF NOT EXISTS licence_purchases(id TEXT PRIMARY KEY,business_id TEXT NOT NULL REFERENCES businesses(id),activation_id TEXT NOT NULL REFERENCES activation_codes(id),amount_paise INTEGER NOT NULL,method TEXT NOT NULL,reference TEXT NOT NULL,created_at TEXT NOT NULL,created_by TEXT NOT NULL REFERENCES users(id));
    CREATE TABLE IF NOT EXISTS registered_devices(id TEXT PRIMARY KEY,business_id TEXT NOT NULL REFERENCES businesses(id),activation_id TEXT NOT NULL REFERENCES activation_codes(id),public_key TEXT NOT NULL,name TEXT NOT NULL,kind TEXT NOT NULL,revoked INTEGER NOT NULL DEFAULT 0,activated_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,certificate TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS one_primary_per_business ON registered_devices(business_id) WHERE kind='primary' AND revoked=0;
    CREATE TABLE IF NOT EXISTS device_nonces(device_id TEXT NOT NULL,nonce TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(device_id,nonce));`);
  const iso=()=>new Date(now()).toISOString();
  const integer=(value,label,min,max)=>{if(!Number.isSafeInteger(value)||value<min||value>max)fail(400,`${label} must be ${min}–${max}.`);return value;};
  const requireIssuer=()=>{if(!signingKey)fail(503,'Configure the server licence signing key before issuing or activating devices.');};
  const operator=user=>{if(user.role!=='platform_admin')fail(403,'Application operator access is required.');};
  function deviceShape(row){return {id:row.id,businessId:row.business_id,name:row.name,kind:row.kind,revoked:!!row.revoked,activatedAt:row.activated_at,lastSeenAt:row.last_seen_at};}
  function issue(user,businessId,body){
    operator(user);requireIssuer();
    const business=db.prepare('SELECT * FROM businesses WHERE id=?').get(businessId);if(!business||business.legacy_local)fail(400,'Choose a provisioned restaurant business.');
    const license=platform.licenseForBusiness(businessId);if(!license.writeAllowed)fail(402,'Activate the restaurant licence before issuing a device code.');
    if(body.paymentReceived!==true)fail(400,'Confirm that the software purchase payment has been received.');
    const amount=integer(body.amountPaise,'Purchase amount in paise',1,1000000000),offline=integer(body.offlineDays??7,'Offline days',1,30);
    const method=body.method;if(!['cash','gpay','bank'].includes(method))fail(400,'Choose cash, GPay or bank payment.');
    const reference=text(body.reference||'','payment reference',200,true),label=text(body.label||'Restaurant licence','licence label',100);
    const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789',raw=Array.from(randomBytes(20),byte=>alphabet[byte&31]).join(''),code='PLATEORA-'+raw.match(/.{1,4}/g).join('-');
    return transaction(db,()=>{const id=randomUUID();db.prepare('INSERT INTO activation_codes(id,business_id,code_hash,label,device_limit,offline_days,created_at,created_by) VALUES (?,?,?,?,?,?,?,?)').run(id,businessId,digest(code.replaceAll('-','')),label,3,offline,iso(),user.id);db.prepare('INSERT INTO licence_purchases VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),businessId,id,amount,method,reference,iso(),user.id);audit(user,null,'license.code.issued',businessId);return {id,activationCode:code,offlineDays:offline,publicKey:publicPem,keyFingerprint:digest(publicPem)};});
  }
  function certificate(row){
    requireIssuer();const licence=platform.licenseForBusiness(row.business_id),activation=db.prepare('SELECT * FROM activation_codes WHERE id=?').get(row.activation_id);
    if(!licence.writeAllowed||row.revoked||activation.disabled)fail(402,'This restaurant licence or device activation is inactive.');
    const expires=Date.parse(licence.validUntil+'T23:59:59.999+05:30'),until=Math.min(expires,now()+activation.offline_days*86400000);
    const payload={version:1,issuer:'MALAR',businessId:row.business_id,deviceId:row.id,deviceKeyHash:keyDigest(row.public_key),kind:row.kind,plan:licence.plan,issuedAt:now(),validUntil:until,licenceValidUntil:licence.validUntil,offlineDays:activation.offline_days};
    const bytes=Buffer.from(JSON.stringify(payload));return bytes.toString('base64url')+'.'+sign(null,bytes,signingKey).toString('base64url');
  }
  function activate(user,body){
    requireIssuer();if(user.role!=='owner'||user.must_change_password)fail(403,'A restaurant owner must sign in and change the initial password before activation.');
    const code=text(body.code,'activation code',100).replace(/[^A-Z0-9]/gi,'').toUpperCase(),id=text(body.deviceId,'device ID',100),key=text(body.publicKey,'device public key',4096),name=text(body.deviceName,'device name',100),kind=body.kind;
    if(!['primary','terminal'].includes(kind))fail(400,'Choose a primary restaurant hub or terminal.');
    let valid=false;try{const parsed=createPublicKey(key);valid=parsed.asymmetricKeyType==='ed25519'&&verify(null,Buffer.from(activationMessage(body)),parsed,Buffer.from(body.signature||'','base64url'));}catch{}
    if(!valid)fail(403,'Device activation signature is invalid.');
    if(kind==='primary'&&db.prepare("SELECT 1 FROM cashfree_intents WHERE business_id=? AND state IN ('creating','active','reconcile')").get(user.business_id))fail(409,'Reconcile existing Cashfree payments before transferring this restaurant to a primary hub.');
    const activation=db.prepare('SELECT * FROM activation_codes WHERE code_hash=?').get(digest(code));if(!activation||activation.disabled||activation.business_id!==user.business_id)fail(403,'This activation code is not valid for your restaurant.');
    return transaction(db,()=>{let row=db.prepare('SELECT * FROM registered_devices WHERE id=?').get(id);
      if(row&&(row.business_id!==user.business_id||row.public_key!==key||row.kind!==kind||row.revoked))fail(409,'This device identity cannot be reused.');
      if(!row){if(kind==='primary'&&db.prepare("SELECT 1 FROM registered_devices WHERE business_id=? AND kind='primary' AND revoked=0").get(user.business_id))fail(409,'This restaurant already has a primary hub. Revoke it before transferring to another hub.');row={id,business_id:user.business_id,activation_id:activation.id,public_key:key,name,kind,revoked:0};const token=certificate(row);db.prepare('INSERT INTO registered_devices VALUES (?,?,?,?,?,?,0,?,?,?)').run(id,user.business_id,activation.id,key,name,kind,iso(),iso(),token);} 
      row=db.prepare('SELECT * FROM registered_devices WHERE id=?').get(id);const token=certificate(row);db.prepare('UPDATE registered_devices SET certificate=?,last_seen_at=? WHERE id=?').run(token,iso(),id);audit(user,null,'device.activated',id);return {device:deviceShape(row),certificate:token,publicKey:publicPem,license:platform.licenseFor(user)};
    });
  }
  function authenticateDevice(headers,rawBody,route){
    const id=headers['x-malar-device'],timestamp=headers['x-malar-time'],nonce=headers['x-malar-nonce'],signature=headers['x-malar-signature'];
    if(typeof id!=='string'||typeof timestamp!=='string'||!/^\d{13}$/.test(timestamp)||Math.abs(now()-Number(timestamp))>300000||typeof nonce!=='string'||!/^[a-f0-9-]{20,80}$/.test(nonce))fail(401,'Device request authentication is invalid.');
    const row=db.prepare('SELECT * FROM registered_devices WHERE id=?').get(id);if(!row||row.revoked)fail(403,'Device activation is unavailable.');
    const activation=db.prepare('SELECT disabled FROM activation_codes WHERE id=?').get(row.activation_id);if(activation?.disabled)fail(403,'Device activation has been disabled.');
    const message=timestamp+'\n'+nonce+'\n'+route+'\n'+digest(rawBody);
    let valid=false;try{valid=verify(null,Buffer.from(message),createPublicKey(row.public_key),Buffer.from(signature||'','base64url'));}catch{}
    if(!valid)fail(401,'Device request signature is invalid.');
    if(db.prepare('SELECT 1 FROM device_nonces WHERE device_id=? AND nonce=?').get(id,nonce))fail(409,'Device request was already processed. Retry with a new nonce.');
    db.prepare('DELETE FROM device_nonces WHERE created_at<?').run(now()-600000);db.prepare('INSERT INTO device_nonces VALUES (?,?,?)').run(id,nonce,now());return row;
  }
  async function handle(req,res,url,auth,bodyFor,respond){
    if(await accountDevices.handle(req,res,url,auth,bodyFor,respond))return true;
    const path=url.pathname,user=auth.user;
    if(path==='/api/devices/activate'&&req.method==='POST'){platform.assertTenantWrite(user,path,req.method);respond(res,200,activate(user,await bodyFor(req)));return true;}
    if(path==='/api/devices'&&req.method==='GET'){if(user.role!=='owner')fail(403,'Restaurant owner access is required.');respond(res,200,{devices:db.prepare('SELECT * FROM registered_devices WHERE business_id=?').all(user.business_id).map(deviceShape)});return true;}
    const match=path.match(/^\/api\/platform\/restaurants\/([^/]+)\/(activation-codes|devices|purchases)(?:\/([^/]+)\/revoke)?$/);if(!match)return false;operator(user);const businessId=match[1];
    if(match[2]==='activation-codes'&&req.method==='POST'){respond(res,200,issue(user,businessId,await bodyFor(req)));return true;}
    if(match[2]==='devices'&&req.method==='POST'&&match[3]){const result=db.prepare('UPDATE registered_devices SET revoked=1 WHERE id=? AND business_id=?').run(match[3],businessId);if(!result.changes)fail(404,'Device not found.');audit(user,null,'device.revoked',match[3]);respond(res,200,{ok:true});return true;}
    if(req.method==='GET'&&match[2]==='devices'){respond(res,200,{devices:db.prepare('SELECT * FROM registered_devices WHERE business_id=?').all(businessId).map(deviceShape)});return true;}
    if(req.method==='GET'&&match[2]==='purchases'){respond(res,200,{purchases:db.prepare('SELECT id,amount_paise AS amountPaise,method,reference,created_at AS createdAt FROM licence_purchases WHERE business_id=? ORDER BY created_at DESC').all(businessId)});return true;}
    fail(405,'Unsupported device licence operation.');
  }
  const accountDevices=createAccountDevices({db,platform,fail,text,certificate,requireIssuer,deviceShape,audit,now,issueSession:ctx.issueSession});
  return {handle,issue,activate,authenticateDevice,certificate,publicKey:publicPem,deviceShape};
}
