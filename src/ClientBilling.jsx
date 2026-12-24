import React, {useEffect, useState} from 'react';
import {Modal, money, requestId} from './ui.jsx';
import './client-billing.css';
import {clientDocumentPlanName} from '../server/plan-features.mjs';

const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
function annualEnd(start) {
  const [year,month,day]=start.split('-').map(Number);
  const end=new Date(Date.UTC(year+1,month-1,Math.min(day,new Date(Date.UTC(year+1,month,0)).getUTCDate())));
  end.setUTCDate(end.getUTCDate()-1);
  return end.toISOString().slice(0,10);
}
const fresh=()=>({businessId:'',kind:'quotation',purpose:'purchase',plan:'Standard',issuedOn:today(),from:today(),to:annualEnd(today()),customerName:'',address:'',customerGstin:'',sellerName:'Plateora',sellerAddress:'',sellerPhone:'',sellerGstin:'',price:'',extras:'0',description:'',discountType:'fixed',discount:'0',tax:'0',notes:'',commandId:requestId()});
const paise=value=>Math.round(Number(value)*100);
function printDocument(doc) {
  const win=window.open('','_blank');
  if(!win) throw new Error('Allow pop-ups to print or save this document as a PDF.');
  const element=(tag, value, parent=win.document.body)=>{const node=win.document.createElement(tag);node.textContent=value;parent.appendChild(node);return node;};
  win.document.title=doc.number+' · Plateora';
  const style=win.document.createElement('style');
  style.textContent='body{font:15px Arial,sans-serif;color:#1e1b4b;max-width:720px;margin:45px auto;padding:0 24px;line-height:1.55}h1{margin-bottom:0}small{color:#555}.row{display:flex;justify-content:space-between;gap:20px;border-bottom:1px solid #ddd;padding:9px 0}.total{font-weight:bold;font-size:20px;border-top:2px solid #1e1b4b}';
  win.document.head.appendChild(style);
  element('h1',doc.sellerName||'Plateora');
  if(doc.sellerAddress)element('p',doc.sellerAddress);
  if(doc.sellerPhone)element('p','Phone '+doc.sellerPhone);
  if(doc.sellerGstin)element('p','GSTIN '+doc.sellerGstin);
  element('p',(doc.kind==='invoice'?'Licence invoice':'Licence quotation')+' · '+doc.number);
  element('p','Issued '+doc.issuedOn+'  |  '+doc.customerName);
  if(doc.address)element('p',doc.address);
  if(doc.customerGstin)element('p','Customer GSTIN '+doc.customerGstin);
  element('p',clientDocumentPlanName(doc.plan)+' · '+doc.purpose+' · '+doc.from+' to '+doc.to);
  function row(label,value,css='row'){const div=element('div','');div.className=css;element('span',label,div);element('span',money(value),div);}
  row('Licence',doc.pricePaise);
  if(doc.extrasPaise)row(doc.description||'Additional charges',doc.extrasPaise);
  if(doc.discountPaise)row('Discount',-doc.discountPaise);
  row('Taxable amount',doc.taxablePaise);
  if(doc.taxPaise)row('Tax ('+doc.taxBps/100+'%)',doc.taxPaise);
  row('Total',doc.totalPaise,'row total');
  if(doc.notes)element('p',doc.notes);
  win.focus();win.print();
}
export default function ClientBilling({api,restaurants,plans=[]}) {
  const [documents,setDocuments]=useState([]),[form,setForm]=useState(null),[selected,setSelected]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function load(){try{const result=await api('/api/platform/client-documents');setDocuments(result.documents);setError('');}catch(e){setError(e.message);}}
  useEffect(()=>{load();},[api]);
  function update(patch){setForm(previous=>({...previous,...patch,commandId:requestId()}));}
  const subtotal=form?paise(form.price)+paise(form.extras):0;
  const discount=form?(form.discountType==='percent'?Math.round(subtotal*Number(form.discount)/100):paise(form.discount)):0;
  const tax=form?Math.round((subtotal-discount)*Number(form.tax)/100):0;
  async function save(event){
    event.preventDefault();if(busy)return;
    if(!Number.isFinite(subtotal)||!Number.isFinite(discount)||!Number.isFinite(tax)||discount<0||discount>subtotal||Number(form.discount)<0||(form.discountType==='percent'&&Number(form.discount)>100)){setError('Enter a valid discount within the subtotal.');return;}
    setBusy(true);setError('');
    try {
      const result=await api('/api/platform/client-documents',{method:'POST',body:{...form,pricePaise:paise(form.price),extrasPaise:paise(form.extras),discountPaise:discount,taxBps:paise(form.tax)}});
      setForm(null);setSelected(result.document);await load();
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <section className="client-billing">
    <header className="client-billing-heading"><div><h2>Client billing</h2><p>Create licence quotations and invoices for restaurant customers.</p></div><button className="button primary" onClick={()=>{setError('');setForm(fresh());}}>Create document</button></header>
    {error&&!form&&<p className="error-message" role="alert">{error}</p>}
    <div className="platform-table-wrap"><table className="data-table"><thead><tr><th>Number</th><th>Customer</th><th>Document</th><th>Plan</th><th>Issued</th><th>Total</th><th>Action</th></tr></thead><tbody>{documents.map(doc=><tr key={doc.id}><td>{doc.number}</td><td>{doc.customerName}</td><td>{doc.kind} · {doc.purpose}</td><td>{clientDocumentPlanName(doc.plan)}</td><td>{doc.issuedOn}</td><td>{money(doc.totalPaise)}</td><td><button className="button secondary" onClick={()=>setSelected(doc)}>View</button></td></tr>)}</tbody></table>{!documents.length&&<p className="platform-empty">No client documents yet.</p>}</div>
    {form&&<Modal title="Create client document" wide onClose={()=>{if(!busy)setForm(null);}} footer={<><button className="button secondary" disabled={busy} onClick={()=>setForm(null)}>Cancel</button><button className="button primary" form="client-document-form" disabled={busy}>{busy?'Saving…':'Create document'}</button></>}>
      <form id="client-document-form" className="client-billing-form" onSubmit={save}>
        <div className="client-billing-grid">
          <label>Seller name<input required maxLength={200} value={form.sellerName} onChange={e=>update({sellerName:e.target.value})}/></label>
          <label>Seller phone<input maxLength={40} value={form.sellerPhone} onChange={e=>update({sellerPhone:e.target.value})}/></label>
          <label>Seller GSTIN<input maxLength={20} value={form.sellerGstin} onChange={e=>update({sellerGstin:e.target.value})}/></label>
          <label>Seller address<input maxLength={500} value={form.sellerAddress} onChange={e=>update({sellerAddress:e.target.value})}/></label>
          <label>Restaurant<select required value={form.businessId} onChange={e=>{const r=restaurants.find(row=>row.id===e.target.value);const plan=plans.find(row=>row.code===r?.license.plan);update({businessId:e.target.value,customerName:r?.name||'',address:r?.outlets?.[0]?.address||'',plan:plan?.code||'Standard',price:plan?String(plan.pricePaise/100):''});}}><option value="">Select restaurant</option>{restaurants.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          <label>Document type<select value={form.kind} onChange={e=>update({kind:e.target.value})}><option value="quotation">Quotation</option><option value="invoice">Invoice</option></select></label>
          <label>Purpose<select value={form.purpose} onChange={e=>update({purpose:e.target.value})}><option value="purchase">New purchase</option><option value="renewal">Renewal</option><option value="upgrade">Upgrade</option></select></label>
          <label>Licence plan<select value={plans.some(plan=>plan.code===form.plan)?form.plan:"Standard"} onChange={event=>{
            const plan=plans.find(row=>row.code===event.target.value);
            update({plan:event.target.value,price:plan?String(plan.pricePaise/100):form.price});
          }}>{!plans.some(plan=>plan.code==="Standard")&&<option value="Standard">Standard (default)</option>}
            {plans.map(plan=><option key={plan.code} value={plan.code}>{plan.name}{plan.active?"":" (inactive)"}</option>)}
          </select></label>
          <label>Customer name<input required maxLength={200} value={form.customerName} onChange={e=>update({customerName:e.target.value})}/></label>
          <label>Customer GSTIN<input maxLength={20} value={form.customerGstin} onChange={e=>update({customerGstin:e.target.value})}/></label>
          <label className="client-billing-wide">Customer address<input maxLength={500} value={form.address} onChange={e=>update({address:e.target.value})}/></label>
          <label>Issue date<input type="date" required value={form.issuedOn} onChange={e=>update({issuedOn:e.target.value})}/></label>
          <label>Licence starts<input type="date" required value={form.from} onChange={e=>update({from:e.target.value,to:e.target.value?annualEnd(e.target.value):''})}/></label>
          <label>Licence ends<input type="date" required min={form.from} value={form.to} onChange={e=>update({to:e.target.value})}/></label>
          <label>Licence price (₹)<input type="number" required min="0" max="10000000" step=".01" value={form.price} onChange={e=>update({price:e.target.value})}/></label>
          <label>Additional charges (₹)<input type="number" required min="0" max="10000000" step=".01" value={form.extras} onChange={e=>update({extras:e.target.value})}/></label>
          <label>Additional charges description<input maxLength={300} value={form.description} onChange={e=>update({description:e.target.value})}/></label>
          <label>Discount type<select value={form.discountType} onChange={e=>update({discountType:e.target.value,discount:'0'})}><option value="fixed">₹ Less</option><option value="percent">% Off</option></select></label>
          <label>Discount value<input type="number" required min="0" step=".01" value={form.discount} onChange={e=>update({discount:e.target.value})}/></label>
          <label>Tax rate (%)<input type="number" required min="0" max="100" step=".01" value={form.tax} onChange={e=>update({tax:e.target.value})}/></label>
          <label className="client-billing-wide">Notes<input maxLength={500} value={form.notes} onChange={e=>update({notes:e.target.value})}/></label>
        </div>
        <div className="client-billing-total"><span>Subtotal {money(subtotal)}</span><span>Discount −{money(discount)}</span><span>Tax {money(tax)}</span><strong>Total {money(subtotal-discount+tax)}</strong></div>
        {error&&<p className="error-message" role="alert">{error}</p>}
      </form>
    </Modal>}
    {selected&&<Modal title={selected.kind==='invoice'?'Licence invoice':'Licence quotation'} onClose={()=>setSelected(null)} footer={<><button className="button secondary" onClick={()=>setSelected(null)}>Close</button><button className="button primary" onClick={()=>{try{printDocument(selected);}catch(e){setError(e.message);setSelected(null);}}}>Print or save PDF</button></>}>
      <div className="client-document"><h3>{selected.sellerName||'Plateora'} · {selected.number}</h3>{selected.sellerAddress&&<p>{selected.sellerAddress}</p>}{selected.sellerPhone&&<p>Phone {selected.sellerPhone}</p>}{selected.sellerGstin&&<p>GSTIN {selected.sellerGstin}</p>}<p>{selected.customerName} · {selected.issuedOn}</p><p>{clientDocumentPlanName(selected.plan)} · {selected.purpose} · {selected.from} to {selected.to}</p><div><span>Licence</span><strong>{money(selected.pricePaise)}</strong></div>{selected.extrasPaise>0&&<div><span>{selected.description||'Additional charges'}</span><strong>{money(selected.extrasPaise)}</strong></div>}{selected.discountPaise>0&&<div><span>Discount</span><strong>−{money(selected.discountPaise)}</strong></div>}<div><span>Tax ({selected.taxBps/100}%)</span><strong>{money(selected.taxPaise)}</strong></div><div><strong>Total</strong><strong>{money(selected.totalPaise)}</strong></div>{selected.notes&&<p>{selected.notes}</p>}</div>
    </Modal>}
  </section>;
}
