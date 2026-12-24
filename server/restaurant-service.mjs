import {appendTaxCredits} from './bill-credit-reports.mjs';
import {splitTax} from './gst-amounts.mjs';
export {splitTax} from './gst-amounts.mjs';
import { SERVICE_WORKFLOWS } from './service-templates.mjs';
const DEFAULT_TAX = Object.freeze({enabled:true,priceMode:'exclusive',cgstBps:250,sgstBps:250,gstin:'',rateSource:'item'});
function readTaxConfig(outlet) {
  try { return {...DEFAULT_TAX,...JSON.parse(outlet?.tax_config_json || '{}')}; }
  catch { return {...DEFAULT_TAX}; }
}
export function taxConfigFor(outlet) { return {...readTaxConfig(outlet),rateSource:'outlet'}; }
export function orderTaxConfig(order) { return {...readTaxConfig(order),source:order?.tax_breakdown_source==='configured'?'configured':'legacy'}; }
export const DEFAULT_TAKEAWAY_PACKAGING_PAISE = 1000;
export function outletServiceShape(outlet) {
  return {
    taxConfig: taxConfigFor(outlet),
    takeawayFulfillment: outlet.takeaway_fulfillment || 'kitchen',
    takeawayPackagingEnabled: Boolean(outlet.takeaway_packaging_enabled),
    takeawayPackagingFeePerItemPaise: outlet.default_packaging_paise ?? DEFAULT_TAKEAWAY_PACKAGING_PAISE,
    deliveryFeePaise: outlet.delivery_fee_paise ?? 0,
    manualDiscountEnabled: outlet.manual_discount_enabled !== 0,
    manualRoundOffEnabled: outlet.manual_round_off_enabled !== 0,
    automaticRoundOff: Boolean(outlet.automatic_round_off),
    serviceWorkflow: outlet.service_workflow || 'both',
    loyaltyEnabled: Boolean(outlet.loyalty_enabled),
  };
}

export function orderLinePackagingRate(order, line) {
  if (line.takeaway_addon) return line.packaging_rate_paise ?? 0;
  if (!['takeaway','delivery'].includes(order.order_type)) return 0;
  return line.packaging_rate_paise ?? order.packaging_fee_per_item_paise;
}
export function taxableForOrder(order) { return order.tax_config_json ? order.taxable_paise : order.subtotal_paise-order.discount_paise; }
export function lineTaxable(line) { return line.service_snapshot ? line.taxable_paise : line.price_paise*line.quantity-line.discount_paise; }
export function lineTaxSnapshot(config,item) {
  const itemRate=Number(item.tax_bps || 0);
  const cgstBps=!config.enabled?0:config.rateSource==='outlet'?config.cgstBps:Math.floor(itemRate/2);
  const sgstBps=!config.enabled?0:config.rateSource==='outlet'?config.sgstBps:itemRate-cgstBps;
  return {taxMode:config.priceMode,cgstBps,sgstBps,taxBps:cgstBps+sgstBps};
}
export function migrateRestaurantService(db) {
  const column=(table,name,sql)=>{if(!db.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name===name))db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${sql}`);};
  column('outlets','takeaway_packaging_enabled','INTEGER NOT NULL DEFAULT 1');
  column('outlets','automatic_round_off','INTEGER NOT NULL DEFAULT 0');
  column('outlets','default_packaging_paise','INTEGER NOT NULL DEFAULT 1000');
  column('outlets','delivery_fee_paise','INTEGER NOT NULL DEFAULT 0');
  column('outlets','manual_discount_enabled','INTEGER NOT NULL DEFAULT 1');
  column('outlets','manual_round_off_enabled','INTEGER NOT NULL DEFAULT 1');
  column('outlets','service_workflow',"TEXT NOT NULL DEFAULT 'both'");
  column('outlets','loyalty_enabled','INTEGER NOT NULL DEFAULT 0');
  column('orders','customer_phone',"TEXT NOT NULL DEFAULT ''");
  column('orders','loyalty_points','INTEGER NOT NULL DEFAULT 0');
  column('orders','collection_disabled','INTEGER NOT NULL DEFAULT 0');
  column('orders','prepaid_service','INTEGER NOT NULL DEFAULT 0');
  column('orders','service_workflow',"TEXT NOT NULL DEFAULT 'both'");
  db.exec("CREATE INDEX IF NOT EXISTS orders_customer_history ON orders(outlet_id, customer_phone, status) WHERE customer_phone <> ''");
  db.exec("CREATE INDEX IF NOT EXISTS order_customer_phone ON orders(outlet_id,customer_phone) WHERE customer_phone<>''");
  column('orders','delivery_fee_paise','INTEGER NOT NULL DEFAULT 0');
  column('orders','packaging_default_paise','INTEGER NOT NULL DEFAULT 1000');
  column('orders','standard_pricing','INTEGER NOT NULL DEFAULT 0');
  column('menu_items','photo_jpeg','BLOB');
  column('menu_items','photo_hash','TEXT');
  column('menu_items','offer_json',"TEXT NOT NULL DEFAULT 'null'");
  column('order_items','offer_unit_paise','INTEGER NOT NULL DEFAULT 0');
  column('menu_items','takeaway_packaging_fee_paise','INTEGER');
  column('orders','packaging_uses_menu','INTEGER NOT NULL DEFAULT 0');
  column('order_items','packaging_rate_paise','INTEGER');
  column('outlets','tax_config_json',"TEXT NOT NULL DEFAULT ''");
  column('outlets','takeaway_fulfillment',"TEXT NOT NULL DEFAULT 'kitchen'");
  column('menu_items','extras_json',"TEXT NOT NULL DEFAULT '[]'");
  column('order_items','extras_json',"TEXT NOT NULL DEFAULT '[]'");
  column('menu_items','preparation_mode',"TEXT NOT NULL DEFAULT 'kitchen'");
  column('orders','packaging_fee_per_item_paise','INTEGER NOT NULL DEFAULT 0');
  column('orders','tax_config_json',"TEXT NOT NULL DEFAULT ''");
  column('orders','cgst_paise','INTEGER NOT NULL DEFAULT 0');
  column('orders','sgst_paise','INTEGER NOT NULL DEFAULT 0');
  column('orders','taxable_paise','INTEGER NOT NULL DEFAULT 0');
  column('orders','base_subtotal_paise','INTEGER NOT NULL DEFAULT 0');
  column('orders','tax_breakdown_source',"TEXT NOT NULL DEFAULT 'legacy-unallocated'");
  column('orders','unallocated_tax_paise','INTEGER NOT NULL DEFAULT 0');
  column('orders','collected_at','TEXT');
  column('orders','collected_by_json','TEXT');
  column('order_items','preparation_mode',"TEXT NOT NULL DEFAULT 'kitchen'");
  column('order_items','tax_mode',"TEXT NOT NULL DEFAULT 'exclusive'");
  column('order_items','cgst_bps','INTEGER NOT NULL DEFAULT 0');
  column('order_items','sgst_bps','INTEGER NOT NULL DEFAULT 0');
  column('order_items','cgst_paise','INTEGER NOT NULL DEFAULT 0');
  column('order_items','sgst_paise','INTEGER NOT NULL DEFAULT 0');
  column('order_items','packaging_taxable_paise','INTEGER NOT NULL DEFAULT 0');
  column('order_items','taxable_paise','INTEGER NOT NULL DEFAULT 0');
  column('order_items','base_subtotal_paise','INTEGER NOT NULL DEFAULT 0');
  column('order_items','takeaway_addon','INTEGER NOT NULL DEFAULT 0');
  column('order_items','service_snapshot','INTEGER NOT NULL DEFAULT 0');
  column('order_items','tax_breakdown_source',"TEXT NOT NULL DEFAULT 'legacy-unallocated'");
  column('order_items','unallocated_tax_paise','INTEGER NOT NULL DEFAULT 0');
  db.exec(`UPDATE order_items SET cgst_bps=0,sgst_bps=0,cgst_paise=0,sgst_paise=0,unallocated_tax_paise=tax_paise,taxable_paise=price_paise*quantity-discount_paise,base_subtotal_paise=price_paise*quantity,service_snapshot=1 WHERE service_snapshot=0`);
  const legacy=JSON.stringify({...DEFAULT_TAX,source:'legacy'});
  db.prepare("UPDATE orders SET tax_config_json=?,taxable_paise=subtotal_paise-discount_paise,base_subtotal_paise=subtotal_paise,cgst_paise=0,sgst_paise=0,unallocated_tax_paise=tax_paise WHERE tax_config_json=''").run(legacy);
}
export function createRestaurantService(ctx,d) {
  const {db,fail,text,enumValue,transaction,audit,allowedOutlets,outletFor,localDate}=ctx;
  function validateConfig(input,current) {
    if(!input || typeof input!=='object' || Array.isArray(input))fail(400,'Provide restaurant GST settings.');
    const value={...current,...input};
    if(typeof value.enabled!=='boolean')fail(400,'GST enabled must be true or false.');
    value.priceMode=enumValue(value.priceMode,['inclusive','exclusive'],'price mode');
    value.rateSource = 'outlet';
    value.cgstBps=d.integer(value.cgstBps,'CGST rate',0,10000);value.sgstBps=d.integer(value.sgstBps,'SGST rate',0,10000);
    if(value.cgstBps+value.sgstBps>10000)fail(400,'Combined GST rate must not exceed 100%.');
    value.gstin=text(value.gstin || '','GSTIN',15,true).trim().toUpperCase();
    if(value.gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value.gstin))fail(400,'GSTIN must use the 15-character GSTIN format.');
    return Object.fromEntries(Object.keys(DEFAULT_TAX).map(key=>[key,value[key]]));
  }
  function report(user,params) {
    const from=d.date(params.get('from')||localDate(Date.now()),'from'),to=d.date(params.get('to')||localDate(Date.now()),'to');
    if(from>to || Date.parse(to)-Date.parse(from)>731*86400000)fail(400,'Choose an ordered date range of at most two years.');
    const outlets=params.get('outletId')==='all'?allowedOutlets(user):[outletFor(user,params.get('outletId'))],ids=new Set(outlets.map(o=>o.id));
    const scopedPaid=db.prepare("SELECT * FROM orders WHERE payment_status='paid' AND status='closed' ORDER BY paid_at,number").all().filter(o=>ids.has(o.outlet_id)&&localDate(o.paid_at)>=from&&localDate(o.paid_at)<=to),paid=scopedPaid.filter(o=>o.source!=='simulation');
    const empty=()=>({orders:0,bills:0,grossSalesPaise:0,discountPaise:0,taxablePaise:0,cgstPaise:0,sgstPaise:0,unallocatedTaxPaise:0,taxPaise:0,totalCollectedPaise:0,collectedPaise:0,roundOffPaise:0,nonTaxablePaise:0});
    const summary=empty(),daily=[];const days=new Map(),rates=new Map(),bills=[];
    for(let day=Date.parse(from+'T00:00:00Z');day<=Date.parse(to+'T00:00:00Z');day+=86400000){const value={date:new Date(day).toISOString().slice(0,10),...empty()};daily.push(value);days.set(value.date,value);}
    for(const order of paid){
      const config=orderTaxConfig(order),lines=db.prepare('SELECT * FROM order_items WHERE order_id=?').all(order.id),taxable=taxableForOrder(order);
      const allocated=order.tax_breakdown_source==='configured',cgst=allocated?order.cgst_paise:0,sgst=allocated?order.sgst_paise:0,unallocated=order.tax_paise-cgst-sgst;
      const row={id:order.id,number:order.number,outletId:order.outlet_id,outletName:outlets.find(o=>o.id===order.outlet_id)?.name || '',paidAt:order.paid_at,gstin:allocated?config.gstin:'',taxMode:config.priceMode,taxBreakdownSource:allocated?'configured':'legacy-unallocated',taxablePaise:taxable,cgstPaise:cgst,sgstPaise:sgst,unallocatedTaxPaise:unallocated,taxPaise:order.tax_paise,totalPaise:order.total_paise,roundOffPaise:order.round_off_paise||0};bills.push(row);
      const chargeLines = [...lines];
      if (order.delivery_fee_paise) {
        const cgstBps = config.enabled ? config.cgstBps : 0, sgstBps = config.enabled ? config.sgstBps : 0;
        const fee = splitTax(order.delivery_fee_paise, 0, cgstBps, sgstBps, config.priceMode);
        chargeLines.push({ tax_breakdown_source:"configured", service_snapshot:1, cgst_bps:cgstBps, sgst_bps:sgstBps,
          tax_bps:cgstBps+sgstBps, taxable_paise:fee.taxablePaise, tax_paise:fee.taxPaise, cgst_paise:fee.cgstPaise, sgst_paise:fee.sgstPaise });
      }
      let nonTaxable=0;const seenRates=new Set();
      for(const line of chargeLines){const known=line.tax_breakdown_source==='configured',cgstBps=known?line.cgst_bps:0,sgstBps=known?line.sgst_bps:0,key=`${cgstBps}:${sgstBps}:${line.tax_bps}:${known}`,entry=rates.get(key)||{cgstBps,sgstBps,rateBps:line.tax_bps,taxBreakdownSource:known?'configured':'legacy-unallocated',orders:0,bills:0,taxablePaise:0,cgstPaise:0,sgstPaise:0,unallocatedTaxPaise:0,taxPaise:0,salesPaise:0};const base=lineTaxable(line),cg=known?line.cgst_paise:0,sg=known?line.sgst_paise:0;entry.taxablePaise+=base;entry.cgstPaise+=cg;entry.sgstPaise+=sg;entry.unallocatedTaxPaise+=line.tax_paise-cg-sg;entry.taxPaise+=line.tax_paise;entry.salesPaise+=base+line.tax_paise;if(!seenRates.has(key)){entry.orders++;entry.bills++;seenRates.add(key);}rates.set(key,entry);if(!line.tax_bps)nonTaxable+=base;}
      const packagingFee = lines.reduce((sum, line) => sum + line.quantity * orderLinePackagingRate(order, line), 0);
      for(const bucket of [summary,days.get(localDate(order.paid_at))]){bucket.orders++;bucket.bills++;bucket.grossSalesPaise+=order.subtotal_paise+packagingFee+order.delivery_fee_paise;bucket.discountPaise+=order.discount_paise;bucket.taxablePaise+=taxable;bucket.cgstPaise+=cgst;bucket.sgstPaise+=sgst;bucket.unallocatedTaxPaise+=unallocated;bucket.taxPaise+=order.tax_paise;bucket.totalCollectedPaise+=order.total_paise;bucket.collectedPaise+=order.total_paise;bucket.roundOffPaise+=order.round_off_paise||0;bucket.nonTaxablePaise+=nonTaxable;}
    }
    const ratewise=[...rates.values()].sort((a,b)=>a.rateBps-b.rateBps||a.cgstBps-b.cgstBps);
    return appendTaxCredits(db,{period:{from,to},outlets:outlets.map(({id,name})=>({id,name})),summary,daily,ratewise,rates:ratewise,bills,excludedSimulationBills:scopedPaid.length-paid.length},ids,from,to);
  }
  function handle({method,path,body,user,outlet,params}) {
    if(path==='/api/tax-report'&&method==='GET')return report(user,params);
    if(path==='/api/outlet-settings'&&method==='GET')return {outletId:outlet.id,...outletServiceShape(outlet)};
    if(path==='/api/outlet-settings'&&method==='PATCH')return transaction(db,()=>{
      if(user.role!=='owner')fail(403,'Only the owner can change restaurant GST and service settings.');
      const config=body.taxConfig===undefined?taxConfigFor(outlet):validateConfig(body.taxConfig,taxConfigFor(outlet));
      const mode=enumValue(body.takeawayFulfillment??outlet.takeaway_fulfillment??'kitchen',['kitchen','counter'],'takeaway fulfillment');
      for (const field of ['takeawayPackagingEnabled', 'automaticRoundOff', 'manualDiscountEnabled', 'manualRoundOffEnabled', 'loyaltyEnabled']) {
        if (body[field] !== undefined && typeof body[field] !== 'boolean') fail(400, `${field} must be a boolean.`);
      }
      const packaging = Number(body.takeawayPackagingEnabled ?? Boolean(outlet.takeaway_packaging_enabled));
      const rounding = Number(body.automaticRoundOff ?? Boolean(outlet.automatic_round_off));
      function fee(value, fallback) {
        if (value === undefined) return fallback;
        if (!Number.isSafeInteger(value) || value < 0 || value > 1000000) fail(400,'Service fees must be between ₹0 and ₹10,000.');
        return value;
      }
      const updated = { ...outlet, tax_config_json:JSON.stringify(config), takeaway_fulfillment:mode,
        takeaway_packaging_enabled:packaging, automatic_round_off:rounding,
        default_packaging_paise:fee(body.takeawayPackagingFeePerItemPaise,outlet.default_packaging_paise),
        delivery_fee_paise:fee(body.deliveryFeePaise,outlet.delivery_fee_paise),
        manual_discount_enabled:Number(body.manualDiscountEnabled ?? Boolean(outlet.manual_discount_enabled)),
        service_workflow:enumValue(body.serviceWorkflow??outlet.service_workflow,SERVICE_WORKFLOWS,'service workflow'),
        loyalty_enabled:Number(body.loyaltyEnabled??Boolean(outlet.loyalty_enabled)),
        manual_round_off_enabled:Number(body.manualRoundOffEnabled ?? Boolean(outlet.manual_round_off_enabled)),
      };
      db.prepare('UPDATE outlets SET tax_config_json=?,takeaway_fulfillment=?,takeaway_packaging_enabled=?,automatic_round_off=?,default_packaging_paise=?,delivery_fee_paise=?,manual_discount_enabled=?,manual_round_off_enabled=?,service_workflow=?,loyalty_enabled=? WHERE id=?')
        .run(updated.tax_config_json, mode, packaging, rounding, updated.default_packaging_paise, updated.delivery_fee_paise, updated.manual_discount_enabled, updated.manual_round_off_enabled, updated.service_workflow, updated.loyalty_enabled, outlet.id);
      audit(user,outlet.id,'outlet.settings_updated',outlet.id);
      return {outletId:outlet.id,...outletServiceShape(updated)};
    });
    return undefined;
  }
  return {handle,report};
}
