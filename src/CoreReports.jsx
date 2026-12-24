import React, {useState} from 'react';
import {ReportsView} from './AdminViews.jsx';
import GstTaxReport from './GstTaxReport.jsx';
import {RangeControls} from './WorkspaceKit.jsx';
import {today, dateAgo} from './business-data.js';

export default function CoreReports({data, api}) {
  const [tab, setTab] = useState('gst');
  const [range, setRange] = useState(() => [dateAgo(6), today()]);
  const [preset, setPreset] = useState('custom');
  const [from, to] = range;
  return <section className="business-page">
    <div className="admin-heading"><div><h1>Sales &amp; GST reports</h1><p>Your outlet’s billing summary and tax records.</p></div></div>
    <div className="business-tabs" role="tablist" aria-label="Basic reports">
      <button role="tab" aria-selected={tab==='sales'} className={`button ${tab==='sales'?'primary':'secondary'}`} onClick={()=>setTab('sales')}>Sales summary</button>
      <button role="tab" aria-selected={tab==='gst'} className={`button ${tab==='gst'?'primary':'secondary'}`} onClick={()=>setTab('gst')}>GST tracking</button>
    </div>
    <div className="business-filter-bar">
      <RangeControls {...{range, setRange, preset, setPreset}} />
    </div>
    {tab === 'sales'
      ? <ReportsView {...{api, from, to}} outletId={data.outlet.id} />
      : <GstTaxReport {...{data, api, from, to}} outletId={data.outlet.id} />}
  </section>;
}
