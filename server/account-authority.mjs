export const AUTHORITY_FIELDS=['name','email','username','password_hash','must_change_password','active'];
export function migrateAccountAuthority(db){db.exec(`CREATE TABLE IF NOT EXISTS account_authority(user_id TEXT PRIMARY KEY REFERENCES users(id),business_id TEXT NOT NULL,version INTEGER NOT NULL,values_json TEXT NOT NULL,updated_at TEXT NOT NULL);`);}
export function recordAccountAuthority(db,userId){
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='registered_devices'").get())return;
 const user=db.prepare('SELECT * FROM users WHERE id=?').get(userId);if(!user||!db.prepare("SELECT 1 FROM registered_devices WHERE business_id=? AND kind='primary' AND revoked=0").get(user.business_id))return;
 const values=Object.fromEntries(AUTHORITY_FIELDS.map(key=>[key,user[key]]));db.prepare('INSERT INTO account_authority(user_id,business_id,version,values_json,updated_at) VALUES (?,?,1,?,?) ON CONFLICT(user_id) DO UPDATE SET version=version+1,values_json=excluded.values_json,updated_at=excluded.updated_at').run(userId,user.business_id,JSON.stringify(values),new Date().toISOString());
}
export function pendingAccountAuthority(db,businessId,ack={}){
 if(!ack||typeof ack!=='object'||Array.isArray(ack))throw Object.assign(new Error('Invalid account synchronization acknowledgements.'),{status:400});
 return db.prepare('SELECT * FROM account_authority WHERE business_id=? ORDER BY version,user_id').all(businessId).filter(row=>row.version>(Number.isSafeInteger(ack[row.user_id])?ack[row.user_id]:0)).map(row=>({userId:row.user_id,version:row.version,values:JSON.parse(row.values_json)}));
}
