import { canonicalUnit, parseReceipt } from './receipt-parser.mjs';

const normalized=value=>String(value??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const median=values=>{const sorted=[...values].sort((a,b)=>a-b);return sorted.length?sorted[Math.floor(sorted.length/2)]:14;};
const footer=row=>/\b(?:sub\s*-?\s*total|c\.?gst|s\.?gst|i\.?gst|grand\s+total|total\s+(?:products|quantity|qty)|mode\s*:|round\s*-?\s*off)\b/i.test(row.text)||/^\s*(?:grand\s+)?total\s*:?\s*(?:₹|rs\.?|[\d,.-]|$)/i.test(row.text);

function wordsFor(ocr){
  const words=[];
  for(const line of ocr?.lines??[])for(const raw of line.words??[]){
    const box=raw.bbox??raw,x=Number(box.x??box.x0),y=Number(box.y??box.y0),width=Number(box.width??(box.x1-box.x0)),height=Number(box.height??(box.y1-box.y0));
    if(typeof raw.text!=='string'||!raw.text.trim()||![x,y,width,height].every(Number.isFinite)||width<=0||height<=0)continue;
    const confidence=raw.confidence??raw.conf??line.confidence;
    words.push({text:raw.text.trim(),x,y,width,height,centerX:x+width/2,centerY:y+height/2,...(confidence===undefined?{}:{confidence:Number(confidence)})});
    if(words.length>=15000)return words;
  }
  return words;
}

function rowsFor(words){
  const rows=[];
  for(const word of [...words].sort((a,b)=>a.centerY-b.centerY||a.x-b.x)){
    const near=rows.filter(row=>Math.abs(row.centerY-word.centerY)<=Math.max(4,Math.min(word.height,median(row.words.map(w=>w.height)))*0.58)).sort((a,b)=>Math.abs(a.centerY-word.centerY)-Math.abs(b.centerY-word.centerY))[0];
    if(near){near.words.push(word);near.centerY=median(near.words.map(w=>w.centerY));}else rows.push({words:[word],centerY:word.centerY});
  }
  return rows.sort((a,b)=>a.centerY-b.centerY).map(row=>({...row,words:row.words.sort((a,b)=>a.x-b.x),text:row.words.sort((a,b)=>a.x-b.x).map(w=>w.text).join(' '),top:Math.min(...row.words.map(w=>w.y)),bottom:Math.max(...row.words.map(w=>w.y+w.height))}));
}

function tableFor(rows){
  for(let index=0;index<rows.length;index++){
    const row=rows[index],qty=row.words.find(w=>/^(qty|quantity)$/i.test(w.text.replace(/[:.]/g,''))),amount=row.words.find(w=>/^(amount|total)$/i.test(w.text.replace(/[:.]/g,''))),item=row.words.find(w=>/^(item|product|description|name)$/i.test(w.text.replace(/[:.]/g,'')));
    if(!qty||!amount||!item)continue;
    const price=row.words.find(w=>/^(price|rate)$/i.test(w.text.replace(/[:.]/g,''))),serial=row.words.find(w=>/^(s\.?no\.?|sno|sr\.?no\.?)$/i.test(w.text)),margin=Math.max(5,median(row.words.map(w=>w.height))*0.3),firstNumeric=Math.min(qty.x,amount.x,price?.x??Infinity),numeric=[qty,amount,...(price?[price]:[])].sort((a,b)=>a.centerX-b.centerX),position=numeric.indexOf(qty);
    return {index,descStart:serial?serial.x+serial.width+margin:0,descEnd:firstNumeric-margin,qtyBounds:[position===0?firstNumeric-margin:(numeric[position-1].centerX+qty.centerX)/2,position===numeric.length-1?Infinity:(numeric[position+1].centerX+qty.centerX)/2]};
  }
  return null;
}

export function findMissingReceiptQuantityRegions(primary){
  const bill=parseReceipt(primary),words=wordsFor(primary),rows=rowsFor(words),header=tableFor(rows);
  if(!header)return [];
  const after=rows.slice(header.index+1),end=after.findIndex(footer),body=after.slice(0,end<0?undefined:end).map(row=>({...row,description:row.words.filter(w=>w.centerX>=header.descStart&&w.x<header.descEnd).map(w=>w.text).join(' ').replace(/^\s*\d+[.)]?\s+(?=[A-Za-z])/,'').trim()})).filter(row=>/[A-Za-z]/.test(row.description));
  if(body.length!==bill.items.length)return [];
  return body.flatMap((row,index)=>{
    const item=bill.items[index];if(normalized(row.description)!==normalized(item.description)||(item.quantity!==null&&item.unit!==null))return [];
    const tolerance=Math.max(8,median(row.words.map(w=>w.height))*0.8),top=Math.max(row.centerY-tolerance,index?(body[index-1].centerY+row.centerY)/2:rows[header.index].bottom),bottom=Math.min(row.centerY+tolerance,index+1<body.length?(row.centerY+body[index+1].centerY)/2:Infinity);
    return [{itemIndex:index,description:item.description,quantity:item.quantity,unit:item.unit,left:header.qtyBounds[0],right:Math.min(header.qtyBounds[1],Number(primary.width)||Infinity),top,bottom}];
  });
}

function candidateFor(words,region){
  const selected=words.filter(w=>w.centerX>=region.left&&w.centerX<region.right&&w.centerY>=region.top&&w.centerY<region.bottom);
  const candidates=[];
  for(const row of rowsFor(selected)){
    if(row.words.some(w=>w.confidence!==undefined&&(!Number.isFinite(w.confidence)||w.confidence<70)))continue;
    const match=row.words.map(w=>w.text).join(' ').trim().match(/^(\d+(?:\.\d+)?)\s*([A-Za-z]+)\.?$/);
    if(!match)continue;
    const quantity=Number(match[1]),unit=canonicalUnit(match[2]);if(!Number.isFinite(quantity)||quantity<=0||quantity>1000000000||!unit)continue;
    candidates.push({quantity,unit,unitLabel:match[2],words:row.words,confidence:Math.min(...row.words.map(w=>w.confidence??100))});
  }
  if(candidates.length!==1)return null;
  const candidate=candidates[0];if(region.quantity!==null&&region.quantity!==candidate.quantity)return null;if(region.unit!==null&&region.unit!==candidate.unit)return null;
  return candidate;
}

export function recoverReceiptQuantities(primary,secondary){
  const regions=findMissingReceiptQuantityRegions(primary);
  if(!regions.length)return primary;
  const warning='A secondary OCR pass checked missing quantities. Verify recovered values against the original image before receiving.';
  const failed=message=>({...primary,recoveryWarnings:[...(primary.recoveryWarnings??[]),message],quantityRecovery:{attempted:true,engine:secondary?.engine??'secondary OCR',recovered:[]}});
  if(Number(primary.width)&&Number(secondary?.width)&&Number(primary.width)!==Number(secondary.width)||Number(primary.height)&&Number(secondary?.height)&&Number(primary.height)!==Number(secondary.height))return failed('Secondary OCR image coordinates did not match the original; missing quantities still need manual entry.');
  const originalBill=parseReceipt(primary),sourceWords=wordsFor(primary),secondaryWords=wordsFor(secondary),recovered=[];
  let lines=(primary.lines??[]).map(line=>({...line,words:[...(line.words??[])]}));
  for(const region of regions){
    const prior=sourceWords.filter(w=>w.centerX>=region.left&&w.centerX<region.right&&w.centerY>=region.top&&w.centerY<region.bottom),priorText=prior.map(w=>w.text).join(' ');
    // Unknown printed unit text is not a license to substitute another scale.
    const leftovers=priorText.replace(/\b(?:kilograms?|kgs?|grams?|gms?|g|litres?|liters?|ltrs?|lt|ml|l|pieces?|pcs?|units?|nos?|packs?|packets?|pkts?)\b/gi,'').trim();
    if(leftovers&&!/^[\dIOl.\s]+$/.test(leftovers))continue;
    const candidate=candidateFor(secondaryWords,region);if(!candidate)continue;
    const explicitPrimaryUnit=canonicalUnit(priorText.trim());
    if(explicitPrimaryUnit&&explicitPrimaryUnit!==candidate.unit)continue;
    const inRegion=raw=>{const box=raw.bbox??raw,x=Number(box.x??box.x0),y=Number(box.y??box.y0),width=Number(box.width??(box.x1-box.x0)),height=Number(box.height??(box.y1-box.y0));return x+width/2>=region.left&&x+width/2<region.right&&y+height/2>=region.top&&y+height/2<region.bottom;};
    lines=lines.map(line=>({...line,words:line.words.filter(word=>!inRegion(word))}));
    lines.push({text:candidate.words.map(w=>w.text).join(' '),words:candidate.words.map(({text,x,y,width,height,confidence})=>({text,x,y,width,height,...(confidence===undefined?{}:{confidence}),source:'secondary-quantity'}))});
    recovered.push({itemIndex:region.itemIndex,description:region.description,quantity:candidate.quantity,unit:candidate.unit,unitLabel:candidate.unitLabel,confidence:candidate.confidence});
  }
  if(!recovered.length)return failed('Secondary OCR did not find an unambiguous high-confidence quantity and unit; missing fields still need manual entry.');
  const merged={...primary,lines,quantityRecovery:{attempted:true,engine:secondary?.engine??'secondary OCR',recovered},recoveryWarnings:[...(primary.recoveryWarnings??[]),warning]},checked=parseReceipt(merged);
  if(checked.items.length!==originalBill.items.length||originalBill.items.some((item,index)=>normalized(item.description)!==normalized(checked.items[index].description)||(item.quantity!==null&&item.quantity!==checked.items[index].quantity)||(item.unit!==null&&item.unit!==checked.items[index].unit)||(item.lineTotalPaise!==null&&item.lineTotalPaise!==checked.items[index].lineTotalPaise))||recovered.some(item=>checked.items[item.itemIndex].quantity!==item.quantity||checked.items[item.itemIndex].unit!==item.unit))return failed('Secondary OCR could not be aligned safely with the original rows; no quantities were replaced.');
  return merged;
}
