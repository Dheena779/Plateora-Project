import {randomUUID} from 'node:crypto';
import {permissionsFor} from './v02-schema.mjs';

const DEFAULT_POLICY=Object.freeze({allowUnpaidEdits:true,allowUnpaidCancellations:true,allowPaidCorrections:false,allowPaidVoids:false});
const policyColumns={allowUnpaidEdits:'allow_unpaid_edits',allowUnpaidCancellations:'allow_unpaid_cancellations',allowPaidCorrections:'allow_paid_corrections',allowPaidVoids:'allow_paid_voids'};
const hasTable=(db,name)=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
const parsed=(value,fallback={})=>{try{return JSON.parse(value||'null')??fallback;}catch{return fallback;}};
export function migrateBillHistory(db){
  db.exec(`CREATE TABLE IF NOT EXISTS outlet_bill_history_policies(
    outlet_id TEXT PRIMARY KEY REFERENCES outlets(id),allow_unpaid_edits INTEGER NOT NULL DEFAULT 1,
    allow_unpaid_cancellations INTEGER NOT NULL DEFAULT 1,allow_paid_corrections INTEGER NOT NULL DEFAULT 0,
    allow_paid_voids INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL,updated_by TEXT NOT NULL REFERENCES users(id));
    CREATE TABLE IF NOT EXISTS bill_history_entries(
      id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),order_id TEXT NOT NULL REFERENCES orders(id),
      kind TEXT NOT NULL,actor_id TEXT NOT NULL,actor_name TEXT NOT NULL,actor_role TEXT NOT NULL,
      reason TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',before_json TEXT NOT NULL DEFAULT '{}',after_json TEXT NOT NULL DEFAULT '{}',created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS bill_history_by_order ON bill_history_entries(outlet_id,order_id,created_at);
    CREATE TABLE IF NOT EXISTS bill_credit_notes(
      id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
      number TEXT NOT NULL,order_number TEXT NOT NULL,created_at TEXT NOT NULL,credit_date TEXT NOT NULL,
      reason TEXT NOT NULL,actor_id TEXT NOT NULL,actor_name TEXT NOT NULL,actor_role TEXT NOT NULL,
      amount_paise INTEGER NOT NULL,taxable_paise INTEGER NOT NULL,tax_paise INTEGER NOT NULL,
      cgst_paise INTEGER NOT NULL,sgst_paise INTEGER NOT NULL,unallocated_tax_paise INTEGER NOT NULL,
      round_off_paise INTEGER NOT NULL,source TEXT NOT NULL,original_snapshot_json TEXT NOT NULL,
      UNIQUE(outlet_id,number));
    CREATE INDEX IF NOT EXISTS bill_credit_issue_period ON bill_credit_notes(outlet_id,credit_date);
    CREATE TRIGGER IF NOT EXISTS bill_history_no_update BEFORE UPDATE ON bill_history_entries BEGIN SELECT RAISE(ABORT,'Bill history is append-only.'); END;
    CREATE TRIGGER IF NOT EXISTS bill_history_no_delete BEFORE DELETE ON bill_history_entries BEGIN SELECT RAISE(ABORT,'Bill history is append-only.'); END;
    CREATE TRIGGER IF NOT EXISTS bill_credit_no_update BEFORE UPDATE ON bill_credit_notes BEGIN SELECT RAISE(ABORT,'Local credit records are immutable.'); END;
    CREATE TRIGGER IF NOT EXISTS bill_credit_no_delete BEFORE DELETE ON bill_credit_notes BEGIN SELECT RAISE(ABORT,'Local credit records are immutable.'); END;`);
}
export function billHistoryPolicy(db,outletId){
  const row=hasTable(db,'outlet_bill_history_policies')?db.prepare('SELECT * FROM outlet_bill_history_policies WHERE outlet_id=?').get(outletId):null;
  return Object.fromEntries(Object.entries(policyColumns).map(([key,column])=>[key,row?!!row[column]:DEFAULT_POLICY[key]]));
}
export function localCreditShape(row){
  if(!row)return null;
  const snapshot=parsed(row.original_snapshot_json);
  return {id:row.id,kind:'local-full-credit',number:row.number,orderId:row.order_id,orderNumber:row.order_number,outletId:row.outlet_id,createdAt:row.created_at,date:row.credit_date,
    reason:row.reason,actor:{id:row.actor_id,name:row.actor_name,role:row.actor_role},amountPaise:row.amount_paise,taxablePaise:row.taxable_paise,taxPaise:row.tax_paise,cgstPaise:row.cgst_paise,sgstPaise:row.sgst_paise,unallocatedTaxPaise:row.unallocated_tax_paise,roundOffPaise:row.round_off_paise,
    source:row.source,taxMode:snapshot.taxMode||'exclusive',gstin:snapshot.taxConfig?.source==='legacy'?'':snapshot.taxConfig?.gstin||'',taxBreakdownSource:snapshot.taxBreakdownSource||'legacy-unallocated',bankRefundPerformed:false,stockRestored:false};
}
export function orderHasLocalCredit(db,orderId){return hasTable(db,'bill_credit_notes')&&!!db.prepare('SELECT 1 FROM bill_credit_notes WHERE order_id=?').get(orderId);}
export function localCreditsInRange(db,outletIds,from,to,{includeSimulation=false}={}){
  const ids=[...outletIds];if(!ids.length||!hasTable(db,'bill_credit_notes'))return [];
  return db.prepare(`SELECT * FROM bill_credit_notes WHERE outlet_id IN (${ids.map(()=>'?').join(',')}) AND credit_date>=? AND credit_date<=? ${includeSimulation?'':"AND source<>'simulation'"} ORDER BY created_at,number`).all(...ids,from,to);
}
export function creditSnapshot(row){return parsed(row.original_snapshot_json);}

export function createBillHistory(ctx,{now=Date.now}={}){
  const {db,fail,text,command,audit,outletFor,findOrder,orderShape}=ctx;
  migrateBillHistory(db);
  const stamp=()=>new Date(now()).toISOString();
  const indiaDay=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
  const actor=user=>({id:user.id,name:user.name,role:user.role});
  const right=(user,module,write=false)=>{if(!(permissionsFor(user)[module]?.[write?'write':'read']))fail(403,`You do not have ${write?'write':'read'} access to ${module}.`);};
  const supervisor=user=>{if(!['owner','manager'].includes(user.role))fail(403,'Only a restaurant owner or authorized manager can change bill history.');right(user,'billing',true);};
  const historyEntry=row=>({id:row.id,kind:row.kind,actor:{id:row.actor_id,name:row.actor_name,role:row.actor_role},reason:row.reason,note:row.note,before:parsed(row.before_json),after:parsed(row.after_json),createdAt:row.created_at});
  function orderFields(order){
    const credit=db.prepare('SELECT * FROM bill_credit_notes WHERE order_id=?').get(order.id),events=db.prepare('SELECT * FROM bill_history_entries WHERE order_id=? ORDER BY created_at,rowid').all(order.id).map(historyEntry);
    return {historyPolicy:billHistoryPolicy(db,order.outlet_id),deletedAt:events.find(event=>event.kind==='unpaid-delete')?.createdAt??null,voided:!!credit,creditNote:localCreditShape(credit),historyEvents:events,corrections:events.filter(event=>event.kind==='paid-correction')};
  }
  function assertMutationAllowed(user,order,path){
    const suffix=path.split('/').filter(Boolean).at(-1),policy=billHistoryPolicy(db,order.outlet_id);
    if(orderHasLocalCredit(db,order.id)&&!['history','corrections'].includes(suffix))fail(409,'This paid bill has a local full-credit record and cannot be changed or collected.');
    if(['cancel','delete'].includes(suffix)&&!policy.allowUnpaidCancellations)fail(403,'Unpaid bill cancellations are disabled by the restaurant owner.');
    if(['items','line-quantity','pack-items','discount','roundoff','history-details','move','merge'].includes(suffix)&&!policy.allowUnpaidEdits)fail(403,'Unpaid bill edits are disabled by the restaurant owner.');
  }
  function validateRevision(order,body){if(!Number.isSafeInteger(body.revision)||body.revision<1)fail(400,'Include the reviewed bill revision.');if(order.revision!==body.revision)fail(409,'This bill changed. Refresh it before changing its history.');}
  function entry(user,order,kind,reason,{note='',before={},after={}}={}){
    const id=randomUUID();db.prepare('INSERT INTO bill_history_entries(id,outlet_id,order_id,kind,actor_id,actor_name,actor_role,reason,note,before_json,after_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id,order.outlet_id,order.id,kind,user.id,user.name,user.role,reason,note,JSON.stringify(before),JSON.stringify(after),stamp());return id;
  }
  function updateDetails(user,order,body,path){
    supervisor(user);
    return command(user,order.outlet_id,`bill.details.${order.id}`,body,()=>{
      assertMutationAllowed(user,order,path);ctx.assertPaymentEditAllowed?.(order.id,path);
      if(order.status!=='open'||order.payment_status!=='unpaid')fail(409,'Only an open unpaid bill can edit customer details or notes.');
      validateRevision(order,body);
      if(Object.keys(body).some(key=>!['outletId','commandId','revision','reason','customerName','notes'].includes(key)))fail(400,'History editing supports customer name and notes only. Add food items through the existing order flow.');
      if(body.customerName===undefined&&body.notes===undefined)fail(400,'Change the customer name or notes.');
      const reason=text(body.reason,'edit reason',500),customerName=body.customerName===undefined?order.customer_name:text(body.customerName,'customer name',80,true),notes=body.notes===undefined?order.notes:text(body.notes,'notes',300,true);
      if(notes!==order.notes&&db.prepare("SELECT 1 FROM kitchen_tickets WHERE order_id=? AND (kitchen_status IN ('preparing','ready') OR started_at IS NOT NULL OR ready_at IS NOT NULL OR served_at IS NOT NULL) LIMIT 1").get(order.id))fail(409,'Kitchen preparation has started. Record a separate correction rather than changing the kitchen note.');
      if(customerName===order.customer_name&&notes===order.notes)fail(400,'No customer details or notes changed.');
      const before={customerName:order.customer_name,notes:order.notes},after={customerName,notes};
      db.prepare('UPDATE orders SET customer_name=?,notes=?,revision=revision+1 WHERE id=?').run(customerName,notes,order.id);entry(user,order,'unpaid-details',reason,{before,after});audit?.(user,order.outlet_id,'bill.details.edited',order.id);
      return {order:orderShape(findOrder(order.id,order.outlet_id))};
    });
  }
  function correctPaid(user,order,body){
    supervisor(user);
    return command(user,order.outlet_id,`bill.correction.${order.id}`,body,()=>{
      if(!billHistoryPolicy(db,order.outlet_id).allowPaidCorrections)fail(403,'Paid bill correction notes are disabled by the restaurant owner.');
      if(order.status!=='closed'||order.payment_status!=='paid')fail(409,'Correction notes apply to a completed paid bill.');
      if(Object.keys(body).some(key=>!['outletId','commandId','reason','note'].includes(key)))fail(400,'Paid corrections are append-only notes and cannot replace original bill values.');
      const reason=text(body.reason,'correction reason',500),note=text(body.note,'correction note',2000);entry(user,order,'paid-correction',reason,{note});audit?.(user,order.outlet_id,'bill.correction.added',order.id);
      return {order:orderShape(findOrder(order.id,order.outlet_id))};
    });
  }
  function voidPaid(user,order,body,path){
    supervisor(user);
    return command(user,order.outlet_id,`bill.void.${order.id}`,body,()=>{
      if(!billHistoryPolicy(db,order.outlet_id).allowPaidVoids)fail(403,'Paid bill local credits are disabled by the restaurant owner.');
      if(order.status!=='closed'||order.payment_status!=='paid')fail(409,'Only a completed paid bill can receive a local full-credit record.');
      if(orderHasLocalCredit(db,order.id))fail(409,'This bill already has its full-credit record.');
      ctx.assertPaymentEditAllowed?.(order.id,path);
      if(Object.keys(body).some(key=>!['outletId','commandId','revision','reason'].includes(key)))fail(400,'A full local credit uses the original bill values; custom amounts and refunds are not accepted.');
      validateRevision(order,body);const reason=text(body.reason,'credit reason',500),snapshot=orderShape(order),createdAt=stamp(),id=randomUUID(),number=`LC-${order.number}`;
      const taxable=order.tax_config_json?order.taxable_paise:order.subtotal_paise-order.discount_paise,cgst=order.tax_breakdown_source==='configured'?order.cgst_paise||0:0,sgst=order.tax_breakdown_source==='configured'?order.sgst_paise||0:0,unallocated=order.tax_paise-cgst-sgst;
      db.prepare('INSERT INTO bill_credit_notes(id,outlet_id,order_id,number,order_number,created_at,credit_date,reason,actor_id,actor_name,actor_role,amount_paise,taxable_paise,tax_paise,cgst_paise,sgst_paise,unallocated_tax_paise,round_off_paise,source,original_snapshot_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,order.outlet_id,order.id,number,order.number,createdAt,indiaDay(createdAt),reason,user.id,user.name,user.role,order.total_paise,taxable,order.tax_paise,cgst,sgst,unallocated,order.round_off_paise||0,order.source,JSON.stringify(snapshot));
      entry(user,order,'paid-local-credit',reason,{after:{creditId:id,creditNumber:number,amountPaise:order.total_paise}});audit?.(user,order.outlet_id,'bill.local_credit.created',order.id);
      return {order:orderShape(findOrder(order.id,order.outlet_id)),creditNote:localCreditShape(db.prepare('SELECT * FROM bill_credit_notes WHERE id=?').get(id)),bankRefundPerformed:false,stockRestored:false};
    });
  }
  async function handle(req,res,url,auth,bodyFor,respond){
    const path=url.pathname,isSettings=path==='/api/bill-history/settings',match=path.match(/^\/api\/orders\/([^/]+)\/(history|history-details|corrections|void)$/);
    if(!isSettings&&!match)return false;
    const method=req.method,user=auth.user,body=method==='GET'?{}:await bodyFor(req),outlet=outletFor(user,method==='GET'?url.searchParams.get('outletId'):body.outletId);
    if(isSettings){
      right(user,'settings',method!=='GET');
      if(method==='GET'){respond(res,200,{outletId:outlet.id,policy:billHistoryPolicy(db,outlet.id)});return true;}
      if(method!=='PATCH')fail(405,'Use GET or PATCH for bill-history settings.');
      if(user.role!=='owner')fail(403,'Only the restaurant owner can change bill-history policies.');
      const input=body.policy;if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!Object.hasOwn(DEFAULT_POLICY,key)))fail(400,'Provide valid bill-history policy switches.');
      for(const value of Object.values(input))if(typeof value!=='boolean')fail(400,'Bill-history policy switches must be true or false.');
      const policy={...billHistoryPolicy(db,outlet.id),...input};
      const result=command(user,outlet.id,'bill.policy',body,()=>{db.prepare('INSERT INTO outlet_bill_history_policies(outlet_id,allow_unpaid_edits,allow_unpaid_cancellations,allow_paid_corrections,allow_paid_voids,updated_at,updated_by) VALUES (?,?,?,?,?,?,?) ON CONFLICT(outlet_id) DO UPDATE SET allow_unpaid_edits=excluded.allow_unpaid_edits,allow_unpaid_cancellations=excluded.allow_unpaid_cancellations,allow_paid_corrections=excluded.allow_paid_corrections,allow_paid_voids=excluded.allow_paid_voids,updated_at=excluded.updated_at,updated_by=excluded.updated_by').run(outlet.id,...Object.keys(policyColumns).map(key=>Number(policy[key])),stamp(),user.id);audit?.(user,outlet.id,'bill.history.policy.updated',outlet.id);return {outletId:outlet.id,policy};});respond(res,200,result);return true;
    }
    right(user,'billing',method!=='GET');const order=findOrder(match[1],outlet.id);
    if(match[2]==='history'&&method==='GET'){respond(res,200,{order:orderShape(order),...orderFields(order)});return true;}
    let result;
    if(match[2]==='history-details'&&method==='PATCH')result=updateDetails(user,order,body,path);
    else if(match[2]==='corrections'&&method==='POST')result=correctPaid(user,order,body);
    else if(match[2]==='void'&&method==='POST')result=voidPaid(user,order,body,path);
    else fail(405,'This bill-history action does not support that method.');
    respond(res,200,result);return true;
  }
  function recordDeletion(user,order,body) {
    validateRevision(order,body);
    const reason=text(body.reason,'deletion reason',500);
    entry(user,order,'unpaid-delete',reason,{before:{status:order.status},after:{status:'cancelled',removedFromOrders:true}});
  }
  function recordLineChange(user, order, line, quantity) {
    const description = quantity ? `${line.name}: ${line.quantity} → ${quantity}` : `${line.name} removed from the bill`;
    entry(user, order, 'unpaid-item-change', description, {
      before: {itemId: line.id, quantity: line.quantity}, after: {itemId: line.id, quantity},
    });
  }
  return {handle,orderFields,assertMutationAllowed,recordDeletion,recordLineChange,policyFor:outletId=>billHistoryPolicy(db,outletId)};
}
