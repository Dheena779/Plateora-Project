import { createHash, randomUUID } from 'node:crypto';
import { permissionsFor } from './v02-schema.mjs';
import { canonicalUnit } from './receipt-parser.mjs';

const MAX_IMAGE_BYTES=8*1024*1024;
const MAX_PIXELS=20_000_000;
const canonical=value=>Array.isArray(value)?`[${value.map(canonical).join(',')}]`:value&&typeof value==='object'?`{${Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')}}`:JSON.stringify(value);

export function migratePurchaseBills(db) {
  const column=(table,name,type)=>{if(!db.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name===name))db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);};
  column('purchase_orders','bill_date','TEXT');
  column('purchase_orders','round_off_paise','INTEGER NOT NULL DEFAULT 0');
  column('purchase_order_items','line_total_paise','INTEGER');
  column('expenses','round_off_paise','INTEGER NOT NULL DEFAULT 0');
  db.exec(`CREATE TABLE IF NOT EXISTS purchase_bill_drafts(
    id TEXT PRIMARY KEY,outlet_id TEXT NOT NULL REFERENCES outlets(id),user_id TEXT NOT NULL REFERENCES users(id),
    image_hash TEXT NOT NULL,mime_type TEXT NOT NULL,file_name TEXT NOT NULL,image_blob BLOB NOT NULL,
    raw_text TEXT NOT NULL,parsed_json TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'draft',received_mode TEXT,
    received_json TEXT,review_json TEXT,bill_key TEXT,created_at TEXT NOT NULL,received_at TEXT,
    UNIQUE(outlet_id,image_hash));
    CREATE UNIQUE INDEX IF NOT EXISTS receipt_bill_identity ON purchase_bill_drafts(outlet_id,bill_key) WHERE bill_key IS NOT NULL AND status='received';`);
}

export function validateReceiptImage(body,fail) {
  const mime=body.mimeType,encoded=body.imageBase64;
  if(!['image/jpeg','image/png','image/webp'].includes(mime))fail(415,'Choose a JPG, PNG or WEBP image.');
  if(typeof encoded!=='string'||!encoded.length)fail(400,'Provide a base64 receipt image.');
  if(encoded.length>Math.ceil(MAX_IMAGE_BYTES/3)*4)fail(413,'Receipt images must be no larger than 8 MB.');
  if(encoded.length%4!==0)fail(400,'The image must use valid canonical base64.');
  const padding=encoded.endsWith('==')?2:encoded.endsWith('=')?1:0;
  for(let index=0;index<encoded.length-padding;index++){const code=encoded.charCodeAt(index);if(!((code>=65&&code<=90)||(code>=97&&code<=122)||(code>=48&&code<=57)||code===43||code===47))fail(400,'The image must use valid canonical base64.');}
  const buffer=Buffer.from(encoded,'base64');
  if(buffer.length>MAX_IMAGE_BYTES)fail(413,'Receipt images must be no larger than 8 MB.');
  if(!buffer.length||buffer.toString('base64')!==encoded)fail(400,'The image data is invalid.');
  let width=0,height=0;
  if(mime==='image/png') {
    if(buffer.length<33||!buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||buffer.toString('ascii',12,16)!=='IHDR')fail(400,'Image contents do not match PNG.');
    width=buffer.readUInt32BE(16);height=buffer.readUInt32BE(20);
  } else if(mime==='image/jpeg') {
    if(buffer.length<4||buffer[0]!==255||buffer[1]!==216||buffer[2]!==255||buffer.at(-2)!==255||buffer.at(-1)!==217)fail(400,'Image contents do not match JPG.');
    const frames=new Set([192,193,194,195,197,198,199,201,202,203,205,206,207]);
    let offset=2;
    while(offset<buffer.length-1){if(buffer[offset]!==255){offset++;continue;}while(buffer[offset]===255)offset++;const marker=buffer[offset++];if(marker===217||marker===218)break;if(marker===216||marker===1||(marker>=208&&marker<=215))continue;if(offset+2>buffer.length)break;const length=buffer.readUInt16BE(offset);if(length<2||offset+length>buffer.length)break;if(frames.has(marker)&&length>=7){height=buffer.readUInt16BE(offset+3);width=buffer.readUInt16BE(offset+5);break;}offset+=length;}
  } else {
    if(buffer.length<20||buffer.toString('ascii',0,4)!=='RIFF'||buffer.toString('ascii',8,12)!=='WEBP'||buffer.readUInt32LE(4)+8!==buffer.length)fail(400,'Image contents do not match WEBP.');
    let offset=12;
    while(offset+8<=buffer.length){const type=buffer.toString('ascii',offset,offset+4),size=buffer.readUInt32LE(offset+4),start=offset+8;if(start+size>buffer.length)break;
      if(type==='VP8X'&&size>=10){width=buffer.readUIntLE(start+4,3)+1;height=buffer.readUIntLE(start+7,3)+1;break;}
      if(type==='VP8L'&&size>=5&&buffer[start]===47){const packed=buffer.readUInt32LE(start+1);width=(packed&0x3fff)+1;height=((packed>>>14)&0x3fff)+1;break;}
      if(type==='VP8 '&&size>=10&&buffer.subarray(start+3,start+6).equals(Buffer.from([157,1,42]))){width=buffer.readUInt16LE(start+6)&0x3fff;height=buffer.readUInt16LE(start+8)&0x3fff;break;}offset=start+size+(size%2);
    }
  }
  if(!width||!height)fail(400,'The image dimensions could not be read. Choose an undamaged image.');
  if(width*height>MAX_PIXELS)fail(413,'Receipt images must not exceed 20 megapixels.');
  return {buffer,mime,width,height,hash:createHash('sha256').update(buffer).digest('hex')};
}

export function createPurchaseBillRoutes(ctx,d) {
  const {db,fail,text,outletFor,bodyFor,respond,command,audit,receiptOcr}=ctx;
  const pendingOcr=new Map();
  const rights=user=>permissionsFor(user);
  const permitted=(user,module,write=false)=>rights(user)[module]?.[write?'write':'read']===true;
  const mayRead=user=>permitted(user,'purchases')||permitted(user,'expenses')||permitted(user,'purchases',true)||permitted(user,'expenses',true);
  function rowFor(id,outletId){const row=db.prepare('SELECT * FROM purchase_bill_drafts WHERE id=? AND outlet_id=?').get(text(id,'receipt id',160),outletId);if(!row)fail(404,'Receipt not found in this outlet.');return row;}
  function authorizeRow(row,user){const mode=row.received_mode||JSON.parse(row.parsed_json).mode||'inventory',module=mode==='expense'?'expenses':'purchases';if(row.status==='draft'&&row.user_id===user.id&&mayRead(user))return;if(!permitted(user,module)&&!permitted(user,module,true))fail(403,'You do not have access to this receipt.');}
  function recordFor(row){if(!row.received_json)return null;const record=JSON.parse(row.received_json);if(record.purchaseOrderId){const po=db.prepare('SELECT * FROM purchase_orders WHERE id=? AND outlet_id=?').get(record.purchaseOrderId,row.outlet_id);return {...record,purchaseOrder:po?d.purchaseShape(po):null};}if(record.expenseId){const expense=db.prepare('SELECT * FROM expenses WHERE id=? AND outlet_id=?').get(record.expenseId,row.outlet_id);return {...record,expense:expense?d.expenseShape(expense):null};}return record;}
  function draftFor(row){
    const parsed=JSON.parse(row.parsed_json),review=row.review_json?JSON.parse(row.review_json):null,record=recordFor(row);
    const reviewed=review?{supplierName:record?.purchaseOrder?.supplierName??record?.expense?.payee??review.supplierName,reference:review.reference,date:review.date,items:review.items.map(line=>({description:line.description,name:line.name,materialId:line.materialId,unit:line.unit,unitLabel:line.unitLabel??line.unit,quantity:line.quantityMilli/1000,quantityMilli:line.quantityMilli,unitPricePaise:line.unitCostPaise,lineTotalPaise:line.lineTotalPaise,confidence:'high',warnings:[]})),totalPaise:record.totalPaise,taxPaise:review.taxPaise??0,roundOffPaise:review.roundOffPaise??0}:{};
    return {...parsed,...reviewed,id:row.id,fileName:row.file_name,status:row.status,mode:row.received_mode||parsed.mode,rawText:row.raw_text,imageUrl:`/api/purchase-bills/${row.id}/image?outletId=${encodeURIComponent(row.outlet_id)}`,createdAt:row.created_at,receivedAt:row.received_at,record};
  }
  const normalizedUnit=value=>canonicalUnit(value)||value.trim().toLowerCase();
  function authorizedDraft(row,user){const draft=draftFor(row);if(!permitted(user,'inventory')&&!permitted(user,'purchases'))draft.items=(draft.items??[]).map(({materialId,...item})=>item);return draft;}
  function responseFor(row,user){return {draft:authorizedDraft(row,user),materials:permitted(user,'inventory')||permitted(user,'purchases')?d.materials(row.outlet_id):[],suppliers:permitted(user,'purchases')?d.suppliers(row.outlet_id):[]};}
  function scanReplay(user,outletId,body,action='purchase-bill.scan'){const id=text(body.commandId,'commandId',120);if(!/^[\w-]+$/.test(id))fail(400,'commandId has invalid characters.');const hash=createHash('sha256').update(canonical(body)).digest('hex'),prior=db.prepare('SELECT * FROM commands WHERE user_id=? AND outlet_id=? AND action=? AND command_id=?').get(user.id,outletId,action,id);if(prior){if(prior.payload_hash!==hash)fail(409,'This commandId was already used with different data.');const saved=JSON.parse(prior.response_json);const current=rowFor(saved.draft.id,outletId);authorizeRow(current,user);return {...responseFor(current,user),duplicate:true};}return null;}
  async function recognize(image,outletId){
    const key=`${outletId}:${image.hash}`;if(pendingOcr.has(key))return pendingOcr.get(key);
    const task=(async()=>{
      const recognizeReceipt=receiptOcr||(await import('./receipt-ocr.mjs')).recognizeReceipt;
      const ocr=await recognizeReceipt(image.buffer,{mimeType:image.mime});
      if(ocr?.width&&ocr?.height&&ocr.width*ocr.height>MAX_PIXELS)fail(413,'Receipt images must not exceed 20 megapixels.');
      const {parseReceipt}=await import('./receipt-parser.mjs');
      const parsed=await parseReceipt(ocr,d.materials(outletId));
      if(!parsed||!Array.isArray(parsed.items))fail(422,'The receipt could not be interpreted.');
      return {...parsed,mode:parsed.mode==='expense'?'expense':'inventory',rawText:String(parsed.rawText??ocr.text??'').slice(0,1000000),warnings:Array.isArray(parsed.warnings)?parsed.warnings:[]};
    })();pendingOcr.set(key,task);try{return await task;}finally{pendingOcr.delete(key);}
  }
  function normalizedLines(body,outletId){
    if(!Array.isArray(body.items)||!body.items.length||body.items.length>200)fail(400,'Review between 1 and 200 bill lines.');
    return body.items.map((line,index)=>{
      const description=text(line.description??line.name,`line ${index+1} description`,500),unit=normalizedUnit(text(line.unit,'unit',30)),quantity=d.integer(line.quantityMilli,`line ${index+1} quantityMilli`,1),total=d.money(line.lineTotalPaise,`line ${index+1} lineTotalPaise`),cost=Math.round(total*1000/quantity);
      const unitLabel=text(line.unitLabel??line.unit,'bill unit label',30);
      if(normalizedUnit(unitLabel)!==unit)fail(400,`Line ${index+1} bill unit label must match its stock unit; unit conversions require a reviewed quantity.`);
      d.money(cost,'derived unit cost');
      if(/^(?:grand\s*total|sub\s*total|total(?:\s*amount)?|cgst|sgst|igst|tax|round[\s-]*off|net\s*(?:amount|total)|cash|change|balance|amount\s*paid)\s*[:\-]?\s*(?:₹|rs\.?)?\s*[\d.,%]*$/i.test(description))fail(400,`Line ${index+1} is a printed summary, not a purchased item.`);
      if(line.unitCostPaise!==undefined&&line.unitCostPaise!==null){d.money(line.unitCostPaise,'unitCostPaise');if(Math.abs(line.unitCostPaise-cost)>1)fail(400,`Line ${index+1} unit cost does not match its reviewed quantity and line amount.`);}
      if(line.materialId)d.scoped('materials',line.materialId,outletId);
      return {description,name:text(line.name??description.slice(0,150),'material name',150),unit,unitLabel,quantity,total,cost,taxBps:d.integer(line.taxBps??0,'taxBps',0,10000),materialId:line.materialId||null};
    });
  }
  function receive(row,user,outlet,body){
    if(body.reviewed!==true)fail(400,'Confirm that the extracted receipt and quantities have been reviewed.');
    const mode=ctx.enumValue(body.mode,['inventory','expense'],'receipt mode');
    if(mode==='inventory'){d.permission(user,'inventory',true);d.permission(user,'purchases',true);}else d.permission(user,'expenses',true);
    if(row.status==='received')fail(409,'This receipt has already been received. Open the linked record instead of importing it again.');
    const lines=normalizedLines(body,outlet.id),subtotal=lines.reduce((sum,line)=>sum+line.total,0);d.money(subtotal,'bill subtotal');
    const tax=d.money(body.taxPaise??0,'taxPaise'),round=d.integer(body.roundOffPaise??0,'roundOffPaise',-1000,1000),grand=subtotal+tax+round;d.money(grand,'bill total');
    const paid=d.money(body.paidPaise??0,'paidPaise');if(paid>grand)fail(400,'Paid amount exceeds the reviewed bill total.');
    const reason=text(body.reconciliationReason??body.roundOffReason??'','reconciliationReason',1000,true);
    if(round!==0&&!reason)fail(400,'Explain any non-zero round-off adjustment.');
    const parsed=JSON.parse(row.parsed_json),printed=body.printedTotalPaise===undefined?(Number.isSafeInteger(parsed.totalPaise)?parsed.totalPaise:0):d.money(body.printedTotalPaise,'printedTotalPaise');
    if(printed>0&&printed!==grand&&!reason)fail(400,'The reviewed lines do not match the printed bill total. Correct them or explain the reconciliation.');
    const date=d.date(body.date,'purchase date'),reference=text(body.reference??parsed.reference??'','reference',150,true);
    let supplierName=text(body.supplierName??parsed.supplierName,'supplierName',150),supplier=null;
    if(mode==='inventory'&&body.supplierId){supplier=d.scoped('suppliers',body.supplierId,outlet.id);supplierName=supplier.name;}
    const billKey=reference?createHash('sha256').update([supplierName.toLocaleLowerCase('en-IN').replace(/\s+/g,' ').trim(),reference.toLocaleUpperCase('en-IN').replace(/\s+/g,' ').trim(),date].join('\n')).digest('hex'):null;
    if(billKey&&db.prepare("SELECT id FROM purchase_bill_drafts WHERE outlet_id=? AND bill_key=? AND status='received' AND id<>?").get(outlet.id,billKey,row.id))fail(409,'A receipt with this supplier, reference and purchase date has already been received.');
    let record;
    if(mode==='inventory'){
      supplier??=d.findOrCreateSupplier(outlet.id,supplierName);
      const id=randomUUID();
      db.prepare('INSERT INTO purchase_orders(id,outlet_id,supplier_id,reference,due_date,status,subtotal_paise,tax_paise,total_paise,paid_paise,created_at,received_at,bill_date,round_off_paise) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,outlet.id,supplier.id,reference,null,'received',subtotal,tax,grand,paid,d.now(),d.now(),date,round);
      const shares=lines.map((line,index)=>({index,value:Math.floor(tax*line.total/Math.max(1,subtotal)),fraction:tax*line.total/Math.max(1,subtotal)%1}));let remaining=tax-shares.reduce((sum,s)=>sum+s.value,0);if(subtotal===0&&tax>0)fail(400,'A zero-subtotal bill cannot contain tax.');for(const share of [...shares].sort((a,b)=>b.fraction-a.fraction||a.index-b.index))if(remaining>0){share.value++;remaining--;}
      lines.forEach((line,index)=>{
        let material=line.materialId?d.scoped('materials',line.materialId,outlet.id):db.prepare('SELECT * FROM materials WHERE outlet_id=? AND lower(trim(name))=lower(trim(?)) AND active=1 ORDER BY rowid').all(outlet.id,line.name).find(candidate=>normalizedUnit(candidate.unit)===line.unit);
        if(material&&normalizedUnit(material.unit)!==line.unit)fail(400,`Unit ${line.unit} does not match ${material.name}'s stored unit ${material.unit}.`);
        if(!material){const materialId=randomUUID();db.prepare('INSERT INTO materials (id,outlet_id,name,unit,minimum_milli,unit_cost_paise,active) VALUES (?,?,?,?,?,?,?)').run(materialId,outlet.id,line.name,line.unit,0,line.cost,1);material=d.scoped('materials',materialId,outlet.id);}
        db.prepare('INSERT INTO purchase_order_items(id,purchase_order_id,material_id,quantity_milli,unit_cost_paise,tax_bps,total_paise,line_total_paise) VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),id,material.id,line.quantity,line.cost,line.taxBps,line.total+shares[index].value,line.total);
        line.materialId=material.id;
        d.movement(outlet.id,material.id,'purchase',line.quantity,line.total,`Receipt ${reference||row.id}`,null,id);
      });
      record={mode,purchaseOrderId:id,date,totalPaise:grand,printedTotalPaise:printed,reconciliationReason:reason};
    } else {
      const id=randomUUID(),category=text(body.expenseCategory||'Other','expenseCategory',100),description=lines.map(l=>l.description).join('; ').slice(0,500);
      db.prepare('INSERT INTO expenses(id,outlet_id,date,category,description,payee,amount_paise,tax_paise,paid_paise,status,void_reason,created_at,updated_at,round_off_paise) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,outlet.id,date,category,description,supplierName,subtotal,tax,paid,d.payableStatus(paid,grand),null,d.now(),d.now(),round);
      record={mode,expenseId:id,date,totalPaise:grand,printedTotalPaise:printed,reconciliationReason:reason};
    }
    db.prepare("UPDATE purchase_bill_drafts SET status='received',received_mode=?,received_json=?,review_json=?,bill_key=?,received_at=? WHERE id=?").run(mode,JSON.stringify(record),JSON.stringify({...body,supplierName,reference,date,items:lines.map(line=>({description:line.description,name:line.name,materialId:line.materialId,unit:line.unit,unitLabel:line.unitLabel,quantityMilli:line.quantity,unitCostPaise:line.cost,lineTotalPaise:line.total,taxBps:line.taxBps}))}),billKey,d.now(),row.id);
    audit(user,outlet.id,`purchase-bill.received.${mode}`,row.id);
    const saved=rowFor(row.id,outlet.id),resolved=recordFor(saved);return {draft:authorizedDraft(saved,user),record:resolved,...(resolved.purchaseOrder?{purchaseOrder:resolved.purchaseOrder}:{}),...(resolved.expense?{expense:resolved.expense}:{}),duplicate:false};
  }
  async function handle(req,res,url,auth){
    if(!/^\/api\/purchase-bills(?:\/|$)/.test(url.pathname))return false;
    const user=auth.user;if(!mayRead(user))fail(403,'Purchase or expense access is required for receipt imports.');
    const body=req.method==='GET'?{}:await bodyFor(req),outlet=outletFor(user,req.method==='GET'?url.searchParams.get('outletId'):body.outletId);
    const imageMatch=url.pathname.match(/^\/api\/purchase-bills\/([^/]+)\/image$/);
    if(req.method==='GET'&&imageMatch){const row=rowFor(imageMatch[1],outlet.id);authorizeRow(row,user);const buffer=Buffer.from(row.image_blob);res.writeHead(200,{'Content-Type':row.mime_type,'Content-Length':buffer.length,'Cache-Control':'private, no-store','Content-Disposition':'inline','X-Content-Type-Options':'nosniff'});res.end(buffer);return true;}
    if(req.method==='GET'&&url.pathname==='/api/purchase-bills'){const rows=db.prepare('SELECT id,outlet_id,user_id,file_name,parsed_json,status,received_mode,received_json,review_json,created_at,received_at FROM purchase_bill_drafts WHERE outlet_id=? ORDER BY created_at DESC LIMIT 200').all(outlet.id),bills=[];for(const row of rows){try{authorizeRow(row,user);}catch(error){if(error.status===403)continue;throw error;}const draft=draftFor(row);bills.push({id:draft.id,fileName:draft.fileName,supplierName:draft.supplierName,reference:draft.reference,date:draft.date,mode:draft.mode,totalPaise:draft.totalPaise,taxPaise:draft.taxPaise,roundOffPaise:draft.roundOffPaise,status:draft.status,imageUrl:draft.imageUrl,createdAt:draft.createdAt,receivedAt:draft.receivedAt,record:draft.record});}respond(res,200,{bills,drafts:bills});return true;}
    const detail=url.pathname.match(/^\/api\/purchase-bills\/([^/]+)$/);
    if(req.method==='GET'&&detail){const row=rowFor(detail[1],outlet.id);authorizeRow(row,user);respond(res,200,responseFor(row,user));return true;}
    if(req.method==='POST'&&url.pathname==='/api/purchase-bills/scan'){
      if(!permitted(user,'purchases',true)&&!permitted(user,'expenses',true))fail(403,'Purchase or expense write access is required to scan bills.');
      const replay=scanReplay(user,outlet.id,body);if(replay){respond(res,200,replay);return true;}
      const image=validateReceiptImage(body,fail),fileName=text(body.fileName??'receipt','fileName',180);
      let existing=db.prepare('SELECT * FROM purchase_bill_drafts WHERE outlet_id=? AND image_hash=?').get(outlet.id,image.hash);
      if(existing){authorizeRow(existing,user);const response=command(user,outlet.id,'purchase-bill.scan',body,()=>({...responseFor(existing,user),duplicate:true}));respond(res,200,response);return true;}
      let parsed;try{parsed=await recognize(image,outlet.id);}catch(error){if(error.status)throw error;fail(422,'Receipt recognition failed. Try a clearer image or enter the bill manually.');}
      const currentUser=db.prepare('SELECT * FROM users WHERE id=? AND active=1').get(user.id);
      if(!currentUser||!db.prepare('SELECT id FROM sessions WHERE id=? AND expires_at>?').get(auth.session.id,Date.now()))fail(401,'Your session changed during recognition. Sign in and try again.');
      outletFor(currentUser,outlet.id);if(!permitted(currentUser,'purchases',true)&&!permitted(currentUser,'expenses',true))fail(403,'Receipt scanning access changed during recognition.');
      const response=command(currentUser,outlet.id,'purchase-bill.scan',body,()=>{
        existing=db.prepare('SELECT * FROM purchase_bill_drafts WHERE outlet_id=? AND image_hash=?').get(outlet.id,image.hash);if(existing){authorizeRow(existing,user);return {...responseFor(existing,user),duplicate:true};}
        const id=randomUUID();db.prepare('INSERT INTO purchase_bill_drafts(id,outlet_id,user_id,image_hash,mime_type,file_name,image_blob,raw_text,parsed_json,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(id,outlet.id,user.id,image.hash,image.mime,fileName,image.buffer,parsed.rawText,JSON.stringify({...parsed,rawText:undefined}),'draft',d.now());audit(user,outlet.id,'purchase-bill.scanned',id);return {...responseFor(rowFor(id,outlet.id),user),duplicate:false};
      });respond(res,200,response);return true;
    }
    const rereadMatch=url.pathname.match(/^\/api\/purchase-bills\/([^/]+)\/reread$/);
    if(req.method==='POST'&&rereadMatch){
      if(!permitted(user,'purchases',true)&&!permitted(user,'expenses',true))fail(403,'Purchase or expense write access is required to read bills.');
      const action=`purchase-bill.reread.${rereadMatch[1]}`;
      const replay=scanReplay(user,outlet.id,body,action);if(replay){respond(res,200,replay);return true;}
      const row=rowFor(rereadMatch[1],outlet.id);authorizeRow(row,user);
      if(row.status!=='draft')fail(409,'A received bill cannot be read again or imported twice.');
      let parsed;try{parsed=await recognize({buffer:Buffer.from(row.image_blob),mime:row.mime_type,hash:row.image_hash},outlet.id);}catch(error){if(error.status)throw error;fail(422,'The bill could not be read again. The saved draft is unchanged.');}
      const currentUser=db.prepare('SELECT * FROM users WHERE id=? AND active=1').get(user.id);
      if(!currentUser||!db.prepare('SELECT id FROM sessions WHERE id=? AND expires_at>?').get(auth.session.id,Date.now()))fail(401,'Your session changed during recognition. Sign in and try again.');
      outletFor(currentUser,outlet.id);if(!permitted(currentUser,'purchases',true)&&!permitted(currentUser,'expenses',true))fail(403,'Receipt scanning access changed during recognition.');
      const response=command(currentUser,outlet.id,action,body,()=>{
        const latest=rowFor(row.id,outlet.id);authorizeRow(latest,currentUser);
        if(latest.status!=='draft')fail(409,'This bill was received while being read. Its saved record is unchanged.');
        db.prepare('UPDATE purchase_bill_drafts SET raw_text=?,parsed_json=? WHERE id=?').run(parsed.rawText,JSON.stringify({...parsed,rawText:undefined}),row.id);
        audit(currentUser,outlet.id,'purchase-bill.reread',row.id);return responseFor(rowFor(row.id,outlet.id),currentUser);
      });respond(res,200,response);return true;
    }
    const receiveMatch=url.pathname.match(/^\/api\/purchase-bills\/([^/]+)\/receive$/);
    if(req.method==='POST'&&receiveMatch){const row=rowFor(receiveMatch[1],outlet.id);authorizeRow(row,user);const result=command(user,outlet.id,`purchase-bill.receive.${row.id}`,body,()=>receive(row,user,outlet,body));respond(res,200,result);return true;}
    fail(404,'Receipt endpoint not found.');
  }
  return {handle};
}
