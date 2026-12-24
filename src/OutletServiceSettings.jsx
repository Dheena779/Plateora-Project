import RefreshButton from "./RefreshButton.jsx";
import React, {useEffect, useState} from 'react';
import {Receipt, Utensils, AlertCircle, Info} from 'lucide-react';
import './gst-service.css';
import {Modal, money} from './ui.jsx';
import {calculateOutletGst} from '../server/gst-amounts.mjs';
import {hasPlanFeature} from '../server/plan-features.mjs';
import {SERVICE_TEMPLATES} from '../server/service-templates.mjs';

const initial = outlet => ({
  enabled: outlet.taxConfig?.enabled ?? true,
  priceMode: outlet.taxConfig?.priceMode || 'exclusive',
  cgst: String(Number(outlet.taxConfig?.cgstBps ?? 250) / 100),
  sgst: String(Number(outlet.taxConfig?.sgstBps ?? 250) / 100),
  gstin: outlet.taxConfig?.gstin || '',
  serviceWorkflow: outlet.serviceWorkflow || 'both',
  loyaltyEnabled: outlet.loyaltyEnabled ?? false,
  takeawayPackagingEnabled: outlet.takeawayPackagingEnabled ?? true,
  automaticRoundOff: outlet.automaticRoundOff ?? false,
  manualDiscountEnabled: outlet.manualDiscountEnabled ?? true,
  manualRoundOffEnabled: outlet.manualRoundOffEnabled ?? true,
  defaultPackaging: (outlet.takeawayPackagingFeePerItemPaise ?? 1000) / 100,
  deliveryFee: (outlet.deliveryFeePaise ?? 0) / 100,
});
const rateBps = (value, name) => {
  if (!/^(?:\d{1,3})(?:\.\d{1,2})?$/.test(String(value)) || Number(value) > 100) throw new Error(`${name} must be between 0 and 100, with at most two decimal places.`);
  return Math.round(Number(value) * 100);
};

const taxSettings = form => ({
  enabled: form.enabled,
  priceMode: form.priceMode,
  cgstBps: rateBps(form.cgst, 'CGST'),
  sgstBps: rateBps(form.sgst, 'SGST'),
  gstin: form.gstin.trim().toUpperCase(),
});

function GstChangePreview({current, proposed, busy, onClose, onConfirm}) {
  const samplePrice = 4000;
  const format = (settings) => {
    const {taxConfig, automaticRoundOff} = settings;
    const tax = calculateOutletGst(samplePrice, taxConfig);
    const total = automaticRoundOff ? Math.round(tax.totalPaise / 100) * 100 : tax.totalPaise;
    return {...tax, total, roundOff:total - tax.totalPaise, label:!taxConfig.enabled ? 'GST off'
      : taxConfig.priceMode === 'inclusive' ? 'GST included' : 'GST added at billing'};
  };
  const before = format(current), after = format(proposed);
  const rows = [
    ['Pricing mode', before.label, after.label],
    ['Taxable amount', money(before.taxablePaise), money(after.taxablePaise)],
    ['CGST', money(before.cgstPaise), money(after.cgstPaise)],
    ['SGST', money(before.sgstPaise), money(after.sgstPaise)],
  ];
  if (before.roundOff || after.roundOff)
    rows.push(['Round-off', money(before.roundOff), money(after.roundOff)]);
  if (current.taxConfig.gstin !== proposed.taxConfig.gstin)
    rows.push(['GSTIN', current.taxConfig.gstin || '—', proposed.taxConfig.gstin || '—']);

  return <Modal title="Preview GST changes" description="Sample bill for one ₹40 menu item, without fees or discounts."
    onClose={onClose} footer={<>
      <button type="button" className="button secondary" disabled={busy} onClick={onClose}>Back to settings</button>
      <button type="button" className="button primary" disabled={busy} onClick={onConfirm}>
        {busy ? 'Saving…' : 'Confirm and save'}
      </button>
    </>}>
    <div className="gst-table-scroll">
      <table className="gst-table gst-preview-table" aria-label="Current and proposed sample bill">
        <thead><tr><th scope="col">Bill details</th><th scope="col">Current</th><th scope="col">New setting</th></tr></thead>
        <tbody>{rows.map(([label, previous, next]) => <tr key={label}>
          <th scope="row">{label}</th><td>{previous}</td><td>{next}</td>
        </tr>)}</tbody>
        <tfoot><tr><th scope="row">Grand total</th><td>{money(before.total)}</td><td>{money(after.total)}</td></tr></tfoot>
      </table>
    </div>
    <p className="gst-preview-note">Saving applies these settings to new bills. Existing bills keep their saved GST settings.</p>
  </Modal>;
}

export default function OutletServiceSettings({data, api, onRefresh, onNotice}) {
  const [form, setForm] = useState(() => initial(data.outlet)), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState(''), [version, setVersion] = useState(0);
  const [saved, setSaved] = useState(() => initial(data.outlet));
  const [preview, setPreview] = useState(null);
  const rewardsAvailable = hasPlanFeature(data.user, 'loyalty');
  const owner = data.user.role === 'owner';
  useEffect(() => {
    let cancelled = false; const controller = new AbortController();
    setLoading(true); setError(''); setPreview(null);
    api(`/api/outlet-settings?outletId=${encodeURIComponent(data.outlet.id)}`, {signal:controller.signal})
      .then(record => {
        if (cancelled) return;
        const loaded = initial(record.outlet || record.settings || record);
        setForm(loaded);
        setSaved(loaded);
      })
      .catch(err => { if (!cancelled && err.name !== 'AbortError') setError(err.message || 'Settings could not be loaded.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => {cancelled = true; controller.abort();};
  }, [api, data.outlet.id, version]);
  const update = patch => setForm(previous => ({...previous, ...patch}));
  async function persist(body) {
    if (busy || loading || !owner || body.outletId !== data.outlet.id) return;
    setBusy(true);
    try {
      const result = await api('/api/outlet-settings', {method:'PATCH', body});
      const confirmed = initial(result.outlet || result.settings || result);
      setSaved(confirmed);
      setForm(confirmed);
      setPreview(null);
      await onRefresh?.();
      onNotice?.('Service and GST settings saved for new bills.');
    } catch (err) {
      setPreview(null);
      setError(err.message || 'Settings could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  function save(event) {
    event.preventDefault();
    if (busy || loading || !owner || preview) return;
    setError('');
    try {
      const taxConfig = taxSettings(form);
      if (taxConfig.cgstBps + taxConfig.sgstBps > 10000)
        throw new Error('Combined CGST and SGST cannot exceed 100%.');
      if (taxConfig.gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(taxConfig.gstin))
        throw new Error('Enter a GSTIN in the 15-character format, or leave it blank.');
      const body = {
        outletId:data.outlet.id,
        serviceWorkflow:form.serviceWorkflow,
        ...(rewardsAvailable ? {loyaltyEnabled:form.loyaltyEnabled} : {}),
        takeawayPackagingEnabled:form.takeawayPackagingEnabled,
        automaticRoundOff:form.automaticRoundOff,
        manualDiscountEnabled:form.manualDiscountEnabled,
        manualRoundOffEnabled:form.manualRoundOffEnabled,
        takeawayPackagingFeePerItemPaise:Math.round(Number(form.defaultPackaging)*100),
        deliveryFeePaise:Math.round(Number(form.deliveryFee)*100),
        taxConfig,
      };
      const current = taxSettings(saved);
      if (Object.keys(current).some(key => current[key] !== taxConfig[key])) {
        setPreview({current:{taxConfig:current, automaticRoundOff:saved.automaticRoundOff}, proposed:body});
      } else {
        persist(body);
      }
    } catch (err) {
      setError(err.message || 'Settings could not be saved.');
    }
  }
  const disabled = !owner || busy || loading;
  return <section className="admin-panel gst-service" aria-labelledby="gst-service-title" aria-busy={loading}>
    <div className="admin-panel-heading"><h2 id="gst-service-title"><Receipt size={19} />Service & GST</h2><RefreshButton label="Reload service and GST settings" disabled={busy || loading} onClick={() => setVersion(value => value + 1)} /></div>
    <p className="gst-help">Set the service pattern and how prices are taxed at {data.outlet.name}. Each bill keeps its saved settings, so these changes apply to new bills.</p>
    {error && <p className="gst-error" role="alert"><AlertCircle size={16}/>{error}</p>}
    <form onSubmit={save}>
      <fieldset disabled={disabled} className="gst-settings-fields">
        <legend className="admin-sr-only">Service and GST configuration</legend>
        <div className="gst-settings-grid">
          <label>Service workflow<select value={form.serviceWorkflow} onChange={event=>update({serviceWorkflow:event.target.value})}>
            {SERVICE_TEMPLATES.map(template =>
              <option key={template.id} value={template.id}>{template.label}</option>)}
            <option value="counter">Counter pickup for dine-in</option>
          </select><small>{SERVICE_TEMPLATES.find(template => template.id === form.serviceWorkflow)?.description || 'Dine-in uses counter collection. Takeaway includes a collection token.'}</small></label>
          <div className="gst-service-note"><Utensils size={19}/><p>Menu preparation settings decide which items go to the kitchen. Table service prints one customer receipt. Pickup prints a receipt and a separate token.</p></div>
        </div>
        {rewardsAvailable && <label className="gst-check">
          <input type="checkbox" checked={form.loyaltyEnabled} onChange={event=>update({loyaltyEnabled:event.target.checked})}/>
          <span>Enable customer rewards · earn 1 point per ₹25 paid and redeem 1 point for ₹1</span>
        </label>}
        <label className="gst-check">
          <input type="checkbox" aria-label="Enable takeaway packaging fees" checked={form.takeawayPackagingEnabled} onChange={event=>update({takeawayPackagingEnabled:event.target.checked})}/>
          <span>Enable packaging fees for takeaway and delivery</span>
        </label>
        <div className="gst-settings-grid">
          <label>Default packaging per item (₹)<input type="number" min="0" max="10000" step=".01" required disabled={!form.takeawayPackagingEnabled} value={form.defaultPackaging} onChange={event=>update({defaultPackaging:event.target.value})}/><small>Used unless an item has a custom fee.</small></label>
          <label>Delivery fee per order (₹)<input type="number" min="0" max="10000" step=".01" required value={form.deliveryFee} onChange={event=>update({deliveryFee:event.target.value})}/><small>Applied to POS delivery orders. The outlet GST rates apply to this fee when GST is enabled.</small></label>
        </div>
        <label className="gst-check"><input type="checkbox" checked={form.manualDiscountEnabled} onChange={event=>update({manualDiscountEnabled:event.target.checked})}/><span>Show manual discounts in POS</span></label>
        <label className="gst-check"><input type="checkbox" checked={form.manualRoundOffEnabled} onChange={event=>update({manualRoundOffEnabled:event.target.checked})}/><span>Show manual round-off in POS</span></label>
        <label className="gst-check">
          <input type="checkbox" aria-label="Automatically round new bills to the nearest rupee" checked={form.automaticRoundOff} onChange={event=>update({automaticRoundOff:event.target.checked})}/>
          <span>Automatically round new bills to the nearest rupee</span>
        </label>
        <p className="gst-help">For example, ₹178.89 becomes ₹179. The adjustment appears on the bill.</p>
        <label className="gst-check"><input type="checkbox" aria-label="Enable GST on new bills" checked={form.enabled} onChange={event=>update({enabled:event.target.checked})}/><span>Enable GST on new bills</span></label>
        <div className="gst-settings-grid">
          <label>Price tax treatment<select aria-label="Price tax treatment" disabled={!form.enabled} value={form.priceMode} onChange={event=>update({priceMode:event.target.value})}><option value="exclusive">Add GST to item prices</option><option value="inclusive">Item prices include GST</option></select><small>{!form.enabled ? 'New bills have no GST charge while GST is disabled.' : form.priceMode==='inclusive' ? 'The displayed item price already includes tax. GST is extracted inside that amount.' : 'GST is calculated after the item amount and discount, then added to the payable.'}</small></label>
          <label>CGST rate (%)<input aria-label="CGST rate (%)" type="number" min="0" max="100" step="0.01" required disabled={!form.enabled} value={form.cgst} onChange={event=>update({cgst:event.target.value})}/></label>
          <label>SGST rate (%)<input aria-label="SGST rate (%)" type="number" min="0" max="100" step="0.01" required disabled={!form.enabled} value={form.sgst} onChange={event=>update({sgst:event.target.value})}/></label>
          <label className="gst-wide">Restaurant GSTIN<input aria-label="Restaurant GSTIN" disabled={!form.enabled} maxLength={15} autoCapitalize="characters" spellCheck={false} value={form.gstin} placeholder="Optional GST registration number" onChange={event=>update({gstin:event.target.value.toUpperCase()})}/><small>Printed on new bills while GST is enabled.</small></label>
        </div>
      </fieldset>
      <div className="gst-service-footer"><p><Info size={14}/>Use the rates and registration details applicable to your restaurant. This configures local records; GST return filing and income-tax filing are not connected.</p>{owner && <button className="admin-primary" disabled={disabled} type="submit">{busy?'Saving…':loading?'Loading…':'Save service and GST settings'}</button>}</div>
      {!owner && <p className="gst-help">Only the owner can change service and GST settings.</p>}
    </form>
    {preview && <GstChangePreview {...preview} busy={busy}
      onClose={() => { if (!busy) setPreview(null); }} onConfirm={() => persist(preview.proposed)}/>}
  </section>;
}
