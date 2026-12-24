import {generateKeyPairSync,randomUUID,sign,createHash,createPublicKey,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {verifyDeviceCertificate,activationMessage} from './device-licensing.mjs';
import {exportTenant,applyTenantSnapshot,tenantDelta} from './tenant-snapshot.mjs';
import {transaction} from './database.mjs';
import {AUTHORITY_FIELDS} from './account-authority.mjs';
import {activationAddress} from './activation-address.mjs';
import {accountDeviceMessage} from './account-devices.mjs';
import {hostname} from 'node:os';

const hash=value=>createHash('sha256').update(value).digest('hex');
function protect(value,unseal=false,secret=process.env.MALAR_HUB_KEY_SECRET){
  if(process.platform==='win32'){
    const script=`Add-Type -AssemblyName System.Security; $v=[Console]::In.ReadToEnd(); $scope=[Security.Cryptography.DataProtectionScope]::CurrentUser; $entropy=[Text.Encoding]::UTF8.GetBytes('MALAR-HUB-V1'); `+(unseal?`[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($v),$entropy,$scope))`:`[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($v),$entropy,$scope))`);
    const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{input:value,encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:1024*1024});
    if(result.status!==0)throw new Error('Windows could not protect or unlock this hub identity for the current user.');return result.stdout.trim();
  }
  if(!secret||Buffer.from(secret,'base64').length!==32)throw new Error('A non-Windows hub requires MALAR_HUB_KEY_SECRET containing a private 32-byte base64 key.');
  const key=Buffer.from(secret,'base64');if(!unseal){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv),bytes=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),bytes]).toString('base64');}
  const bytes=Buffer.from(value,'base64'),cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));cipher.setAuthTag(bytes.subarray(12,28));return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8');
}

export function createHubReplica(ctx,{enabled=false,now=Date.now,fetchImpl=globalThis.fetch,keySecret,autoSync=true,connection={configured:false}}={}){
  function saveReplicaLicence(businessId, licence, row) {
    const cache=licence?.configuredFeatures ? JSON.stringify({
      code:licence.plan,name:licence.planName,active:licence.planActive,features:licence.configuredFeatures,
      expiryPolicy:licence.expiryPolicy,limits:licence.limits,billingCycle:licence.billingCycle,
    }):null;
    db.prepare(`INSERT INTO business_licenses (business_id,plan,status,valid_until,updated_at,starts_on,feature_overrides,replica_plan,term_months,term_price_paise)
      VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(business_id) DO UPDATE SET plan=excluded.plan,status=excluded.status,
      valid_until=excluded.valid_until,updated_at=excluded.updated_at,starts_on=excluded.starts_on,
      feature_overrides=excluded.feature_overrides,replica_plan=excluded.replica_plan,
      term_months=excluded.term_months,term_price_paise=excluded.term_price_paise`).run(
      businessId,licence?.plan??row?.plan,licence?.status??row?.status,licence?.validUntil??row?.valid_until,
      licence?.updatedAt??row?.updated_at??new Date(now()).toISOString(),licence?.startsOn??row?.starts_on??null,
      JSON.stringify(licence?.overrides??{}),cache,licence?.termMonths??row?.term_months??null,licence?.termPricePaise??row?.term_price_paise??null);
  }
  const {db,fail,text}=ctx;
  db.exec(`CREATE TABLE IF NOT EXISTS hub_replica_config(id INTEGER PRIMARY KEY CHECK(id=1),identity_sealed TEXT NOT NULL,cloud_url TEXT NOT NULL,business_id TEXT NOT NULL,certificate TEXT NOT NULL,cloud_blocked INTEGER NOT NULL DEFAULT 0,version INTEGER NOT NULL DEFAULT 0,maximum_time INTEGER NOT NULL,last_sync TEXT,last_error TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS hub_replica_checkpoint(id INTEGER PRIMARY KEY CHECK(id=1),snapshot_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS hub_replica_pending(id INTEGER PRIMARY KEY CHECK(id=1),batch_id TEXT NOT NULL,body_json TEXT NOT NULL,snapshot_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS hub_replica_setup(id INTEGER PRIMARY KEY CHECK(id=1),cloud_url TEXT NOT NULL,identity_sealed TEXT NOT NULL);`);
  db.exec('CREATE TABLE IF NOT EXISTS hub_account_authority(user_id TEXT PRIMARY KEY,version INTEGER NOT NULL)');
  let identity=null,busy=false,stopped=false,timer,kick,runningSync=Promise.resolve();
  const config=()=>db.prepare('SELECT * FROM hub_replica_config WHERE id=1').get();
  function unlock(){if(identity)return identity;const saved=config();if(!saved)return null;try{identity=JSON.parse(protect(saved.identity_sealed,true,keySecret));return identity;}catch{fail(402,'This hub identity cannot be unlocked on this device. Existing records are retained; contact the application operator.');}}
  const failRemote=(status,message)=>{throw Object.assign(new Error(message),{status});};
  function origin(value){let url;try{url=new URL(value);}catch{fail(400,'Enter the central Plateora server HTTPS origin.');}if(url.username||url.password||url.pathname!=='/'||url.search||url.hash||url.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))fail(400,'Use a central HTTPS origin without a path. HTTP is allowed only on loopback for tests.');return url.origin;}
  async function request(base,path,body,{session,device}={}){
    const raw=JSON.stringify(body??{}),headers={'Content-Type':'application/json'};
    if(session){headers.Cookie=session.cookie;headers['X-CSRF-Token']=session.csrfToken;}
    if(device){const at=String(now()),nonce=randomUUID();headers['x-malar-device']=device.deviceId;headers['x-malar-time']=at;headers['x-malar-nonce']=nonce;headers['x-malar-signature']=sign(null,Buffer.from(at+'\n'+nonce+'\n'+path+'\n'+hash(raw)),device.privateKey).toString('base64url');}
    let response;try{response=await fetchImpl(base+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:raw,signal:AbortSignal.timeout(15000),redirect:'error'});}catch{failRemote(502,activationAddress(base).localOnly?'The central server address points to this computer only. For a server on another computer, use the administrator’s reachable HTTPS server address. Your local records are retained.':'Cannot reach the central server. Check its address, server availability and this computer’s network connection. Your local records and queued changes are retained.');}
    const rawResponse=await response.text();if(rawResponse.length>48*1024*1024)failRemote(413,'Central server response is too large for this synchronization batch.');let result;try{result=JSON.parse(rawResponse);}catch{failRemote(502,'The central server returned an unreadable response.');}
    if(!response.ok)failRemote(response.status,result.error||'Central server request failed.');
    if(path==='/api/login'||path==='/api/desktop/initial-password'){const cookie=response.headers.get('set-cookie');if(!cookie)failRemote(502,'Central sign-in did not return a session.');result.cookie=cookie.split(';')[0];}return result;
  }
  const setupSessions=new Map();
  function setupSession(token){const value=setupSessions.get(token);if(!value||value.expires<now()){setupSessions.delete(token);fail(401,'Your setup sign-in expired. Please sign in again.');}return value;}
  function requireFreshSetup(){if(!enabled)fail(403,'Restaurant desktop setup is not enabled.');if(config())fail(409,'This computer is already set up. Sign in normally.');if(db.prepare('SELECT 1 FROM users LIMIT 1').get())fail(409,'Existing restaurant records are preserved. Contact support before changing this computer’s registration.');if(!connection.configured)fail(503,'The application provider has not connected this installer to the sign-in service. Ask for the configured Plateora installer.');}
  async function trustedAuthority(){const base=origin(connection.serverUrl);let pin;try{pin=createPublicKey(connection.authorityPublicKey).export({type:'spki',format:'pem'}).toString();}catch{fail(503,'The installer’s service configuration is invalid. Ask your provider for an updated installer.');}const authority=await request(base,'/api/license/public-key');if(createPublicKey(authority.publicKey).export({type:'spki',format:'pem'}).toString()!==pin)fail(403,'Plateora could not verify its sign-in service. Contact your application provider.');return {base,pin};}
  async function accountInfo(value){try{const account=await request(value.base,'/api/desktop/account?protocol=1',undefined,{session:value.session});const pending=db.prepare('SELECT * FROM hub_replica_setup WHERE id=1').get();if(pending?.cloud_url===value.base){const device=JSON.parse(protect(pending.identity_sealed,true,keySecret));if(device.ownerId===account.user.id&&device.authorityPublicKey===value.pin&&device.deviceId===account.activePrimary?.id)return {...account,activePrimary:null,resumeSetup:true};}return account;}catch(error){if(error.status===404)fail(426,'The central service needs an update before this installer can sign in. Contact the application administrator.');throw error;}}
  async function accountLogin(body){requireFreshSetup();for(const [token,value]of setupSessions)if(value.expires<now())setupSessions.delete(token);if(setupSessions.size>=20)fail(429,'Too many pending setup sessions. Try again shortly.');const trusted=await trustedAuthority(),session=await request(trusted.base,'/api/login',{...(body.username!==undefined?{username:text(body.username,'username',64)}:{email:text(body.email,'email',200)}),password:text(body.password,'password',256)}),value={...trusted,session,expires:now()+10*60000};const account=await accountInfo(value),token=randomBytes(24).toString('hex');value.account=account;value.selectedPrimaryId=account.activePrimary?.id||null;setupSessions.set(token,value);return {setupToken:token,account,computerName:hostname(),channel:connection.channel||'production'};}
  async function completeAccountSetup(value,body,req){
    requireFreshSetup();const current=await accountInfo(value);value.account=current;if(current.user.mustChangePassword)fail(403,'Choose your personal password before activating Plateora.');if(!current.license.writeAllowed)fail(402,'Your restaurant licence is inactive. Contact the application administrator.');
    const prior=current.activePrimary;
    const savedSetup=db.prepare('SELECT * FROM hub_replica_setup WHERE id=1').get();let device,sealed;
    if(savedSetup){if(savedSetup.cloud_url!==value.base)fail(409,'A setup is pending for another service. Contact your provider before changing it.');sealed=savedSetup.identity_sealed;device=JSON.parse(protect(sealed,true,keySecret));if(device.ownerId!==current.user.id||device.authorityPublicKey!==value.pin)fail(403,'Continue setup with the same restaurant owner.');}
    else{const pair=generateKeyPairSync('ed25519');device={deviceId:randomUUID(),privateKey:pair.privateKey.export({type:'pkcs8',format:'pem'}).toString(),publicKey:pair.publicKey.export({type:'spki',format:'pem'}).toString(),authorityPublicKey:value.pin,ownerId:current.user.id};sealed=protect(JSON.stringify(device),false,keySecret);db.prepare('INSERT INTO hub_replica_setup VALUES (1,?,?)').run(value.base,sealed);}
    const ownPending=prior?.id===device.deviceId;if(prior&&!ownPending&&body.confirmReplacement!==true)fail(409,'Confirm replacement of the existing billing computer before restoring this restaurant.');if(prior&&!ownPending&&value.selectedPrimaryId!==prior.id)fail(409,'The billing computer changed. Refresh the restaurant details before continuing.');
    const registration={deviceId:device.deviceId,publicKey:device.publicKey,deviceName:text(body.computerName||hostname(),'computer name',100),replacePrimaryId:ownPending?null:prior?.id||null,confirmReplacement:body.confirmReplacement===true};registration.signature=sign(null,Buffer.from(accountDeviceMessage(registration)),device.privateKey).toString('base64url');
    const activated=await request(value.base,'/api/desktop/activate',registration,{session:value.session}),claims=verifyDeviceCertificate(activated.certificate,value.pin,{now:now(),deviceId:device.deviceId,devicePublicKey:device.publicKey,businessId:current.business.id});if(!claims)fail(403,'The restaurant licence could not be verified.');
    const initial=await request(value.base,'/api/device-sync/bootstrap',{usernameProtocol:1}, {device});if(initial.business?.id!==claims.businessId||initial.snapshot?.businessId!==claims.businessId)fail(403,'The restaurant restore belongs to another account.');
    transaction(db,()=>{db.prepare('INSERT INTO businesses(id,name,legacy_local,created_at,workspace_config) VALUES (?,?,0,?,?)').run(initial.business.id,initial.business.name,initial.business.created_at,initial.business.workspace_config ?? null);applyTenantSnapshot(db,initial.snapshot,{businessId:claims.businessId,inTransaction:true,fail});saveReplicaLicence(claims.businessId,initial.license,initial.licenceRow);db.prepare('INSERT INTO hub_replica_config(id,identity_sealed,cloud_url,business_id,certificate,version,maximum_time,last_sync) VALUES (1,?,?,?,?,?,?,?)').run(sealed,value.base,claims.businessId,activated.certificate,initial.version,now(),new Date(now()).toISOString());db.prepare('INSERT INTO hub_replica_checkpoint VALUES (1,?)').run(JSON.stringify(initial.snapshot));for(const [id,version]of Object.entries(initial.accountAuthorities||{}))db.prepare('INSERT INTO hub_account_authority VALUES (?,?)').run(id,version);db.prepare('DELETE FROM hub_replica_setup').run();});
    identity=device;setupSessions.clear();return {ok:true,businessId:claims.businessId,deviceId:device.deviceId,restored:!!initial.sync||current.hasSavedData,login:ctx.issueSession(current.user.id,req)};
  }
  async function activate(body){
    if(!enabled)fail(403,'Restaurant hub mode is not enabled for this server.');
    if(config())fail(409,'This hub is already activated. Reuse its saved identity or contact the application operator for a transfer.');
    if(db.prepare('SELECT 1 FROM users LIMIT 1').get())fail(409,'Activation requires a new hub profile. Existing restaurant data will not be overwritten.');
    const base=origin(body.serverUrl),pin=text(body.authorityPublicKey,'licence authority public key',4096),name=text(body.deviceName,'device name',100);
    let expected;try{expected=createPublicKey(pin).export({type:'spki',format:'pem'}).toString();}catch{fail(400,'Enter the licence authority public key supplied by the application operator.');}
    const authority=await request(base,'/api/license/public-key');let actual;try{actual=createPublicKey(authority.publicKey).export({type:'spki',format:'pem'}).toString();}catch{fail(403,'The central server has no valid licence authority.');}if(actual!==expected)fail(403,'The central server does not match the supplied licence authority.');
    let session=await request(base,'/api/login',{email:body.email,password:body.password});
    if(session.user.role!=='owner')fail(403,'Sign in with a restaurant owner account to activate its primary hub.');
    if(session.user.mustChangePassword){if(!body.newPassword)fail(409,'Set a new owner password before the first activation.');await request(base,'/api/me/password',{currentPassword:body.password,newPassword:body.newPassword},{session});session=await request(base,'/api/login',{email:body.email,password:body.newPassword});}
    const savedSetup=db.prepare('SELECT * FROM hub_replica_setup WHERE id=1').get();
    let device,sealed;
    if(savedSetup){
      if(savedSetup.cloud_url!==base)fail(409,'An activation is pending for another central server. Contact the application operator before changing this profile.');
      sealed=savedSetup.identity_sealed;device=JSON.parse(protect(sealed,true,keySecret));
      if(device.authorityPublicKey!==expected||device.ownerId!==session.user.id)fail(403,'Resume activation with the same owner account and licence authority.');
    }else{
      const pair=generateKeyPairSync('ed25519');device={deviceId:randomUUID(),privateKey:pair.privateKey.export({type:'pkcs8',format:'pem'}).toString(),publicKey:pair.publicKey.export({type:'spki',format:'pem'}).toString(),authorityPublicKey:expected,ownerId:session.user.id};
      sealed=protect(JSON.stringify(device),false,keySecret);
      // Persist before registration: a lost response or download failure must
      // retry the same device identity rather than consume another licence slot.
      db.prepare('INSERT INTO hub_replica_setup VALUES (1,?,?)').run(base,sealed);
    }
    const activation={code:body.code,deviceId:device.deviceId,publicKey:device.publicKey,deviceName:name,kind:'primary'};activation.signature=sign(null,Buffer.from(activationMessage(activation)),device.privateKey).toString('base64url');
    // Protect the identity before registering it, so a failed OS keystore never
    // consumes a cloud device slot.
    const activated=await request(base,'/api/devices/activate',activation,{session});
    const claims=verifyDeviceCertificate(activated.certificate,expected,{now:now(),deviceId:device.deviceId,devicePublicKey:device.publicKey,businessId:session.user.businessId});if(!claims)fail(403,'The central device licence could not be verified.');
    const initial=await request(base,'/api/device-sync/bootstrap',{usernameProtocol:1}, {device});
    if(initial.business?.id!==claims.businessId||initial.snapshot?.businessId!==claims.businessId)fail(403,'The downloaded restaurant identity does not match this licence.');
    transaction(db,()=>{db.prepare('INSERT INTO businesses(id,name,legacy_local,created_at,workspace_config) VALUES (?,?,0,?,?)').run(initial.business.id,initial.business.name,initial.business.created_at,initial.business.workspace_config ?? null);applyTenantSnapshot(db,initial.snapshot,{businessId:claims.businessId,inTransaction:true,fail});saveReplicaLicence(claims.businessId,initial.license,initial.licenceRow);db.prepare('INSERT INTO hub_replica_config(id,identity_sealed,cloud_url,business_id,certificate,version,maximum_time,last_sync) VALUES (1,?,?,?,?,?,?,?)').run(sealed,base,claims.businessId,activated.certificate,initial.version,now(),new Date(now()).toISOString());db.prepare('INSERT INTO hub_replica_checkpoint VALUES (1,?)').run(JSON.stringify(initial.snapshot));for(const [userId,version]of Object.entries(initial.accountAuthorities||{}))db.prepare('INSERT INTO hub_account_authority VALUES (?,?)').run(userId,version);});
    db.prepare('DELETE FROM hub_replica_setup').run();identity=device;return {ok:true,businessId:claims.businessId,deviceId:device.deviceId,license:activated.license};
  }
  function assertLocalWrite(user,path,method,body){
    if(!enabled||['GET','HEAD'].includes(method)||path==='/api/logout'||path.startsWith('/api/hub/'))return;
    const saved=config();if(!saved)fail(402,'Activate this restaurant hub before creating business records.');
    if(user.business_id!==saved.business_id)fail(403,'This hub belongs to another restaurant.');
    const key=unlock();const claims=verifyDeviceCertificate(saved.certificate,key.authorityPublicKey,{now:now(),deviceId:key.deviceId,devicePublicKey:key.publicKey,businessId:saved.business_id});
    if(!claims||saved.cloud_blocked||now()<saved.maximum_time-300000){if(path==='/api/me/password'||path==='/api/team/me/attendance'&&['out','break-end'].includes(body?.action))return;fail(402,now()<saved.maximum_time-300000?'The system clock moved backwards. Correct the clock and synchronize this hub.':'Offline licence permission has expired or been suspended. Synchronize with the central server to renew it. Existing records are retained.');}
    if(now()>saved.maximum_time+60000)db.prepare('UPDATE hub_replica_config SET maximum_time=? WHERE id=1').run(now());
  }
  function sync(){if(busy)return Promise.resolve({busy:true});const job=syncOnce();runningSync=job.catch(()=>{});return job;}
  async function syncOnce(){
    if(!enabled||!config())return {skipped:true};if(busy)return {busy:true};busy=true;
    try{const saved=config(),device=unlock(),current=exportTenant(db,saved.business_id);let pending=db.prepare('SELECT * FROM hub_replica_pending WHERE id=1').get();
      if(!pending){const checkpoint=JSON.parse(db.prepare('SELECT snapshot_json FROM hub_replica_checkpoint WHERE id=1').get().snapshot_json),changes=tenantDelta(db,checkpoint,current),batchId=randomUUID(),body={batchId,expectedVersion:saved.version,changes};if(Buffer.byteLength(JSON.stringify(body))>30*1024*1024)fail(413,'Queued changes exceed the current 30 MB synchronization limit. Data is retained locally; contact the application operator to reconcile this backlog.');db.prepare('INSERT INTO hub_replica_pending VALUES (1,?,?,?)').run(batchId,JSON.stringify(body),JSON.stringify(current));pending=db.prepare('SELECT * FROM hub_replica_pending WHERE id=1').get();}
      const accountAuthorities=Object.fromEntries(db.prepare('SELECT * FROM hub_account_authority').all().map(row=>[row.user_id,row.version]));
      const result=await request(saved.cloud_url,'/api/device-sync/upload',{...JSON.parse(pending.body_json),accountAuthorities,usernameProtocol:1},{device});
      const claims=result.certificate&&verifyDeviceCertificate(result.certificate,device.authorityPublicKey,{now:now(),deviceId:device.deviceId,devicePublicKey:device.publicKey,businessId:saved.business_id});
      if(result.certificate&&!claims)fail(403,'The renewed licence signature is invalid.');
      if(result.license?.businessId!==saved.business_id||!/^\d{4}-\d{2}-\d{2}$/.test(result.license?.validUntil||''))fail(403,'The central licence renewal belongs to a different restaurant or is invalid.');
      // Renew the local business gate as well as the signed device lease. A
      // renewed certificate must not remain blocked by yesterday's expiry row.
      transaction(db,()=>{
        for(const patch of result.accountPatches||[]){
          const user=db.prepare('SELECT * FROM users WHERE id=? AND business_id=?').get(patch.userId,saved.business_id);if(!user||!Number.isSafeInteger(patch.version)||patch.version<1||!patch.values||Object.keys(patch.values).some(key=>!AUTHORITY_FIELDS.includes(key)))fail(403,'Invalid central account update.');
          const acknowledged=db.prepare('SELECT version FROM hub_account_authority WHERE user_id=?').get(user.id)?.version||0;if(patch.version<=acknowledged)continue;
          for(const key of AUTHORITY_FIELDS)if(!Object.hasOwn(patch.values,key))fail(403,'Incomplete central account update.');
          db.prepare('UPDATE users SET name=?,email=?,username=?,password_hash=?,must_change_password=?,active=? WHERE id=?').run(...AUTHORITY_FIELDS.map(key=>patch.values[key]),user.id);
          if(AUTHORITY_FIELDS.some(key=>user[key]!==patch.values[key]))db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
          db.prepare('INSERT INTO hub_account_authority VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET version=excluded.version').run(user.id,patch.version);
        }
        saveReplicaLicence(saved.business_id,result.license);
        if (result.license.workspace) db.prepare('UPDATE businesses SET workspace_config=? WHERE id=?').run(JSON.stringify(result.license.workspace),saved.business_id);
        db.prepare('UPDATE subscriptions SET plan=?,status=?,expires_at=? WHERE outlet_id IN (SELECT id FROM outlets WHERE business_id=?)').run(result.license.plan,result.license.writeAllowed?'active':'expired',result.license.validUntil+'T18:29:59.999Z',saved.business_id);
      });
      transaction(db,()=>{db.prepare('UPDATE hub_replica_checkpoint SET snapshot_json=? WHERE id=1').run(pending.snapshot_json);db.prepare('DELETE FROM hub_replica_pending WHERE id=1').run();db.prepare('UPDATE hub_replica_config SET version=?,certificate=COALESCE(?,certificate),cloud_blocked=?,maximum_time=?,last_sync=?,last_error=? WHERE id=1').run(result.version,result.certificate||null,result.license?.writeAllowed&&claims?0:1,Math.max(saved.maximum_time,now()),result.synchronizedAt,'');});
      return {ok:true,version:result.version,synchronizedAt:result.synchronizedAt};
    }catch(error){db.prepare('UPDATE hub_replica_config SET last_error=?,cloud_blocked=CASE WHEN ? IN (401,403) THEN 1 ELSE cloud_blocked END WHERE id=1').run(String(error.message).slice(0,500),error.status||0);throw error;}finally{busy=false;}
  }
  function status(){const saved=config();let claims=null,error='';if(saved)try{const key=unlock();claims=verifyDeviceCertificate(saved.certificate,key.authorityPublicKey,{now:now(),deviceId:key.deviceId,devicePublicKey:key.publicKey,businessId:saved.business_id});}catch(failure){error=failure.message;}
    return {enabled,activated:!!saved,accountSignInConfigured:!!connection.configured,channel:connection.channel||'production',deviceId:claims?.deviceId||null,businessId:saved?.business_id||null,offlineValidUntil:claims?.validUntil||null,writeAllowed:!!claims&&!saved?.cloud_blocked&&now()>=saved.maximum_time-300000,lastSync:saved?.last_sync||null,lastError:error||saved?.last_error||'',busy,pending:!!db.prepare('SELECT 1 FROM hub_replica_pending').get(),cloudUrl:saved?.cloud_url||null};}
  let activating=false;
  async function publicHandle(req,res,url,bodyFor,respond){if(url.pathname==='/api/hub/status'&&req.method==='GET'){respond(res,200,status());return true;}
    if(['/api/hub/account-login','/api/hub/account-password','/api/hub/account-refresh','/api/hub/account-complete','/api/hub/account-cancel'].includes(url.pathname)){
      if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))fail(403,'Set up Plateora on this computer.');if(req.method!=='POST')fail(405,'Desktop setup requires POST.');if(activating)fail(409,'A setup request is already running.');activating=true;
      try{const body=await bodyFor(req);if(url.pathname==='/api/hub/account-login'){respond(res,200,await accountLogin(body));return true;}const value=setupSession(body.setupToken);
        if(url.pathname==='/api/hub/account-cancel'){setupSessions.delete(body.setupToken);respond(res,200,{ok:true});return true;}
        if(url.pathname==='/api/hub/account-password')value.session=await request(value.base,'/api/desktop/initial-password',{newPassword:body.newPassword},{session:value.session});
        if(url.pathname==='/api/hub/account-complete'){const result=await completeAccountSetup(value,body,req),login=result.login;delete result.login;respond(res,200,{...result,session:login.payload},{'Set-Cookie':login.cookie});return true;}
        value.account=await accountInfo(value);value.selectedPrimaryId=value.account.activePrimary?.id||null;respond(res,200,{account:value.account});return true;
      }finally{activating=false;}
    }
    if(url.pathname==='/api/hub/activate'&&req.method==='POST'){
    if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))fail(403,'Activate the primary hub on its own computer.');
    if(activating)fail(409,'Activation is already in progress.');activating=true;try{respond(res,200,await activate(await bodyFor(req)));}finally{activating=false;}return true;}return false;}
  async function handle(req,res,url,auth,respond){if(url.pathname!=='/api/hub/sync')return false;if(req.method!=='POST')fail(405,'Synchronization requires POST.');if(auth.user.role!=='owner')fail(403,'Restaurant owner access is required.');respond(res,200,await sync());return true;}
  async function reserveAccountUsername(values){
    if(!enabled)return;
    const saved=config();if(!saved)fail(409,'Activate this restaurant before creating login accounts.');
    try{return await request(saved.cloud_url,'/api/device-sync/reserve-username',values,{device:unlock()});}
    catch(error){if(error.status===404)fail(426,'Update the central server to enable username-based accounts.');if(!error.status||error.status===502||error.status===503)fail(503,'Connect to the central server to reserve this username. Existing staff sign-in and billing continue offline.');throw error;}
  }
  function scheduleSync(){if(!enabled||!autoSync||stopped||kick)return;kick=setTimeout(()=>{kick=null;if(!stopped)sync().catch(()=>{});},250);kick.unref();}
  if(enabled&&autoSync){timer=setInterval(()=>{if(!stopped)sync().catch(()=>{});},5000);timer.unref();}
  return {status,activate,sync,scheduleSync,reserveUsername:reserveAccountUsername,assertLocalWrite,publicHandle,handle,close:async()=>{stopped=true;clearInterval(timer);clearTimeout(kick);await runningSync;}};
}
