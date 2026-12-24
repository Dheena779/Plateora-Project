import RefreshButton from "./RefreshButton.jsx";
import React, {useEffect, useState} from 'react';
import {Receipt, ArrowDownToLine, Printer, AlertCircle, Info, CalendarDays, FileText, Percent} from 'lucide-react';
import {money, downloadCsv, printTable} from './business-data.js';
import {Spinner} from './ui.jsx';
import './gst-service.css';
import useLiveVersion from './useLiveVersion.js';

const n = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const fields = ['taxablePaise','cgstPaise','sgstPaise','unallocatedTaxPaise','taxPaise','collectedPaise','roundOffPaise'];
const dateTime = value => value ? new Date(value).toLocaleString('en-IN', {timeZone:'Asia/Kolkata',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'}) : '—';
const csvText = value => typeof value === 'string' && /^\s*[=+@\-]/.test(value) ? `'${value}` : value;
const safeCsv = (name, headers, rows) => downloadCsv(name,headers,rows.map(row=>row.map(csvText)));
const headers = ['Taxable sales','CGST','SGST','Unallocated historical tax','Total recorded GST','Collected','Round-off'];
const values = (row, keys=fields) => keys.map(key => key === 'collectedPaise' ? n(row.collectedPaise ?? row.totalCollectedPaise ?? row.totalPaise) : n(row[key]));
function Empty({label}) {return <div className="gst-empty"><FileText size={30}/><h3>No {label} in this period</h3><p>Paid, completed restaurant bills will appear here. Open and cancelled orders are excluded.</p></div>;}
function Metric({label,value,note}) {return <div className="gst-metric"><span>{label}</span><strong>{money(value)}</strong><small>{note}</small></div>;}

export default function GstTaxReport({data,api,outletId,from,to}) {
  const liveVersion=useLiveVersion();
  const allowed = data.user.role==='owner' || data.user.permissions?.reports?.read;
  const [record,setRecord]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[version,setVersion]=useState(0),[tab,setTab]=useState('daily');
  useEffect(()=>{
    if(!allowed){setLoading(false);setRecord(null);return;}
    if(!outletId || !from || !to || from>to){setError('Choose an outlet and an ordered date range above.');setLoading(false);setRecord(null);return;}
    let cancelled=false;const controller=new AbortController();setLoading(true);setRecord(null);setError('');
    api(`/api/tax-report?outletId=${encodeURIComponent(outletId)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,{signal:controller.signal})
      .then(value=>{if(!cancelled)setRecord(value);})
      .catch(err=>{if(!cancelled && err.name!=='AbortError')setError(err.message || 'Tax records could not be loaded.');})
      .finally(()=>{if(!cancelled)setLoading(false);});
    return()=>{cancelled=true;controller.abort();};
  },[api,outletId,from,to,allowed,version,liveVersion]);
  const refresh=()=>setVersion(value=>value+1), summary=record?.summary || {}, daily=record?.daily || [], rates=record?.ratewise || record?.rates || [], bills=record?.bills || [];
  const outletName=outletId==='all'?'All authorized outlets':data.outlets?.find(outlet=>String(outlet.id)===String(outletId))?.name || data.outlet.name;
  const title=tab==='daily'?'Daily tax':tab==='rates'?'Tax by rate':'Bill register';
  const rateFields=['taxablePaise','cgstPaise','sgstPaise','unallocatedTaxPaise','taxPaise','salesPaise'];
  const tableHeaders=tab==='bills'?['Bill','Outlet','Paid at (India)','GSTIN','Price mode',...headers]:[tab==='daily'?'Date':'CGST + SGST rate','Paid bills',...(tab==='rates'?[...headers.slice(0,5),'Sales including GST']:headers)];
  const tableRows=tab==='bills'?bills.map(row=>[row.number,row.outletName || outletName,dateTime(row.paidAt),row.gstin || 'Not recorded',row.taxMode || row.priceMode || 'Not recorded',...values(row)]):tab==='daily'?daily.map(row=>[row.date,n(row.orders ?? row.bills),...values(row)]):rates.map(row=>[row.taxBreakdownSource==='legacy-unallocated' || n(row.unallocatedTaxPaise)>0 ? `${n(row.rateBps)/100}% (historical split not recorded)` : `${n(row.cgstBps)/100}% + ${n(row.sgstBps)/100}%`,n(row.orders ?? row.bills),...values(row,rateFields)]);
  const lead=tab==='bills'?5:2;
  function exportReport(){safeCsv(`Plateora-GST-${tab}-${from}-${to}.csv`,tableHeaders.map((value,index)=>index<lead?value:`${value} INR`),tableRows.map(row=>row.map((value,index)=>index<lead?value:n(value)/100)));}
  function printReport(){printTable(`GST tracking · ${title}`,tableHeaders,tableRows.map(row=>row.map((value,index)=>index<lead?value:money(value))),`${outletName} · ${from} to ${to} · Paid dates in Asia/Kolkata. Summary: taxable ${money(summary.taxablePaise)}; CGST ${money(summary.cgstPaise)}; SGST ${money(summary.sgstPaise)}; unallocated historical tax ${money(summary.unallocatedTaxPaise)}; total recorded GST ${money(summary.taxPaise)}; collected ${money(summary.collectedPaise ?? summary.totalCollectedPaise)}; round-off ${money(summary.roundOffPaise)}. Recorded output-tax working report; not GST filing, input-tax credit reconciliation or income-tax filing.`);}
  if(!allowed)return <section className="gst-report gst-state"><AlertCircle size={28}/><h2>GST tracking requires report access</h2><p>Ask the owner to review your report permissions.</p></section>;
  if(loading)return <section className="gst-report gst-state" aria-busy="true"><Spinner label="Building GST records from saved bills…"/></section>;
  if(error)return <section className="gst-report gst-state" role="alert"><AlertCircle size={28}/><h2>GST records could not be loaded</h2><p>{error}</p><button className="button secondary" onClick={refresh}>Try again</button></section>;
  if(!record)return null;
  return <section className="gst-report" aria-label="GST tracking report">
    {n(summary.creditNotes)>0&&<section className="gst-historical-note" aria-label="Local credits"><div><strong>{n(summary.creditNotes)} local credits issued in this period · {money(summary.creditedAmountPaise)}</strong><p>Net recorded tax after credits: {money(summary.netTaxPaise)} · CGST {money(summary.netCgstPaise)} · SGST {money(summary.netSgstPaise)} · Unallocated {money(summary.netUnallocatedTaxPaise)}.</p><p>Original sales remain on their payment dates. Negative register entries use credit issue dates. Refunds are handled separately.</p></div></section>}
    <header className="gst-report-heading"><div><span className="gst-eyebrow"><Receipt size={15}/>Recorded output tax</span><h2>GST tracking</h2><p>{outletName} · {from} — {to} · Asia/Kolkata</p></div><RefreshButton label="Refresh GST report" onClick={refresh} /></header>
    <div className="gst-tax-metrics"><Metric label="Total recorded GST" value={summary.taxPaise} note={`${n(summary.orders ?? summary.bills)} paid, completed bills`}/><Metric label="CGST" value={summary.cgstPaise} note="Saved central-tax component"/><Metric label="SGST" value={summary.sgstPaise} note="Saved state-tax component"/><Metric label="Taxable sales" value={summary.taxablePaise} note="After discounts, excluding GST"/></div>
    <div className="gst-report-note"><Info size={16}/><p>Tax comes from saved bill lines. Inclusive prices are separated into taxable value and GST inside the charged price. Unpaid, cancelled and simulated bills are excluded. Round-off is separate from tax.</p></div>
    {n(summary.unallocatedTaxPaise)>0 && <div className="gst-historical-note" role="note"><AlertCircle size={17}/><p><strong>{money(summary.unallocatedTaxPaise)} historical tax has no recorded CGST/SGST split.</strong> It is included in total recorded GST and shown separately for review. Plateora does not invent the old split or GSTIN.</p></div>}
    {n(record.excludedSimulationBills ?? summary.excludedSimulationBills)>0 && <p className="gst-help">{n(record.excludedSimulationBills ?? summary.excludedSimulationBills)} simulated paid bills excluded from this report.</p>}
    <div className="gst-collected-strip"><span>Collected<strong>{money(summary.collectedPaise ?? summary.totalCollectedPaise)}</strong></span><span>Discounts<strong>{money(summary.discountPaise)}</strong></span><span>Round-off<strong>{money(summary.roundOffPaise)}</strong></span><span>Non-taxable sales<strong>{money(summary.nonTaxablePaise)}</strong></span></div>
    <section className="gst-report-panel"><div className="gst-report-tools"><div className="gst-report-tabs" aria-label="GST report views">{[['daily','Daily tax',CalendarDays],['rates','By tax rate',Percent],['bills','Bill register',FileText]].map(([id,label,Icon])=><button type="button" key={id} className={tab===id?'active':''} aria-pressed={tab===id} onClick={()=>setTab(id)}><Icon size={14}/>{label}</button>)}</div><div className="gst-report-actions"><button className="button secondary" disabled={!tableRows.length} onClick={exportReport}><ArrowDownToLine size={15}/>Export tax CSV</button><button className="button secondary" onClick={printReport}><Printer size={15}/>Print tax report</button></div></div>
      <div className="gst-table-scroll"><table className="gst-table" aria-label={title}><thead><tr>{tableHeaders.map((header,index)=><th key={header} className={index>=lead?'numeric':''}>{header}</th>)}</tr></thead><tbody>{tableRows.map((row,index)=><tr key={tab==='bills'?bills[index].id || index:row[0]}>{row.map((cell,column)=><td key={column} className={column>=lead?'numeric':''}>{column>=lead?money(cell):cell}</td>)}</tr>)}</tbody></table>{!tableRows.length && <Empty label={tab==='bills'?'paid bills':'tax records'}/>}</div>
    </section>
    <p className="gst-working-note">Use this output-tax record for accountant review. It does not calculate input-tax credit, file a GST return, determine income tax, or validate the tax treatment applicable to your restaurant.</p>
  </section>;
}
