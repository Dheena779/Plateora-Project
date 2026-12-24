import { randomUUID } from 'node:crypto';
import { transaction } from './database.mjs';
import { standardPlanCode } from './plan-features.mjs';

export function createClientBilling({db, fail, text, platform}) {
  db.exec(`CREATE TABLE IF NOT EXISTS platform_client_documents (
    id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, command_id TEXT NOT NULL UNIQUE,
    business_id TEXT NOT NULL REFERENCES businesses(id), kind TEXT NOT NULL,
    issued_on TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL,
    snapshot_json TEXT NOT NULL
  )`);
  function date(value, label) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        !Number.isFinite(Date.parse(value+'T00:00:00Z')) ||
        new Date(value+'T00:00:00Z').toISOString().slice(0,10) !== value) fail(400, 'Enter a valid '+label+'.');
    return value;
  }
  function amount(value, label) {
    if (!Number.isSafeInteger(value) || value < 0 || value > 1000000000) fail(400, 'Enter a valid '+label+'.');
    return value;
  }
  function shape(row) { return {...JSON.parse(row.snapshot_json), id:row.id, number:row.number, createdAt:row.created_at}; }
  async function handle(req,res,url,auth,bodyFor,respond) {
    if (url.pathname === '/api/client-documents' && req.method === 'GET') {
      if (auth.user.role !== 'owner') fail(403, 'Restaurant owner access is required.');
      return respond(res,200,{documents:db.prepare('SELECT * FROM platform_client_documents WHERE business_id=? ORDER BY created_at DESC,rowid DESC LIMIT 500').all(auth.user.business_id).map(shape)}),true;
    }
    if (url.pathname !== '/api/platform/client-documents') return false;
    if (auth.user.role !== 'platform_admin') fail(403, 'Application owner access is required.');
    if (req.method === 'GET') {
      return respond(res,200,{documents:db.prepare('SELECT * FROM platform_client_documents ORDER BY created_at DESC,rowid DESC LIMIT 500').all().map(shape)}),true;
    }
    if (req.method !== 'POST') fail(405,'Method not allowed.');
    const body=await bodyFor(req), commandId=text(body.commandId,'command ID',120);
    if (!/^[\w-]+$/.test(commandId)) fail(400,'Invalid command ID.');
    const business=db.prepare('SELECT id,name FROM businesses WHERE id=? AND id<>?').get(body.businessId,'__platform__');
    if (!business) fail(404,'Restaurant account not found.');
    const kind=body.kind, purpose=body.purpose;
    const selected=body.plan===undefined ? platform?.licenseForBusiness(business.id) : platform?.planFor(body.plan);
    const plan=selected?.planName||selected?.name||(body.plan===undefined||standardPlanCode(body.plan)?"Standard":null);
    if (!['quotation','invoice'].includes(kind) || !['purchase','renewal','upgrade'].includes(purpose) || !plan) fail(400,'Choose a document type, licence plan and purpose.');
    const issuedOn=date(body.issuedOn,'issue date'), from=date(body.from,'licence start date'), to=date(body.to,'licence end date');
    if (from>to) fail(400,'Licence end must follow the start.');
    const price=amount(body.pricePaise,'licence price'), extras=amount(body.extrasPaise,'additional charges');
    const discount=amount(body.discountPaise,'discount');
    if (discount>price+extras) fail(400,'Discount cannot exceed the subtotal.');
    const taxBps=amount(body.taxBps,'tax rate');
    if(taxBps>10000) fail(400,'Tax cannot exceed 100%.');
    const subtotal=price+extras, taxable=subtotal-discount, tax=Math.round(taxable*taxBps/10000);
    const customerName=text(body.customerName,'customer name',200), address=text(body.address||'','customer address',500,true);
    const description=text(body.description||'','additional charges description',300,true);
    const notes=text(body.notes||'','notes',500,true), customerGstin=text(body.customerGstin||'','customer GSTIN',20,true);
    const sellerName=text(body.sellerName||'Plateora','seller name',200), sellerAddress=text(body.sellerAddress||'','seller address',500,true), sellerPhone=text(body.sellerPhone||'','seller phone',40,true), sellerGstin=text(body.sellerGstin||'','seller GSTIN',20,true);
    const snapshot={sellerName,sellerAddress,sellerPhone,sellerGstin,businessId:business.id,businessName:business.name,kind,purpose,plan,issuedOn,from,to,customerName,address,customerGstin,description,notes,pricePaise:price,extrasPaise:extras,discountPaise:discount,taxBps,taxablePaise:taxable,taxPaise:tax,totalPaise:taxable+tax};
    const result=transaction(db,()=>{
      const previous=db.prepare('SELECT * FROM platform_client_documents WHERE command_id=?').get(commandId);
      if(previous){
        if(JSON.stringify({...JSON.parse(previous.snapshot_json),plan})!==JSON.stringify(snapshot)) fail(409,'This request was already used for a different document.');
        return shape(previous);
      }
      const id=randomUUID(), createdAt=new Date().toISOString();
      const next=db.prepare('SELECT COALESCE(MAX(rowid),0)+1 AS n FROM platform_client_documents').get().n;
      const number=(kind==='invoice'?'INV-':'QUO-')+String(next).padStart(6,'0');
      db.prepare('INSERT INTO platform_client_documents VALUES (?,?,?,?,?,?,?,?,?)').run(id,number,commandId,business.id,kind,issuedOn,createdAt,auth.user.id,JSON.stringify(snapshot));
      db.prepare('INSERT INTO platform_audit(actor_id,business_id,action,created_at) VALUES (?,?,?,?)').run(auth.user.id,business.id,'client.'+kind+'.created',createdAt);
      return {...snapshot,id,number,createdAt};
    });
    return respond(res,200,{document:result}),true;
  }
  return {handle};
}
