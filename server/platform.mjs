import {resolveLanOrigin} from './lan-origin.mjs';
import {randomUUID,scryptSync,timingSafeEqual} from 'node:crypto';
import {passwordHash,transaction as sqliteTransaction} from './database.mjs';
import {migrateAccountAuthority,recordAccountAuthority} from './account-authority.mjs';
import {platformDashboard} from './platform-dashboard.mjs';
import {activationAddress} from './activation-address.mjs';
import {migrateUsernames,usernameValue,contactEmail,generatedUsername,assertUsernameAvailable} from './usernames.mjs';
import {indiaDay, SUBSCRIPTION_TERMS, subscriptionTermPrice, subscriptionValidThrough} from './subscription-term.mjs';
import {SERVICE_TEMPLATES, SERVICE_WORKFLOWS} from './service-templates.mjs';
import {RESTAURANT_LICENCE_OPTIONS_VERSION, STANDARD_PLAN, resolveFeatures} from './plan-features.mjs';

import {createLicensePlans, migrateLicensePlans, LIFETIME_END} from './license-plans.mjs';

const PLATFORM_BUSINESS='__platform__';
const STATUSES=['active','trial','suspended','expired','cancelled'];
const usableStatus=status=>['active','trial'].includes(status);
const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const mutation=method=>!['GET','HEAD','OPTIONS'].includes(method);
const quote=value=>'"'+String(value).replaceAll('"','""')+'"';
const passwordValue=(value,label,min=8)=>{
  if(typeof value!=='string'||value.length<min||value.length>256||value!==value.trim()){
    const error=new Error(`${label} must contain ${min}–256 characters with no leading or trailing spaces.`);error.status=400;throw error;
  }
  return value;
};
function storedPasswordMatches(password,stored){
  const [salt,expectedHex]=String(stored||'').split(':');
  if(!salt||!/^[0-9a-f]{128}$/i.test(expectedHex||''))return false;
  return timingSafeEqual(scryptSync(password,salt,64),Buffer.from(expectedHex,'hex'));
}
export function resolvePublicOrigin(value){
  if(!value)return null;
  let url;
  try{url=new URL(value);}catch{throw new Error('MALAR_PUBLIC_ORIGIN must be one exact HTTP(S) origin.');}
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||!['http:','https:'].includes(url.protocol)||url.hostname==='0.0.0.0'||url.hostname==='[::]'||url.origin==='null'||url.protocol!=='https:'&&!local)
    throw new Error('MALAR_PUBLIC_ORIGIN must be an exact HTTPS origin; HTTP is allowed only for loopback development.');
  return url.origin;
}
export function migratePlatform(db){
  const original=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get()?.sql;
  if(!original)throw new Error('Run the restaurant user schema migration before platform migration.');
  if(!/['"]platform_admin['"]/.test(original)){
    const columns=db.prepare('PRAGMA table_info(users)').all().map(row=>row.name);
    const indices=db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name='users' AND sql IS NOT NULL").all();
    const triggers=db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND tbl_name='users' AND sql IS NOT NULL").all();
    const foreignKeys=db.prepare('PRAGMA foreign_keys').get().foreign_keys;
    let ddl=original.replace(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"users"|`users`|\[users\]|users)/i,'CREATE TABLE users_platform_v12');
    const roleCheck=/CHECK\s*\(\s*role\s+IN\s*\(([^)]*)\)\s*\)/i;
    if(!roleCheck.test(ddl))throw new Error('The user role constraint could not be safely extended.');
    ddl=ddl.replace(roleCheck,(_,roles)=>`CHECK(role IN (${roles},'platform_admin'))`);
    db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE');
    try{
      db.exec(ddl);
      const names=columns.map(quote).join(',');
      db.exec(`INSERT INTO users_platform_v12(${names}) SELECT ${names} FROM users; DROP TABLE users; ALTER TABLE users_platform_v12 RENAME TO users;`);
      for(const index of indices)db.exec(index.sql);
      for(const trigger of triggers)db.exec(trigger.sql);
      if(db.prepare('PRAGMA foreign_key_check').all().length)throw new Error('Platform role migration foreign-key validation failed.');
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    finally{db.exec(`PRAGMA foreign_keys=${foreignKeys?'ON':'OFF'}`);}
  }
  if(!db.prepare('PRAGMA table_info(users)').all().some(row=>row.name==='must_change_password'))db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0');
  db.exec(`CREATE TABLE IF NOT EXISTS businesses(id TEXT PRIMARY KEY,name TEXT NOT NULL,legacy_local INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS business_licenses(business_id TEXT PRIMARY KEY REFERENCES businesses(id),plan TEXT NOT NULL,status TEXT NOT NULL,valid_until TEXT NOT NULL,updated_at TEXT NOT NULL,updated_by TEXT REFERENCES users(id));
    CREATE TABLE IF NOT EXISTS platform_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,actor_id TEXT REFERENCES users(id),business_id TEXT REFERENCES businesses(id),action TEXT NOT NULL,created_at TEXT NOT NULL);`);
  if(!db.prepare('PRAGMA table_info(platform_audit)').all().some(row=>row.name==='details_json'))db.exec("ALTER TABLE platform_audit ADD COLUMN details_json TEXT NOT NULL DEFAULT '{}' ");
  if (!db.prepare('PRAGMA table_info(businesses)').all().some(row => row.name === 'workspace_config'))
    db.exec('ALTER TABLE businesses ADD COLUMN workspace_config TEXT');
  migrateLicensePlans(db);
  const existing=db.prepare("SELECT DISTINCT business_id AS id FROM users WHERE role<>'platform_admin' UNION SELECT DISTINCT business_id AS id FROM outlets").all();
  const insert=db.prepare('INSERT OR IGNORE INTO businesses(id,name,legacy_local,created_at) VALUES (?,?,1,?)');
  for(const business of existing)if(business.id&&business.id!==PLATFORM_BUSINESS)insert.run(business.id,'Legacy local business',new Date().toISOString());
}

export function createPlatform(ctx,{env=process.env,now=Date.now}={}){
  const {db,fail,text}=ctx,transaction=ctx.transaction||sqliteTransaction;
  migrateAccountAuthority(db);
  migrateUsernames(db,ctx.dbPath);
  const publicOrigin=resolvePublicOrigin(env.MALAR_PUBLIC_ORIGIN),lanOrigin=resolveLanOrigin(env.MALAR_LAN_ORIGIN);
  const stamp=()=>new Date(now()).toISOString();
  const catalog=createLicensePlans({db,fail,text,stamp});
  const clean=(value,label,max=150,optional=false)=>text(value,label,max,optional);
  const audit=(actor,businessId,action)=>db.prepare('INSERT INTO platform_audit(actor_id,business_id,action,created_at) VALUES (?,?,?,?)').run(actor?.id||null,businessId,action,stamp());
  const safeAccount=user=>({id:user.id,name:user.name,username:user.username,email:user.email,role:user.role,businessId:user.business_id,active:!!user.active,mustChangePassword:!!user.must_change_password});
  const normalizeEmail=value=>{const email=clean(value,'email',200).toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'Provide a valid email.');return email;};
  const workspaceFor = business => business.workspace_config ? JSON.parse(business.workspace_config) : null;
  const isRestaurant = business => {
    const template=workspaceFor(business)?.template;
    return template==null || template==='restaurant';
  };
  const restaurantRecords=()=>db.prepare('SELECT * FROM businesses ORDER BY created_at,id').all().filter(isRestaurant);
  const acceptsAccount=user=>{
    if(user.role==='platform_admin')return true;
    const business=db.prepare('SELECT * FROM businesses WHERE id=?').get(user.business_id);
    return !!business&&isRestaurant(business);
  };
  function licenseForBusiness(businessId){
    const business=db.prepare('SELECT * FROM businesses WHERE id=?').get(businessId);
    if(!business)return {businessId,kind:'unlicensed',plan:null,status:'unlicensed',effectiveStatus:'unlicensed',validUntil:null,writeAllowed:false,managedBy:'platform'};
    if(business.legacy_local)return {businessId,kind:'legacy-local-pilot',plan:'Local pilot',status:'legacy',effectiveStatus:'legacy-local-pilot',validUntil:null,writeAllowed:true,managedBy:'local-pilot'};
    const record=db.prepare('SELECT * FROM business_licenses WHERE business_id=?').get(businessId);
    if(!record)return {businessId,kind:'licensed-tenant',plan:null,status:'unlicensed',effectiveStatus:'unlicensed',validUntil:null,writeAllowed:false,managedBy:'platform'};
    const plan=record.replica_plan ? JSON.parse(record.replica_plan) : catalog.get(record.plan);
    const today=indiaDay(now());
    const startsOn=record.starts_on ?? business.created_at.slice(0,10);
    const effectiveStatus=!usableStatus(record.status) ? record.status :
      !plan || !plan.active ? 'suspended' : today < startsOn ? 'pending' :
      today > record.valid_until ? 'expired' : record.status;
    const writeAllowed=usableStatus(effectiveStatus);
    const overrides=JSON.parse(record.feature_overrides);
    const features=plan?.features && record.replica_plan ? resolveFeatures(
      Object.keys(plan.features).filter(key=>plan.features[key]),
    ) : resolveFeatures(plan?.featureIds ?? [],overrides);
    const expiryPolicy=plan?.expiryPolicy ?? 'read_only';
    return {
      businessId, kind:'licensed-tenant', plan:plan?.code ?? record.plan, planName:plan?.name,
      status:record.status,effectiveStatus,startsOn,validUntil:record.valid_until,writeAllowed,expiryPolicy,
      features:!writeAllowed && expiryPolicy==='locked' ? resolveFeatures([]) : features,
      configuredFeatures:features, overrides, planActive:!!plan?.active, limits:plan?.limits ?? {},
      billingCycle:plan?.billingCycle, termMonths:record.term_months, termPricePaise:record.term_price_paise, updatedAt:record.updated_at, managedBy:'platform',workspace:workspaceFor(business),
    };
  }
  const licenseFor=user=>user.role==='platform_admin'?null:licenseForBusiness(user.business_id);
  function validateLicense(value,current=null){
    if(!value||typeof value!=='object'||Array.isArray(value))fail(400,'Provide license settings.');
    const plan=catalog.get(value.plan??current?.plan??STANDARD_PLAN);
    if(!plan || (!plan.active && (!current || catalog.get(current.plan)?.code !== plan.code)))
      fail(400,'Choose an active licence plan.');
    const months=value.termMonths;
    if(months !== undefined && !SUBSCRIPTION_TERMS.some(([term])=>term===months))
      fail(400,'Choose a subscription term of 1, 3, 6 or 12 months.');
    if(months!==undefined && Object.keys(plan.termPrices).length && subscriptionTermPrice(plan,months)===null)
      fail(400,'Choose a subscription term with a price on this plan.');
    const today=indiaDay(now()), priorStart=current?.starts_on??today;
    const startsOn=value.startsOn??(validDate(value.validUntil)&&value.validUntil<priorStart?value.validUntil:priorStart);
    if(!validDate(startsOn))fail(400,'Enter a valid licence start date.');
    const status=value.status??(months!==undefined&&current?.status==='expired'?'active':current?.status)??'active';
    if(!STATUSES.includes(status))fail(400,'Choose a supported licence status.');
    const planTerm = !current || value.usePlanTerm===true || status==='trial'&&current?.status!=='trial';
    let validUntil=value.validUntil;
    if(months !== undefined) validUntil=subscriptionValidThrough(startsOn>today?startsOn:today,months,current?.valid_until===LIFETIME_END?null:current?.valid_until);
    else if(!validUntil && planTerm) {
      if(status==='trial') {
        if(!plan.trialDays)fail(400,'Set a trial period on the selected licence plan.');
        const end=new Date(startsOn+'T00:00:00Z');
        end.setUTCDate(end.getUTCDate()+plan.trialDays-1);
        validUntil=end.toISOString().slice(0,10);
      } else validUntil=plan.billingCycle==='lifetime'?LIFETIME_END:subscriptionValidThrough(startsOn>today?startsOn:today,plan.validityMonths,current?.valid_until===LIFETIME_END?null:current?.valid_until);
    }
    validUntil ??= current?.valid_until;
    if(!validDate(validUntil)||validUntil<startsOn)fail(400,'Enter a valid end date on or after the start date.');
    const overrides=catalog.validateOverrides(value.overrides??(current?JSON.parse(current.feature_overrides):{}));
    const changeTerm=planTerm||months!==undefined||catalog.get(current?.plan)?.code!==plan.code;
    const termMonths=changeTerm ? (status==='trial'?null:months??plan.validityMonths) : current.term_months;
    const termPricePaise=changeTerm ? (status==='trial'?0:subscriptionTermPrice(plan,termMonths)) : current.term_price_paise;
    return {plan:plan.code,status,validUntil,startsOn,overrides,termMonths,termPricePaise};
  }
  function assertTenantWrite(user,path,method,body){
    if(user.role==='platform_admin'){
      if(!['/api/session','/api/logout','/api/me/password'].includes(path)&&!path.startsWith('/api/platform/'))fail(403,'Platform operators do not have restaurant POS access.');
      return;
    }
    if(path.startsWith('/api/platform/'))fail(403,'Platform operator access is required.');
    if(!mutation(method)||['/api/logout','/api/me/password'].includes(path))return;
    if(user.must_change_password)fail(403,'Change your initial password before changing restaurant data.');
    const license=licenseFor(user);
    if(path==='/api/subscription'&&license.kind!=='legacy-local-pilot')fail(403,'Tenant licenses are managed by the application operator.');
    if(!license.writeAllowed){
      // Reconcile an already created provider intent even after licence expiry.
      // The payment module still authenticates, scopes and verifies that intent.
      // This exception does not create a new checkout or record a manual payment.
      if(method==='POST'&&/^\/api\/orders\/[^/]+\/cashfree\/(verify|cancel)$/.test(path))return;
      if(method==='POST'&&path==='/api/team/me/attendance'&&['out','break-end'].includes(body?.action))return;
      fail(402,`Restaurant license is ${license.effectiveStatus}. Contact the application operator to restore write access.`);
    }
  }
  const needsBodyForLicenseGate=(user,path,method)=>user.role!=='platform_admin'&&method==='POST'&&path==='/api/team/me/attendance'&&!licenseFor(user)?.writeAllowed;
  function provision(actor,body){
    if(actor.role!=='platform_admin')fail(403,'Platform operator access is required.');
    return transaction(db,()=>{
      const businessName=clean(body.businessName,'business name'),ownerName=clean(body.ownerName,'owner name',120),ownerEmail=body.ownerUsername!==undefined?contactEmail(body.ownerEmail,fail):normalizeEmail(body.ownerEmail),initialPassword=passwordValue(body.initialPassword,'Initial password');
      const outletName=clean(body.outletName,'outlet name'),outletAddress=clean(body.outletAddress??'','outlet address',500,true),outletCode=clean(body.outletCode??`R-${randomUUID().slice(0,8).toUpperCase()}`,'outlet code',30);
      if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/.test(outletCode))fail(400,'Outlet code must use letters, numbers, hyphens or underscores.');
      if(body.ownerUsername===undefined&&db.prepare('SELECT 1 FROM users WHERE email=?').get(ownerEmail))fail(409,'This owner email is already in use.');
      if(db.prepare('SELECT 1 FROM outlets WHERE code=?').get(outletCode))fail(409,'This outlet code is already in use; choose a unique code.');
      const license=validateLicense(body.license);
      const businessTemplate = body.businessTemplate;
      if (businessTemplate !== undefined && businessTemplate !== 'restaurant') fail(400,'Only restaurant accounts can be created.');
      const serviceWorkflow = body.serviceWorkflow ?? (businessTemplate ? 'food-court' : 'both');
      if (!SERVICE_WORKFLOWS.includes(serviceWorkflow)) fail(400, 'Choose a supported service template.');
      if (businessTemplate === 'restaurant' && !SERVICE_TEMPLATES.some(template => template.id === serviceWorkflow))
        fail(400,'Choose a restaurant service template.');
      const workspace = businessTemplate ? {template:businessTemplate} : null;
      if (body.initialStaff !== undefined && (!Array.isArray(body.initialStaff) || body.initialStaff.length))
        fail(400,'Create staff logins in User rights after the restaurant owner signs in.');
      const businessId=randomUUID(),userId=randomUUID(),outletId=randomUUID(),employeeId=randomUUID(),createdAt=stamp(),ownerUsername=body.ownerUsername===undefined?generatedUsername(db,ownerEmail,userId):usernameValue(body.ownerUsername,fail);assertUsernameAvailable(db,ownerUsername,userId,fail);
      db.prepare('INSERT INTO businesses(id,name,legacy_local,created_at,workspace_config) VALUES (?,?,0,?,?)').run(businessId,businessName,createdAt,workspace && JSON.stringify(workspace));
      db.prepare("INSERT INTO users(id,name,email,password_hash,role,active,permissions_json,business_id,must_change_password,username) VALUES (?,?,?,?,'owner',1,'{}',?,1,?)").run(userId,ownerName,ownerEmail,passwordHash(initialPassword),businessId,ownerUsername);
      db.prepare('INSERT INTO outlets(id,name,address,code,business_id,service_workflow) VALUES (?,?,?,?,?,?)').run(outletId,outletName,outletAddress,outletCode,businessId,serviceWorkflow);
      db.prepare('INSERT INTO user_outlets(user_id,outlet_id) VALUES (?,?)').run(userId,outletId);
      db.prepare('INSERT INTO business_licenses(business_id,plan,status,valid_until,updated_at,updated_by,starts_on,feature_overrides,term_months,term_price_paise) VALUES (?,?,?,?,?,?,?,?,?,?)').run(businessId,license.plan,license.status,license.validUntil,createdAt,actor.id,license.startsOn,JSON.stringify(license.overrides),license.termMonths,license.termPricePaise);
      db.prepare('INSERT INTO subscriptions(outlet_id,plan,status,expires_at) VALUES (?,?,?,?)').run(outletId,license.plan,usableStatus(license.status)?'active':'expired',license.validUntil+'T18:29:59.999Z');
      db.prepare("INSERT INTO employees(id,outlet_id,name,department,job_title,monthly_salary_paise,active) VALUES (?,?,?,'Management','Owner',0,1)").run(employeeId,outletId,ownerName);
      db.prepare('INSERT INTO employee_logins(outlet_id,user_id,employee_id,created_at) VALUES (?,?,?,?)').run(outletId,userId,employeeId,createdAt);
      db.prepare('INSERT INTO employee_login_history(outlet_id,user_id,employee_id,created_at) VALUES (?,?,?,?)').run(outletId,userId,employeeId,createdAt);
      audit(actor,businessId,'restaurant.provisioned');
      return {restaurant:restaurantShape(db.prepare('SELECT * FROM businesses WHERE id=?').get(businessId))};
    });
  }
  function restaurantShape(business){
    return {id:business.id,businessId:business.id,name:business.name,businessName:business.name,legacyLocal:!!business.legacy_local,createdAt:business.created_at,
      businessTemplate: workspaceFor(business)?.template ?? 'restaurant',
      owners:db.prepare("SELECT * FROM users WHERE business_id=? AND role='owner' ORDER BY name").all(business.id).map(safeAccount),
      outlets:db.prepare('SELECT id,name,address,code,service_workflow AS serviceWorkflow FROM outlets WHERE business_id=? ORDER BY rowid').all(business.id),license:licenseForBusiness(business.id)};
  }
  function updateLicense(actor,businessId,body){
    if(actor.role!=='platform_admin')fail(403,'Platform operator access is required.');
    return transaction(db,()=>{
      const business=db.prepare('SELECT * FROM businesses WHERE id=?').get(businessId);if(!business)fail(404,'Restaurant business not found.');
      if(business.legacy_local)fail(409,'The existing local pilot is not a provisioned SaaS tenant.');
      const current=db.prepare('SELECT * FROM business_licenses WHERE business_id=?').get(businessId),license=validateLicense(body.license??body,current);
      db.prepare(`INSERT INTO business_licenses (business_id,plan,status,valid_until,updated_at,updated_by,starts_on,feature_overrides,term_months,term_price_paise)
        VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(business_id) DO UPDATE SET plan=excluded.plan,status=excluded.status,
        valid_until=excluded.valid_until,updated_at=excluded.updated_at,updated_by=excluded.updated_by,starts_on=excluded.starts_on,
        feature_overrides=excluded.feature_overrides,term_months=excluded.term_months,term_price_paise=excluded.term_price_paise,replica_plan=NULL`).run(businessId,license.plan,license.status,license.validUntil,stamp(),actor.id,license.startsOn,JSON.stringify(license.overrides),license.termMonths,license.termPricePaise);
      db.prepare('UPDATE subscriptions SET plan=?,status=?,expires_at=? WHERE outlet_id IN (SELECT id FROM outlets WHERE business_id=?)').run(license.plan,usableStatus(license.status)?'active':'expired',license.validUntil+'T18:29:59.999Z',businessId);
      audit(actor,businessId,'license.updated');return {restaurant:restaurantShape(business),license:licenseForBusiness(businessId)};
    });
  }
  function changePassword(user,body){
    const current=passwordValue(body.currentPassword,'Current password',1),next=passwordValue(body.newPassword,'New password');
    if(!storedPasswordMatches(current,user.password_hash))fail(403,'Current password is incorrect.');
    if(current===next)fail(400,'Choose a new password that differs from the current password.');
    return transaction(db,()=>{db.prepare('UPDATE users SET password_hash=?,must_change_password=0 WHERE id=?').run(passwordHash(next),user.id);recordAccountAuthority(db,user.id);db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);return {ok:true,requiresLogin:true};});
  }
  function changeInitialPassword(user,body){
    if(!user.must_change_password)fail(409,'The initial password has already been changed. Sign in again.');const next=passwordValue(body.newPassword,'New password');if(storedPasswordMatches(next,user.password_hash))fail(400,'Choose a personal password that differs from the initial password.');
    return transaction(db,()=>{const current=db.prepare('SELECT * FROM users WHERE id=?').get(user.id);if(!current?.active||!current.must_change_password||current.password_hash!==user.password_hash)fail(401,'Your account changed. Please sign in again.');db.prepare('UPDATE users SET password_hash=?,must_change_password=0 WHERE id=?').run(passwordHash(next),user.id);recordAccountAuthority(db,user.id);db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);return {ok:true};});
  }
  async function handle(req,res,url,auth,bodyFor,respond){
    const path=url.pathname,user=auth.user;
    if(path==='/api/me/password'){
      if(req.method!=='POST')fail(405,'Password changes require POST.');
      return respond(res,200,changePassword(user,await bodyFor(req)),{'Set-Cookie':'malar_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'+cookieSecurity(req)}),true;
    }
    if(path==='/api/license'){
      if(user.role==='platform_admin')fail(403,'Platform operators do not have a restaurant license.');
      if(req.method!=='GET')fail(405,'Restaurant licenses are read-only for restaurant accounts.');
      return respond(res,200,{license:licenseFor(user)}),true;
    }
    if(!path.startsWith('/api/platform/'))return false;
    if(user.role!=='platform_admin')fail(403,'Platform operator access is required.');
    if(path==='/api/platform/activation-server'&&req.method==='GET'){const matchingConnection=ctx.desktopConnection?.authorityPublicKey&&ctx.licenseAuthority?.()===ctx.desktopConnection.authorityPublicKey;const address=publicOrigin||(matchingConnection?ctx.desktopConnection?.serverUrl:null);return respond(res,200,{...activationAddress(address),configured:!!address}),true;}
    if(path==='/api/platform/dashboard'&&req.method==='GET')return respond(res,200,platformDashboard(db,{restaurantShape,restaurantRecords},url.searchParams,fail)),true;
    if(path==='/api/platform/license-plans'&&req.method==='GET')return respond(res,200,catalog.catalog()),true;
    const planMatch=path.match(/^[/]api[/]platform[/]license-plans[/]([A-Za-z0-9_-]+)$/);
    if((path==='/api/platform/license-plans'&&req.method==='POST')||(planMatch&&req.method==='PATCH')){
      const body=await bodyFor(req);
      const result=transaction(db,()=>{
        const saved=catalog.save(body,planMatch?.[1]);
        audit(user,null,planMatch?'license.plan_updated':'license.plan_created');
        return saved;
      });
      for (const id of result.affected) ctx.licenseChanged?.(id);
      return respond(res,200,{plan:result.plan}),true;
    }
    if(path==='/api/platform/restaurants'&&req.method==='GET'){
      const {plans,features}=catalog.catalog();
      return respond(res,200,{restaurants:restaurantRecords().map(restaurantShape),plans:plans.map(plan=>plan.code),licensePlans:plans,
        licenseFeatures:features,businessTemplates:['restaurant'],restaurantLicenceOptions:RESTAURANT_LICENCE_OPTIONS_VERSION}),true;
    }
    if(path==='/api/platform/restaurants'&&req.method==='POST')return respond(res,200,provision(user,await bodyFor(req))),true;
    const match=path.match(/^\/api\/platform\/restaurants\/([^/]+)\/license$/);
    if(match&&req.method==='PATCH'){
      const id=decodeURIComponent(match[1]),result=updateLicense(user,id,await bodyFor(req));
      ctx.licenseChanged?.(id);
      return respond(res,200,result),true;
    }
    fail(404,'Platform endpoint not found.');
  }
  function cookieSecurity(req){return [publicOrigin,lanOrigin].some(origin=>origin?.startsWith('https:')&&String(req.headers.host||'').toLowerCase()===new URL(origin).host.toLowerCase())?'; Secure':'';}
  function bootstrapOperator(){
    const email=env.MALAR_PLATFORM_EMAIL,password=env.MALAR_PLATFORM_PASSWORD,provided=env.MALAR_PLATFORM_USERNAME;
    if(!email&&!password&&!provided)return;
    if((!email&&!provided)||!password)throw new Error('Set both MALAR_PLATFORM_EMAIL (or MALAR_PLATFORM_USERNAME) and MALAR_PLATFORM_PASSWORD to bootstrap the operator.');
    const operatorEmail=provided?contactEmail(email,fail):normalizeEmail(email),operatorPassword=passwordValue(password,'Platform bootstrap password',12),id=randomUUID();
    const username=provided?usernameValue(provided,fail):usernameValue(String(operatorEmail).split('@')[0].replace(/[^a-z0-9._-]/gi,'-').padEnd(3,'0').slice(0,64),fail);
    const existing=db.prepare('SELECT * FROM users WHERE username=? COLLATE NOCASE').get(username);
    if(existing){if(existing.role!=='platform_admin')throw new Error('The configured platform email/username belongs to an existing restaurant account; automatic promotion is forbidden.');return;}
    assertUsernameAvailable(db,username,id,fail);
    db.prepare("INSERT INTO users(id,name,email,password_hash,role,active,permissions_json,business_id,must_change_password,username) VALUES (?,?,?,?, 'platform_admin',1,'{}',?,0,?)").run(id,'Application operator',operatorEmail,passwordHash(operatorPassword),PLATFORM_BUSINESS,username);
  }
  bootstrapOperator();
  return {handle,planFor:catalog.get,acceptsAccount,isRestaurant,provision,updateLicense,changePassword,changeInitialPassword,restaurantShape,licenseFor,licenseForBusiness,assertTenantWrite,needsBodyForLicenseGate,publicOrigin,lanOrigin,isLanHost:authority=>!!lanOrigin&&String(authority||'').toLowerCase()===new URL(lanOrigin).host.toLowerCase(),cookieSecurity,isPublicHost:authority=>!!publicOrigin&&String(authority||'').toLowerCase()===new URL(publicOrigin).host.toLowerCase()};
}
