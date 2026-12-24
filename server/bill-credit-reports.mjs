import {localCreditsInRange,localCreditShape,creditSnapshot,orderHasLocalCredit} from './bill-history.mjs';

export const CREDIT_REPORT_POLICY='Original paid sales remain on their payment dates. Local full-credit records reduce billed revenue and recorded tax on their issue dates. Credits do not prove a bank refund, do not automatically restore stock, and do not establish eligibility for statutory GST adjustments.';
const fields={Amount:'amount_paise',Taxable:'taxable_paise',Cgst:'cgst_paise',Sgst:'sgst_paise',UnallocatedTax:'unallocated_tax_paise',Tax:'tax_paise',RoundOff:'round_off_paise'};
function creditTotals(rows){return Object.fromEntries([['creditNotes',rows.length],...Object.entries(fields).map(([name,key])=>[`credited${name}Paise`,rows.reduce((sum,row)=>sum+row[key],0)])]);}
function withTaxNet(bucket,rows){
  Object.assign(bucket,creditTotals(rows));
  bucket.netTaxablePaise=(bucket.taxablePaise||0)-bucket.creditedTaxablePaise;
  bucket.netCgstPaise=(bucket.cgstPaise||0)-bucket.creditedCgstPaise;
  bucket.netSgstPaise=(bucket.sgstPaise||0)-bucket.creditedSgstPaise;
  bucket.netUnallocatedTaxPaise=(bucket.unallocatedTaxPaise||0)-bucket.creditedUnallocatedTaxPaise;
  bucket.netTaxPaise=(bucket.taxPaise||0)-bucket.creditedTaxPaise;
  bucket.netRoundOffPaise=(bucket.roundOffPaise||0)-bucket.creditedRoundOffPaise;
  if(bucket.totalCollectedPaise!==undefined)bucket.netBilledPaise=bucket.totalCollectedPaise-bucket.creditedAmountPaise;
  return bucket;
}
function linesForCredit(row){
  return (creditSnapshot(row).items||[]).map(line=>{
    const known=line.taxBreakdownSource==='configured',taxable=known?line.taxablePaise:line.pricePaise*line.quantity-(line.discountPaise||0),cgst=known?line.cgstPaise||0:0,sgst=known?line.sgstPaise||0:0;
    return {name:line.name,quantity:line.quantity,rateBps:line.taxBps||0,cgstBps:known?line.cgstBps||0:0,sgstBps:known?line.sgstBps||0:0,taxBreakdownSource:known?'configured':'legacy-unallocated',taxablePaise:taxable,productRevenuePaise:taxable-(line.packagingTaxablePaise||0),cgstPaise:cgst,sgstPaise:sgst,unallocatedTaxPaise:line.taxPaise-cgst-sgst,taxPaise:line.taxPaise,salesPaise:taxable+line.taxPaise};
  });
}
const rateKey=row=>`${row.cgstBps}:${row.sgstBps}:${row.rateBps}:${row.taxBreakdownSource}`;
export function appendTaxCredits(db,report,outletIds,from,to){
  const rows=localCreditsInRange(db,outletIds,from,to),byDate=date=>rows.filter(row=>row.credit_date===date);
  withTaxNet(report.summary,rows);
  for(const day of report.daily)withTaxNet(day,byDate(day.date));
  const rates=new Map(report.ratewise.map(row=>[rateKey(row),row]));
  for(const row of report.ratewise){row.creditNotes=0;for(const name of Object.keys(fields))row[`credited${name}Paise`]=0;}
  for(const credit of rows){
    const seen=new Set();
    for(const line of linesForCredit(credit)){
      const key=rateKey(line);let rate=rates.get(key);
      if(!rate){rate={cgstBps:line.cgstBps,sgstBps:line.sgstBps,rateBps:line.rateBps,taxBreakdownSource:line.taxBreakdownSource,orders:0,bills:0,taxablePaise:0,cgstPaise:0,sgstPaise:0,unallocatedTaxPaise:0,taxPaise:0,salesPaise:0,creditNotes:0};for(const name of Object.keys(fields))rate[`credited${name}Paise`]=0;rates.set(key,rate);}
      if(!seen.has(key)){rate.creditNotes++;seen.add(key);}
      rate.creditedTaxablePaise+=line.taxablePaise;rate.creditedCgstPaise+=line.cgstPaise;rate.creditedSgstPaise+=line.sgstPaise;rate.creditedUnallocatedTaxPaise+=line.unallocatedTaxPaise;rate.creditedTaxPaise+=line.taxPaise;rate.creditedAmountPaise+=line.salesPaise;
    }
  }
  for(const rate of rates.values()){
    rate.netTaxablePaise=rate.taxablePaise-rate.creditedTaxablePaise;rate.netCgstPaise=rate.cgstPaise-rate.creditedCgstPaise;rate.netSgstPaise=rate.sgstPaise-rate.creditedSgstPaise;rate.netUnallocatedTaxPaise=rate.unallocatedTaxPaise-rate.creditedUnallocatedTaxPaise;rate.netTaxPaise=rate.taxPaise-rate.creditedTaxPaise;rate.netSalesPaise=rate.salesPaise-rate.creditedAmountPaise;
  }
  report.ratewise=[...rates.values()].sort((a,b)=>a.rateBps-b.rateBps||a.cgstBps-b.cgstBps);report.rates=report.ratewise;
  report.credits=rows.map(row=>({...localCreditShape(row),outletName:report.outlets.find(outlet=>outlet.id===row.outlet_id)?.name||''}));
  report.originalBills=report.bills;
  report.bills=[...report.originalBills.map(row=>({...row,entryType:'sale',voided:orderHasLocalCredit(db,row.id)})),...report.credits.map(row=>({id:row.id,orderId:row.orderId,number:row.number,originalOrderNumber:row.orderNumber,outletId:row.outletId,outletName:row.outletName,entryType:'local-credit',paidAt:row.createdAt,issuedAt:row.createdAt,taxMode:row.taxMode,gstin:row.gstin,taxBreakdownSource:row.taxBreakdownSource,reason:row.reason,taxablePaise:-row.taxablePaise,cgstPaise:-row.cgstPaise,sgstPaise:-row.sgstPaise,unallocatedTaxPaise:-row.unallocatedTaxPaise,taxPaise:-row.taxPaise,totalPaise:-row.amountPaise,roundOffPaise:-row.roundOffPaise}))].sort((a,b)=>a.paidAt.localeCompare(b.paidAt)||a.number.localeCompare(b.number));
  report.creditPolicy=CREDIT_REPORT_POLICY;return report;
}
const hourSlot=value=>{const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',hourCycle:'h23'}).format(new Date(value)));return hour>=6&&hour<11?'Breakfast (06–11)':hour>=11&&hour<16?'Lunch (11–16)':hour>=16&&hour<20?'Evening (16–20)':'Dinner (20–06)';};
export function appendAnalyticsCredits(db,report,outletIds,from,to,{includeSimulation=true}={}){
  // Analytics historically includes labeled demo transactions. Match that scope
  // here; the dedicated GST report independently excludes demonstrations.
  const rows=localCreditsInRange(db,outletIds,from,to,{includeSimulation}),totals=creditTotals(rows),summary=report.summary;
  Object.assign(summary,totals,{originalNetSalesPaise:summary.netSalesPaise,netBilledPaise:summary.totalCollectedPaise-totals.creditedAmountPaise,netTaxPaise:summary.taxPaise-totals.creditedTaxPaise});
  const creditedRewards = rows.reduce((sum, row) => sum + (creditSnapshot(row).loyaltyPoints || 0) * 100, 0);
  const creditedSales = totals.creditedTaxablePaise - creditedRewards;
  summary.netSalesPaise -= creditedSales;
  summary.grossProfitPaise -= creditedSales;
  summary.operatingProfitPaise -= creditedSales + totals.creditedRoundOffPaise;
  for(const day of report.daily){const list=rows.filter(row=>row.credit_date===day.date),sum=creditTotals(list);Object.assign(day,sum,{grossSalesPaise:day.salesPaise});day.salesPaise-=sum.creditedAmountPaise;}
  for(const outlet of report.outlets){const totals=creditTotals(rows.filter(row=>row.outlet_id===outlet.id));Object.assign(outlet,totals,{grossSalesPaise:outlet.salesPaise});outlet.salesPaise-=totals.creditedAmountPaise;}
  const channels=new Map(report.channels.map(row=>[row.channel,row]));for(const row of channels.values()){row.grossSalesPaise=row.salesPaise;row.creditedAmountPaise=0;row.creditNotes=0;}
  const items=new Map(report.topItems.map(row=>[row.name,row]));for(const row of items.values()){row.grossRevenuePaise=row.revenuePaise;row.creditedRevenuePaise=0;row.creditedQuantity=0;}
  for(const slot of report.timeSlots){slot.grossSalesPaise=slot.salesPaise;slot.creditedAmountPaise=0;slot.creditNotes=0;}
  const negativeTaxGroups=new Map();
  for(const credit of rows){
    const snapshot=creditSnapshot(credit),channel=snapshot.channel||snapshot.source||'pos';let entry=channels.get(channel);
    if(!entry){entry={channel,salesPaise:0,grossSalesPaise:0,orders:0,creditNotes:0,creditedAmountPaise:0};channels.set(channel,entry);}entry.creditedAmountPaise+=credit.amount_paise;entry.salesPaise-=credit.amount_paise;entry.creditNotes++;
    const slot=report.timeSlots.find(row=>row.slot===hourSlot(credit.created_at));if(slot){slot.creditedAmountPaise+=credit.amount_paise;slot.salesPaise-=credit.amount_paise;slot.creditNotes++;}
    for(const line of linesForCredit(credit)){
      let item=items.get(line.name);if(!item){item={name:line.name,quantity:0,revenuePaise:0,grossRevenuePaise:0,creditedRevenuePaise:0,creditedQuantity:0};items.set(line.name,item);}item.creditedRevenuePaise+=line.productRevenuePaise;item.revenuePaise-=line.productRevenuePaise;item.creditedQuantity+=line.quantity;
      const month=credit.credit_date.slice(0,7),key=`${month}:${line.rateBps}`;let tax=negativeTaxGroups.get(key);if(!tax){tax={month,rateBps:line.rateBps,entryType:'local-credit',taxablePaise:0,taxPaise:0,salesPaise:0};negativeTaxGroups.set(key,tax);}tax.taxablePaise-=line.taxablePaise;tax.taxPaise-=line.taxPaise;tax.salesPaise-=line.salesPaise;if(line.rateBps===0)report.nonTaxablePaise-=line.taxablePaise;
    }
  }
  report.channels=[...channels.values()];report.topItems=[...items.values()].sort((a,b)=>b.revenuePaise-a.revenuePaise);report.tax.push(...negativeTaxGroups.values());report.tax.sort((a,b)=>a.month.localeCompare(b.month)||a.rateBps-b.rateBps);
  const allCredits=localCreditsInRange(db,outletIds,'0000-01-01','9999-12-31',{includeSimulation}),years=new Map(report.yearly.map(row=>[row.year,row]));for(const row of years.values()){row.grossSalesPaise=row.salesPaise;row.creditNotes=0;row.creditedAmountPaise=0;}
  for(const credit of allCredits){const year=Number(credit.credit_date.slice(0,4));let row=years.get(year);if(!row){row={year,salesPaise:0,grossSalesPaise:0,orders:0,creditNotes:0,creditedAmountPaise:0};years.set(year,row);}row.creditedAmountPaise+=credit.amount_paise;row.salesPaise-=credit.amount_paise;row.creditNotes++;}report.yearly=[...years.values()].sort((a,b)=>a.year-b.year);
  report.credits=rows.map(localCreditShape);report.creditPolicy=CREDIT_REPORT_POLICY;return report;
}
