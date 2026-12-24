import {createHash} from 'node:crypto';
import {transaction} from './database.mjs';
import {usernameValue,contactEmail,generatedUsername,assertUsernameAvailable} from './usernames.mjs';
import {recordAccountAuthority} from './account-authority.mjs';
import {COOKING_TABLES} from './cooking-batches.mjs';

export const SNAPSHOT_TABLES=['restaurant_profiles','users','outlets','user_outlets','restaurant_tables','menu_items','materials','suppliers','employees','shifts','orders','order_items','kitchen_tickets','kitchen_ticket_items','order_payments','order_actor_snapshots','merged_order_snapshots','recipes','stock_movements',...COOKING_TABLES,'purchase_orders','purchase_order_items','invoices','invoice_items','invoice_payments','expenses','expense_bill_types','attendance','leaves','attendance_schedules','attendance_corrections','attendance_holidays','attendance_locations','attendance_terminal_links','attendance_punches','outlet_announcements','tasks','task_projects','task_details','task_members','task_events','task_templates','task_schedules','cash_sessions','cash_movements','cash_receipts','service_labels','order_service_details','reservations','delivery_orders','catalog_publications','purchase_bill_drafts','employee_logins','employee_login_history','staff_activity_events','outlet_payment_settings','outlet_bill_history_policies','bill_history_entries','bill_credit_notes','subscriptions','commands'];
const children={order_items:['order_id','orders'],order_payments:['order_id','orders'],order_actor_snapshots:['order_id','orders'],merged_order_snapshots:['source_order_id','orders'],kitchen_ticket_items:['ticket_id','kitchen_tickets'],purchase_order_items:['purchase_order_id','purchase_orders'],invoice_items:['invoice_id','invoices'],invoice_payments:['invoice_id','invoices'],recipes:['menu_item_id','menu_items']};
const encode=value=>value instanceof Uint8Array?{$blob:Buffer.from(value).toString('base64')}:value;
const decode=value=>value&&typeof value==='object'&&Object.keys(value).length===1&&typeof value.$blob==='string'?Buffer.from(value.$blob,'base64'):value;
const normalized=row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,encode(value)]));
const canonical=row=>JSON.stringify(Object.entries(normalized(row)).sort(([a],[b])=>a.localeCompare(b)));
const has=(db,table)=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
const optionalTables = [...COOKING_TABLES, 'expense_bill_types', 'attendance_schedules', 'attendance_corrections', 'attendance_holidays', 'attendance_locations', 'attendance_terminal_links', 'attendance_punches', 'outlet_announcements'];
const mutableDeletes=new Set(['user_outlets','employee_logins','recipes','task_members','attendance_holidays']);
export function snapshotDigest(snapshot){return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');}
export function exportTenant(db,businessId){
  const result={version:1,businessId,tables:{}};
  const outlets=db.prepare('SELECT * FROM outlets WHERE business_id=? ORDER BY id').all(businessId),ids=new Set(outlets.map(row=>row.id));
  for(const table of SNAPSHOT_TABLES){
    if(!has(db,table))continue;
    let rows;
    if(table==='restaurant_profiles')rows=db.prepare('SELECT * FROM restaurant_profiles WHERE business_id=?').all(businessId);
    else if(table==='users')rows=db.prepare("SELECT * FROM users WHERE business_id=? AND role<>'platform_admin' ORDER BY id").all(businessId);
    else if(table==='outlets')rows=outlets;
    else if(table==='user_outlets'){const users=new Set(result.tables.users.map(row=>row.id));rows=db.prepare('SELECT * FROM user_outlets').all().filter(row=>users.has(row.user_id)&&ids.has(row.outlet_id));}
    else if(children[table]){const [key,parent]=children[table],parents=new Set((result.tables[parent]||[]).map(row=>row.id));rows=db.prepare(`SELECT * FROM ${table}`).all().filter(row=>parents.has(row[key]));}
    else rows=db.prepare(`SELECT * FROM ${table}`).all().filter(row=>ids.has(row.outlet_id));
    if(rows.length || !optionalTables.includes(table)) result.tables[table]=rows.map(normalized).sort((a,b)=>canonical(a).localeCompare(canonical(b)));
  }
  return result;
}
export function applyTenantSnapshot(db,snapshot,{businessId,inTransaction=false,fail=(status,message)=>{throw Object.assign(new Error(message),{status});}}={}){
  if(!snapshot||snapshot.version!==1||snapshot.businessId!==businessId||!snapshot.tables||typeof snapshot.tables!=='object'||Array.isArray(snapshot.tables))fail(400,'Invalid restaurant synchronization snapshot.');
  if(Object.keys(snapshot.tables).some(table=>!SNAPSHOT_TABLES.includes(table)))fail(400,'Synchronization contains an unauthorized table.');
  // Older hubs omit this optional ledger. Treat absence as empty so the normal no-erasure check still applies.
  snapshot={...snapshot,tables:{...snapshot.tables}};
  for(const table of optionalTables)if(!Object.hasOwn(snapshot.tables,table))snapshot.tables[table]=[];
  if (Array.isArray(snapshot.tables.materials) && db.prepare("PRAGMA table_info(materials)").all().some(column => column.name === "tracking_mode")) {
    const previousMode = db.prepare("SELECT tracking_mode FROM materials WHERE id=? AND outlet_id=?");
    snapshot.tables.materials = snapshot.tables.materials.map(row =>
      row && typeof row.id === "string" && typeof row.outlet_id === "string" && !Object.hasOwn(row, "tracking_mode")
        ? { ...row, tracking_mode: previousMode.get(row.id, row.outlet_id)?.tracking_mode ?? "automatic" }
        : row,
    );
  }
  for (const [table, column, defaultValue] of [["leaves", "leave_type", "other"], ["leaves", "portion", "full"], ["leaves", "units", null], ["leaves", "reviewed_at", null], ["menu_items", "production_cost_paise", null], ["menu_items", "photo_jpeg", null], ["menu_items", "photo_hash", null], ["menu_items", "tags_json", "[]"], ["menu_items", "cuisines_json", "[]"], ["menu_items", "custom_filters_json", "{}"], ["menu_items", "removed_at", null], ["menu_items", "offer_json", "null"], ["menu_items", "extras_json", "[]"], ["order_items", "extras_json", "[]"], ["order_items", "offer_unit_paise", 0], ["orders", "customer_phone", ""], ["orders", "loyalty_points", 0], ["orders", "collection_disabled", 0], ["orders", "prepaid_service", 0], ["outlets", "loyalty_enabled", 0], ["outlets", "service_workflow", "both"], ["outlets", "floor_areas_json", '["Main floor"]'], ["orders", "delivery_fee_paise", 0], ["orders", "packaging_default_paise", 1000], ["orders", "standard_pricing", 0], ["outlets", "default_packaging_paise", 1000], ["outlets", "delivery_fee_paise", 0], ["outlets", "manual_discount_enabled", 1], ["outlets", "manual_round_off_enabled", 1], ["outlets", "menu_filters_json", "{}"], ["order_items", "estimated_unit_cost_paise", null]]) {
    if (!Array.isArray(snapshot.tables[table]) || !db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name=?").get(table, column)) continue;
    const previous = db.prepare("SELECT " + column + " FROM " + table + " WHERE id=?");
    snapshot.tables[table] = snapshot.tables[table].map(row =>
      row && typeof row.id === "string" && !Object.hasOwn(row, column)
        ? { ...row, [column]: previous.get(row.id)?.[column] ?? defaultValue }
        : row,
    );
  }
  const legacyUsernameIds=[],incomingUsernames=new Set();
  if(Array.isArray(snapshot.tables.users)){
    snapshot={...snapshot,tables:{...snapshot.tables,users:snapshot.tables.users.map(row=>({...row}))}};
    const used=new Set([...db.prepare('SELECT username FROM users').all(),...db.prepare('SELECT username FROM username_reservations').all(),...snapshot.tables.users].map(row=>String(row.username||'').toLowerCase()).filter(Boolean));
    for(const row of snapshot.tables.users)if(!Object.hasOwn(row,'username')){
      const prior=db.prepare('SELECT username FROM users WHERE id=? AND business_id=?').get(row.id,businessId);
      row.username=prior?.username||generatedUsername(db,row.email,row.id,used);legacyUsernameIds.push(row.id);
    }
  }
  for(const table of SNAPSHOT_TABLES)if(has(db,table)&&!Array.isArray(snapshot.tables[table]))fail(400,`Synchronization is missing ${table}.`);
  const own=exportTenant(db,businessId),outlets=new Set(snapshot.tables.outlets.map(row=>row.id)),users=new Set(snapshot.tables.users.map(row=>row.id));
  if(!outlets.size||!users.size)fail(400,'A restaurant snapshot must contain its outlets and users.');
  const shapes=new Map();
  for(const table of SNAPSHOT_TABLES){
    if(!has(db,table))continue;const info=db.prepare(`PRAGMA table_info(${table})`).all(),columns=info.map(row=>row.name),keys=info.filter(row=>row.pk).sort((a,b)=>a.pk-b.pk).map(row=>row.name);
    if(!keys.length)fail(400,`Synchronization requires a stable key for ${table}.`);
    const rows=snapshot.tables[table];if(rows.length>100000)fail(413,'Restaurant synchronization batch is too large.');
    const foreignKeys=db.prepare(`PRAGMA foreign_key_list(${table})`).all();
    const seen=new Set();
    for(const row of rows){
      if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==columns.length||columns.some(key=>!Object.hasOwn(row,key)))fail(400,`Incompatible ${table} schema. Update the server and restaurant hub together.`);
      const identity=JSON.stringify(keys.map(key=>row[key]));if(seen.has(identity))fail(400,'Duplicate synchronization row.');seen.add(identity);
      if(table==='restaurant_profiles'){if(row.business_id!==businessId)fail(403,'Restaurant profile belongs to another business.');}
      else if(table==='users'){if(row.business_id!==businessId||!['owner','manager','cashier','waiter','chef','staff'].includes(row.role))fail(403,'Synchronization cannot introduce another restaurant or platform account.');if(usernameValue(row.username,fail)!==row.username||contactEmail(row.email,fail)!==row.email)fail(400,'Synchronized account fields are invalid.');if(incomingUsernames.has(row.username))fail(409,'Synchronization contains duplicate usernames.');incomingUsernames.add(row.username);assertUsernameAvailable(db,row.username,row.id,fail);}
      else if(table==='outlets'){if(row.business_id!==businessId)fail(403,'Outlet belongs to another restaurant.');}
      else if(table==='user_outlets'){if(!users.has(row.user_id)||!outlets.has(row.outlet_id))fail(403,'User outlet assignment is outside this restaurant.');}
      else if(children[table]){const [key,parent]=children[table];if(!snapshot.tables[parent].some(parentRow=>parentRow.id===row[key]))fail(403,'Child row belongs to another restaurant.');if(table==='merged_order_snapshots'&&!snapshot.tables.orders.some(order=>order.id===row.target_order_id))fail(403,'Merged bill belongs to another restaurant.');}
      else if(!outlets.has(row.outlet_id))fail(403,'Record belongs to another restaurant.');
      if(Object.hasOwn(row,'business_id')&&row.business_id!==businessId)fail(403,'Record tenant identity does not match.');
      for(const foreign of foreignKeys){if(row[foreign.from]==null)continue;if(SNAPSHOT_TABLES.includes(foreign.table)&&!snapshot.tables[foreign.table]?.some(parent=>parent[foreign.to]===row[foreign.from]))fail(403,`A ${table} reference is outside this restaurant snapshot.`);}
      const prior=db.prepare(`SELECT * FROM ${table} WHERE ${keys.map(key=>key+'=?').join(' AND ')}`).get(...keys.map(key=>decode(row[key])));
      if(prior&&!(own.tables[table]??[]).some(candidate=>keys.every(key=>candidate[key]===row[key])))fail(403,'Synchronization row collides with another restaurant.');
      if(prior&&table==='users'&&prior.business_id!==businessId)fail(403,'User belongs to another restaurant.');
      if(prior&&table==='cash_sessions'&&prior.closed_at&&canonical(prior)!==canonical(row))fail(409,'A closed cash reconciliation cannot be overwritten.');
      if(prior&&table==='orders'&&prior.payment_status==='paid')for(const key of ['number','outlet_id','status','order_type','source','subtotal_paise','packaging_fee_per_item_paise','packaging_uses_menu','delivery_fee_paise','discount_paise','customer_phone','loyalty_points','tax_paise','total_paise','paid_at','payment_status','payment_method','tax_config_json','round_off_paise','taxable_paise','base_subtotal_paise','cgst_paise','sgst_paise','unallocated_tax_paise'])if(prior[key]!==row[key])fail(409,'A paid invoice cannot be overwritten by synchronization.');
      if(prior&&['commands','stock_movements','cooking_batches','cooking_allocations','cooking_wastage','order_payments','bill_credit_notes','bill_history_entries','task_events','cash_movements','cash_receipts','employee_login_history','staff_activity_events','outlet_announcements'].includes(table)&&canonical(prior)!==canonical(row))fail(409,'Append-only business history cannot be overwritten by synchronization.');
      if(prior&&table==='order_items'&&db.prepare("SELECT 1 FROM orders WHERE id=? AND payment_status='paid'").get(prior.order_id)&&canonical(prior)!==canonical(row))fail(409,'Paid invoice lines cannot be overwritten.');
    }
    for(const prior of own.tables[table]??[])if(!rows.some(row=>keys.every(key=>row[key]===prior[key]))&&!mutableDeletes.has(table))fail(409,`Synchronization cannot erase ${table} history.`);
    shapes.set(table,{columns,keys});
  }
  const apply=()=>{
    db.exec('PRAGMA defer_foreign_keys=ON');
    for(const table of [...SNAPSHOT_TABLES].reverse())if(mutableDeletes.has(table)&&shapes.has(table)){const {keys}=shapes.get(table);for(const row of own.tables[table] ?? [])if(!snapshot.tables[table].some(candidate=>keys.every(key=>candidate[key]===row[key])))db.prepare(`DELETE FROM ${table} WHERE ${keys.map(key=>key+'=?').join(' AND ')}`).run(...keys.map(key=>decode(row[key])));}
    for(const table of SNAPSHOT_TABLES){if(!shapes.has(table))continue;const {columns,keys}=shapes.get(table);for(const encoded of snapshot.tables[table]){const row=Object.fromEntries(columns.map(key=>[key,decode(encoded[key])]));const prior=db.prepare(`SELECT * FROM ${table} WHERE ${keys.map(key=>key+'=?').join(' AND ')}`).get(...keys.map(key=>row[key]));if(prior&&canonical(prior)===canonical(row))continue;if(prior)db.prepare(`UPDATE ${table} SET ${columns.filter(key=>!keys.includes(key)).map(key=>key+'=?').join(',')} WHERE ${keys.map(key=>key+'=?').join(' AND ')}`).run(...columns.filter(key=>!keys.includes(key)).map(key=>row[key]),...keys.map(key=>row[key]));else db.prepare(`INSERT INTO ${table}(${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`).run(...columns.map(key=>row[key]));}}
    if(db.prepare('PRAGMA foreign_key_check').all().length)fail(409,'Synchronized records contain invalid references.');for(const id of legacyUsernameIds)recordAccountAuthority(db,id);return {ok:true,digest:snapshotDigest(snapshot)};
  };
  return inTransaction?apply():transaction(db,apply);
}
export function tenantDelta(db,base,current){
  const changes={version:1,businessId:current.businessId,tables:{}};
  for(const table of SNAPSHOT_TABLES){if(!has(db,table))continue;const keys=db.prepare(`PRAGMA table_info(${table})`).all().filter(row=>row.pk).sort((a,b)=>a.pk-b.pk).map(row=>row.name),identity=row=>JSON.stringify(keys.map(key=>row[key]));const before=new Map((base.tables[table]||[]).map(row=>[identity(row),row])),after=new Map((current.tables[table]||[]).map(row=>[identity(row),row]));const upserts=[...after].filter(([id,row])=>!before.has(id)||canonical(before.get(id))!==canonical(row)).map(([,row])=>row),deletes=[...before].filter(([id])=>!after.has(id)).map(([,row])=>Object.fromEntries(keys.map(key=>[key,row[key]])));if(upserts.length||deletes.length)changes.tables[table]={upserts,deletes};}
  return changes;
}
export function mergeTenantDelta(db,current,changes,fail){
  if(changes?.version!==1||changes.businessId!==current.businessId||!changes.tables||typeof changes.tables!=='object')fail(400,'Invalid restaurant change batch.');
  const result=structuredClone(current);
  for(const [table,operations] of Object.entries(changes.tables)){
    if(!SNAPSHOT_TABLES.includes(table)||!has(db,table)||!Array.isArray(operations?.upserts)||!Array.isArray(operations?.deletes))fail(400,'Invalid synchronized table changes.');
    const keys=db.prepare(`PRAGMA table_info(${table})`).all().filter(row=>row.pk).sort((a,b)=>a.pk-b.pk).map(row=>row.name),identity=row=>JSON.stringify(keys.map(key=>row[key])),rows=new Map((result.tables[table]??[]).map(row=>[identity(row),row]));
    for(const row of operations.deletes){if(!mutableDeletes.has(table)||Object.keys(row).some(key=>!keys.includes(key)))fail(409,'Business history cannot be deleted by synchronization.');rows.delete(identity(row));}
    for(const row of operations.upserts)rows.set(identity(row),row);
    result.tables[table]=[...rows.values()].sort((a,b)=>canonical(a).localeCompare(canonical(b)));
  }
  return result;
}
