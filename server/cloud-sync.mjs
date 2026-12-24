import {exportTenant,applyTenantSnapshot,snapshotDigest,mergeTenantDelta} from './tenant-snapshot.mjs';
import {transaction} from './database.mjs';
import {pendingAccountAuthority} from './account-authority.mjs';
import {reserveUsername} from './usernames.mjs';
export function createCloudSync({db,fail,devices,platform,onChange=()=>{}}){
  db.exec(`CREATE TABLE IF NOT EXISTS restaurant_sync_state(business_id TEXT PRIMARY KEY,version INTEGER NOT NULL DEFAULT 0,last_device_id TEXT,last_sync_at TEXT,digest TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS restaurant_sync_receipts(device_id TEXT NOT NULL,batch_id TEXT NOT NULL,digest TEXT NOT NULL,result_json TEXT NOT NULL,PRIMARY KEY(device_id,batch_id));`);
  const state=businessId=>db.prepare('SELECT * FROM restaurant_sync_state WHERE business_id=?').get(businessId)||{version:0};
  function assertCloudWrite(user,path,method){
    if(['GET','HEAD'].includes(method)||user.role==='platform_admin'||['/api/logout','/api/me/password'].includes(path))return;
    if(db.prepare("SELECT 1 FROM registered_devices WHERE business_id=? AND kind='primary' AND revoked=0").get(user.business_id))fail(409,'This restaurant uses a primary offline hub. Make business changes through that hub; the cloud console shows synchronized records.');
  }
  async function handle(req,res,url,respond){
    if(!['/api/device-sync/bootstrap','/api/device-sync/upload','/api/device-sync/renew','/api/device-sync/reserve-username'].includes(url.pathname))return false;
    if(req.method!=='POST')fail(405,'Device synchronization requires POST.');
    let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>32*1024*1024)fail(413,'Synchronization exceeds 32 MB. Reduce the batch or contact the application provider.');chunks.push(chunk);}
    const raw=Buffer.concat(chunks),device=devices.authenticateDevice(req.headers,raw,url.pathname);if(device.kind!=='primary')fail(403,'Only the primary restaurant hub can synchronize business records.');
    let body;try{body=JSON.parse(raw);}catch{fail(400,'Invalid synchronization JSON.');}
    let certificate=null;try{certificate=devices.certificate(device);}catch(error){if(error.status!==402)throw error;}
    const license=platform.licenseForBusiness(device.business_id);
    if(url.pathname==='/api/device-sync/reserve-username'){
      if(!license.writeAllowed)fail(402,'An active licence is required to create or rename login accounts.');
      respond(res,200,reserveUsername(db,{username:body.username,userId:body.userId,businessId:device.business_id,deviceId:device.id},fail));return true;
    }
    const accountPatches=pendingAccountAuthority(db,device.business_id,body.accountAuthorities||{});
    const wirePatches=()=>body.usernameProtocol===1?accountPatches:accountPatches.map(patch=>({...patch,values:Object.fromEntries(Object.entries(patch.values).filter(([key])=>key!=='username'))}));
    if(url.pathname==='/api/device-sync/renew'){respond(res,200,{certificate,license,version:state(device.business_id).version});return true;}
    if(url.pathname==='/api/device-sync/bootstrap'){
      const business=db.prepare('SELECT * FROM businesses WHERE id=?').get(device.business_id),licenceRow=db.prepare('SELECT * FROM business_licenses WHERE business_id=?').get(device.business_id);
      const snapshot=exportTenant(db,device.business_id);if(body.usernameProtocol!==1)for(const user of snapshot.tables.users)delete user.username;
      respond(res,200,{certificate,license,business,licenceRow,accountAuthorities:Object.fromEntries(accountPatches.map(row=>[row.userId,row.version])),version:state(device.business_id).version,snapshot});return true;
    }
    const input=body.changes||body.snapshot;
    if(typeof body.batchId!=='string'||!/^[a-f0-9-]{36}$/.test(body.batchId)||!Number.isSafeInteger(body.expectedVersion)||input?.businessId!==device.business_id)fail(400,'Invalid synchronization batch.');
    const digest=snapshotDigest(input),prior=db.prepare('SELECT * FROM restaurant_sync_receipts WHERE device_id=? AND batch_id=?').get(device.id,body.batchId);
    if(prior){if(prior.digest!==digest)fail(409,'This synchronization batch ID was reused for different records.');respond(res,200,{...JSON.parse(prior.result_json),certificate,license,accountPatches:wirePatches()});return true;}
    const current=state(device.business_id);if(body.expectedVersion!==current.version)fail(409,'Cloud synchronization version changed. Preserve the local records and request reconciliation.');
    const result=transaction(db,()=>{
      const snapshot=body.changes?mergeTenantDelta(db,exportTenant(db,device.business_id),body.changes,fail):body.snapshot;
      for(const patch of accountPatches){const user=snapshot.tables.users.find(row=>row.id===patch.userId);if(!user)fail(409,'An updated restaurant account is missing from synchronization.');Object.assign(user,patch.values);}
      applyTenantSnapshot(db,snapshot,{businessId:device.business_id,fail,inTransaction:true});
      const version=current.version+1,at=new Date().toISOString();
      db.prepare('INSERT INTO restaurant_sync_state(business_id,version,last_device_id,last_sync_at,digest) VALUES (?,?,?,?,?) ON CONFLICT(business_id) DO UPDATE SET version=excluded.version,last_device_id=excluded.last_device_id,last_sync_at=excluded.last_sync_at,digest=excluded.digest').run(device.business_id,version,device.id,at,digest);
      const answer={ok:true,version,digest,synchronizedAt:at};db.prepare('INSERT INTO restaurant_sync_receipts VALUES (?,?,?,?)').run(device.id,body.batchId,digest,JSON.stringify(answer));db.prepare('UPDATE registered_devices SET last_seen_at=? WHERE id=?').run(at,device.id);return answer;
    });
    if(Object.keys(body.changes?.tables||{}).length||body.snapshot)onChange(device.business_id);
    respond(res,200,{...result,certificate,license,accountPatches:wirePatches()});return true;
  }
  return {handle,assertCloudWrite,state};
}
