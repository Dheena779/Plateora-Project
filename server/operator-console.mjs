import {createHash,randomBytes} from 'node:crypto';
import {transaction} from './database.mjs';
export function createOperatorConsole({db,fail,text,platform,sessionPayload},{now=Date.now}={}){
 db.exec(`CREATE TABLE IF NOT EXISTS operator_support_sessions(token_hash TEXT PRIMARY KEY,parent_session TEXT NOT NULL,business_id TEXT NOT NULL,owner_id TEXT NOT NULL,reason TEXT NOT NULL,expires_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS operator_support_events(id INTEGER PRIMARY KEY AUTOINCREMENT,operator_id TEXT NOT NULL,business_id TEXT NOT NULL,reason TEXT NOT NULL,method TEXT NOT NULL,path TEXT NOT NULL,created_at TEXT NOT NULL);`);
 if(!db.prepare('PRAGMA table_info(operator_support_sessions)').all().some(column=>column.name==='access'))
   db.exec("ALTER TABLE operator_support_sessions ADD COLUMN access TEXT NOT NULL DEFAULT 'view'");
 const hash=value=>createHash('sha256').update(value).digest('hex');
 const findSession=db.prepare('SELECT * FROM operator_support_sessions WHERE token_hash=? AND parent_session=? AND expires_at>?');
 const log=db.prepare('INSERT INTO operator_support_events(operator_id,business_id,reason,method,path,created_at) VALUES (?,?,?,?,?,?)');
 const account=(businessId,ownerId)=>db.prepare("SELECT * FROM users WHERE id=? AND business_id=? AND role='owner'").get(ownerId,businessId);
 function supportRow(auth,req) {
   const token=req.headers['x-malar-support'];
   if(auth.user.role!=='platform_admin'||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))fail(403,'Application operator support access is required.');
   const row=findSession.get(hash(token),auth.session.id,now());
   if(!row)fail(401,'The support session expired. Return to the operator console.');
   return row;
 }
 function issue(auth,business,owner,reason,access,expiresAt) {
   const token=randomBytes(32).toString('hex');
   db.prepare('DELETE FROM operator_support_sessions WHERE expires_at<=?').run(now());
   db.prepare('INSERT INTO operator_support_sessions(token_hash,parent_session,business_id,owner_id,reason,expires_at,access) VALUES (?,?,?,?,?,?,?)')
     .run(hash(token),auth.session.id,business.id,owner.id,reason,expiresAt,access);
   const user={...owner,must_change_password:0,supportOperatorId:auth.user.id};
   return {...sessionPayload({session:auth.session,user}),supportToken:token,
     support:{businessId:business.id,businessName:business.name,expiresAt,access}};
 }
 function resolve(auth,req,path) {
   if(!req.headers['x-malar-support'])return auth;
   const row=supportRow(auth,req);
   const read=['GET','HEAD'].includes(req.method);
   if(!read&&row.access!=='edit')fail(403,'Restaurant workspace access is read-only. Enable edit access first.');
   if(/^\/api\/(platform|desktop|hub|me|team\/me|supervisor|backup|device-sync|license)(\/|$)/.test(path)||
     path==='/api/login'||path==='/api/logout'||path==='/api/events')fail(403,'Return to the operator console for this account action.');
   const owner=account(row.business_id,row.owner_id);
   if(!owner||(!read&&!owner.active))fail(409,'An active restaurant owner account is required for edits.');
   log.run(auth.user.id,row.business_id,row.reason,req.method,path,new Date(now()).toISOString());
   return {...auth,user:{...owner,must_change_password:0,supportOperatorId:auth.user.id},support:true};
 }
 async function changeAccess(req,res,url,auth,bodyFor,respond) {
   const match=url.pathname.match(/^\/api\/platform\/restaurants\/([^/]+)\/support\/access$/);
   if(!match)return false;
   const row=supportRow(auth,req);
   if(row.business_id!==match[1])fail(403,'This support session belongs to another restaurant.');
   if(req.method==='DELETE'){
     db.prepare('DELETE FROM operator_support_sessions WHERE token_hash=?').run(row.token_hash);
     log.run(auth.user.id,row.business_id,row.reason,'EXIT',url.pathname,new Date(now()).toISOString());
     respond(res,200,{ok:true});return true;
   }
   if(req.method!=='PATCH')fail(405,'Unsupported support access operation.');
   const body=await bodyFor(req);
   if(!['view','edit'].includes(body.access)||body.access===row.access)fail(400,'Choose a different support access mode.');
   const reason=body.access==='edit'?text(body.reason,'reason for edit access',500):row.reason;
   if(body.access==='edit'&&body.confirmed!==true)fail(400,'Confirm edit access for this restaurant.');
   const value=transaction(db,()=>{
     const current=supportRow(auth,req);
     const business=db.prepare('SELECT * FROM businesses WHERE id=?').get(current.business_id);
     const owner=account(current.business_id,current.owner_id);
     if(!business||!owner||!platform.isRestaurant(business))fail(404,'Restaurant account not found.');
     if(body.access==='edit'){
       if(!owner.active)fail(409,'Enable the restaurant owner account before granting edit access.');
       if(!platform.licenseForBusiness(business.id).writeAllowed)fail(409,'Activate the restaurant licence before editing the workspace.');
       if(db.prepare("SELECT 1 FROM registered_devices WHERE business_id=? AND kind='primary' AND revoked=0").get(business.id))
         fail(409,'This restaurant uses a primary hub. Make workspace changes on that hub.');
     }
     db.prepare('DELETE FROM operator_support_sessions WHERE token_hash=?').run(current.token_hash);
     log.run(auth.user.id,business.id,reason,body.access==='edit'?'ENABLE EDIT':'RETURN TO VIEW',url.pathname,new Date(now()).toISOString());
     return issue(auth,business,owner,reason,body.access,current.expires_at);
   });
   respond(res,200,value);return true;
 }
 async function handle(req,res,url,auth,bodyFor,respond){const match=url.pathname.match(/^\/api\/platform\/restaurants\/([^/]+)\/(overview|support)$/);if(!match)return false;if(auth.user.role!=='platform_admin')fail(403,'Application operator access is required.');const businessId=match[1],business=db.prepare('SELECT * FROM businesses WHERE id=?').get(businessId);if(!business||!platform.isRestaurant(business))fail(404,'Restaurant account not found.');
  if(match[2]==='support'&&req.method==='POST'){
    const body=await bodyFor(req),reason=text(body.reason,'support reason',500);
    const owner=db.prepare("SELECT * FROM users WHERE business_id=? AND role='owner' ORDER BY active DESC,id LIMIT 1").get(businessId);
    if(!owner)fail(409,'This restaurant has no owner account.');
    respond(res,200,issue(auth,business,owner,reason,'view',now()+900000));return true;
  }
  if(match[2]==='overview'&&req.method==='GET'){const from=url.searchParams.get('from')||'0000-01-01',to=url.searchParams.get('to')||'9999-12-31';if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)fail(400,'Choose a valid date range.');const date=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date(value));const outlets=db.prepare('SELECT id,name,address,code,service_workflow AS serviceWorkflow FROM outlets WHERE business_id=? ORDER BY rowid').all(businessId),ids=new Set(outlets.map(row=>row.id)),orders=db.prepare("SELECT * FROM orders WHERE payment_status='paid' AND status='closed' AND source<>'simulation'").all().filter(row=>ids.has(row.outlet_id)&&date(row.paid_at)>=from&&date(row.paid_at)<=to),credits=db.prepare('SELECT * FROM bill_credit_notes').all().filter(row=>ids.has(row.outlet_id)&&row.credit_date>=from&&row.credit_date<=to),sum=(rows,key)=>rows.reduce((value,row)=>value+row[key],0),gross=sum(orders,'total_paise'),credited=sum(credits,'amount_paise');respond(res,200,{business:{id:businessId,name:business.name},from,to,outlets,summary:{paidOrders:orders.length,grossBilledPaise:gross,creditedPaise:credited,netBilledPaise:gross-credited,taxPaise:sum(orders,'tax_paise'),creditedTaxPaise:sum(credits,'tax_paise'),netTaxPaise:sum(orders,'tax_paise')-sum(credits,'tax_paise')},sync:db.prepare('SELECT version,last_sync_at AS lastSyncAt FROM restaurant_sync_state WHERE business_id=?').get(businessId)||null,users:db.prepare('SELECT id,name,username,email,role,active FROM users WHERE business_id=?').all(businessId),orders:orders.sort((a,b)=>b.paid_at.localeCompare(a.paid_at)).slice(0,100).map(row=>({id:row.id,number:row.number,paidAt:row.paid_at,totalPaise:row.total_paise,outletId:row.outlet_id})),audit:db.prepare('SELECT action,created_at AS createdAt FROM platform_audit WHERE business_id=? ORDER BY id DESC LIMIT 50').all(businessId)});return true;}fail(405,'Unsupported operator operation.');
 }
 return {handle,resolve,changeAccess};
}
