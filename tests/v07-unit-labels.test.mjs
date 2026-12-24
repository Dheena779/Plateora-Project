import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import {createApp} from '../server/app.mjs';
import {parseReceipt,canonicalUnit} from '../server/receipt-parser.mjs';
const appsByPath=new Map();
const IMAGE='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a98sAAAAASUVORK5CYII=';
const rows=[
  {description:'Milk',quantity:3,unit:'litre',unitLabel:'L',unitPricePaise:1000,lineTotalPaise:3000},
  {description:'Juice',quantity:150,unit:'ml',unitLabel:'ml',unitPricePaise:10,lineTotalPaise:1500},
  {description:'Spice',quantity:250,unit:'g',unitLabel:'gm',unitPricePaise:10,lineTotalPaise:2500},
  {description:'Flour',quantity:2,unit:'kg',unitLabel:'kg',unitPricePaise:2000,lineTotalPaise:4000},
];
function ocr(){
  const row=(y,values)=>({words:values.map(([text,x])=>({text,x,y,width:String(text).length*7,height:14}))});
  const lines=[row(10,[['QA Unit Supplies',20]]),row(35,[['Invoice No: UNIT-1',20]]),row(60,[['Date: 01/12/2026',20]]),row(95,[['Item',20],['Qty',250],['Rate',350],['Amount',460]]),
    ...rows.map((line,i)=>row(125+i*30,[[line.description,20],[`${line.quantity}${line.unitLabel}`,250],[(line.unitPricePaise/100).toFixed(2),350],[(line.lineTotalPaise/100).toFixed(2),460]])),row(270,[['Grand Total',330],['110.00',460]])];
  return {text:lines.map(l=>l.words.map(w=>w.text).join(' ')).join('\n'),lines,width:600,height:310,language:'en-US'};
}
const ok=response=>{assert.equal(response.status,200,JSON.stringify(response.body));return response.body;};
async function fixture(t,dbPath=':memory:'){
  const app=createApp({dbPath,receiptOcr:async()=>ocr()});t.after(()=>app.close());
  if(dbPath!==':memory:')appsByPath.set(dbPath,[...(appsByPath.get(dbPath)||[]),app]);let auth={};
  const request=(method,url,body)=>new Promise((resolveResult,reject)=>{
    const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);Object.assign(req,{method,url,headers:{host:'127.0.0.1:4173','content-type':'application/json',...auth},socket:{remoteAddress:'127.0.0.1'}});
    const res={headersSent:false,status:200,headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},writeHead(status,values){this.status=status;this.headersSent=true;for(const[k,v]of Object.entries(values))this.headers[k.toLowerCase()]=v;},end(data){try{resolveResult({status:this.status,body:JSON.parse(String(data)),headers:this.headers});}catch(error){reject(error);}}};app.server.emit('request',req,res);
  });
  const login=await request('POST','/api/login',{email:'owner@plateora.local',password:'Plateora123!'}),session=ok(login);auth={cookie:login.headers['set-cookie'].split(';')[0],'x-csrf-token':session.csrfToken};const outletId=session.outlets[0].id;
  const write=(url,body={})=>request('POST',url,{outletId,commandId:randomUUID(),...body});
  const scan=async()=>ok(await write('/api/purchase-bills/scan',{fileName:'synthetic-units.png',mimeType:'image/png',imageBase64:IMAGE})).draft;
  const body=(items=rows.map(line=>({description:line.description,name:line.description,unit:line.unit,unitLabel:line.unitLabel,quantityMilli:line.quantity*1000,unitCostPaise:line.unitPricePaise,lineTotalPaise:line.lineTotalPaise})))=>({reviewed:true,mode:'inventory',supplierName:'QA Unit Supplies',reference:'UNIT-1',date:'2026-12-01',taxPaise:0,roundOffPaise:0,paidPaise:0,printedTotalPaise:items.reduce((sum,line)=>sum+line.lineTotalPaise,0),items});
  return {app,outletId,request,write,scan,body};
}
async function temporaryDatabase(t){
  const folder=await mkdtemp(join(tmpdir(),'plateora-unit-label-'));
  const path=join(folder,'qa.sqlite');
  t.after(async()=>{for(const app of appsByPath.get(path)||[])await app.close();appsByPath.delete(path);const target=await realpath(folder),parent=await realpath(tmpdir());assert.equal(dirname(target),parent);assert.ok(basename(target).startsWith('plateora-unit-label-'));await rm(target,{recursive:true,force:true});});
  return path;
}

test('parser retains the printed L, ml, gm and kg labels while keeping four canonical stock units',()=>{
  const bill=parseReceipt(ocr());assert.equal(bill.items.length,4);
  assert.deepEqual(bill.items.map(({quantity,unit,unitLabel})=>({quantity,unit,unitLabel})),rows.map(({quantity,unit,unitLabel})=>({quantity,unit,unitLabel})));
  assert.equal(bill.totalPaise,11000);
  assert.equal(canonicalUnit('L'),'litre');assert.equal(canonicalUnit('gm'),'g');
  assert.notEqual(canonicalUnit('L'),canonicalUnit('ml'));assert.notEqual(canonicalUnit('kg'),canonicalUnit('gm'));
});

test('reviewed labels survive receive, command replay, history detail and database reopen without changing stock scales',async t=>{
  const path=await temporaryDatabase(t),f=await fixture(t,path),draft=await f.scan();
  assert.deepEqual(draft.items.map(item=>item.unitLabel),['L','ml','gm','kg']);
  const body={...f.body(),commandId:randomUUID()},first=ok(await f.write(`/api/purchase-bills/${draft.id}/receive`,body));
  assert.deepEqual(first.draft.items.map(item=>item.unitLabel),['L','ml','gm','kg']);
  const replay=ok(await f.write(`/api/purchase-bills/${draft.id}/receive`,body));assert.equal(replay.purchaseOrder.id,first.purchaseOrder.id);
  const inventory=ok(await f.request('GET',`/api/inventory?outletId=${f.outletId}`));
  assert.deepEqual(inventory.materials.map(({name,unit,stockMilli})=>({name,unit,stockMilli})).sort((a,b)=>a.name.localeCompare(b.name)),rows.map(line=>({name:line.description,unit:line.unit,stockMilli:line.quantity*1000})).sort((a,b)=>a.name.localeCompare(b.name)));
  assert.equal(inventory.movements.length,4);assert.equal(inventory.purchaseOrders.length,1);
  await f.app.close();const reopened=await fixture(t,path),list=ok(await reopened.request('GET',`/api/purchase-bills?outletId=${reopened.outletId}`));assert.equal(list.bills.length,1);
  const detail=ok(await reopened.request('GET',`/api/purchase-bills/${draft.id}?outletId=${reopened.outletId}`));assert.deepEqual(detail.draft.items.map(item=>item.unitLabel),['L','ml','gm','kg']);
  assert.deepEqual(detail.draft.items.map(item=>item.unit),['litre','ml','g','kg']);assert.equal(detail.draft.record.totalPaise,11000);
});

test('a printed label cannot claim a different scale from the submitted stock unit',async t=>{
  const f=await fixture(t),draft=await f.scan();
  for(const [unit,unitLabel]of [['litre','ml'],['ml','L'],['kg','gm'],['g','kg'],['litre','unrecognized']]){
    const item={description:'Scale check',name:'Scale check',unit,unitLabel,quantityMilli:5000,unitCostPaise:100,lineTotalPaise:500};
    const response=await f.write(`/api/purchase-bills/${draft.id}/receive`,f.body([item]));assert.equal(response.status,400,`${unit}/${unitLabel}: ${JSON.stringify(response.body)}`);
  }
  const inventory=ok(await f.request('GET',`/api/inventory?outletId=${f.outletId}`));assert.equal(inventory.materials.length,0);assert.equal(inventory.movements.length,0);assert.equal(inventory.purchaseOrders.length,0);
});

test('mapping L to an ml material or kg to a g material never applies an implicit quantity conversion',async t=>{
  const f=await fixture(t),draft=await f.scan();
  for(const [name,stockUnit,billUnit,billLabel]of [['Milk in ml','ml','litre','L'],['Flour in grams','g','kg','kg']]){
    const material=ok(await f.write('/api/inventory/materials',{name,unit:stockUnit,openingMilli:0,minimumMilli:0,unitCostPaise:0})).material;
    const item={description:name,materialId:material.id,unit:billUnit,unitLabel:billLabel,quantityMilli:5000,unitCostPaise:100,lineTotalPaise:500};
    assert.equal((await f.write(`/api/purchase-bills/${draft.id}/receive`,f.body([item]))).status,400);
  }
  const inventory=ok(await f.request('GET',`/api/inventory?outletId=${f.outletId}`));assert.ok(inventory.materials.every(item=>item.stockMilli===0));assert.equal(inventory.movements.length,0);assert.equal(inventory.purchaseOrders.length,0);
});

test('legacy drafts and receive callers without unitLabel remain usable and never lose canonical units',async t=>{
  const f=await fixture(t),draft=await f.scan();
  // Simulate a pre-upgrade serialized OCR draft rather than depending on parser internals.
  const saved=f.app.db.prepare('SELECT parsed_json FROM purchase_bill_drafts WHERE id=?').get(draft.id),parsed=JSON.parse(saved.parsed_json);for(const item of parsed.items)delete item.unitLabel;
  f.app.db.prepare('UPDATE purchase_bill_drafts SET parsed_json=? WHERE id=?').run(JSON.stringify(parsed),draft.id);
  const before=ok(await f.request('GET',`/api/purchase-bills/${draft.id}?outletId=${f.outletId}`)).draft;assert.deepEqual(before.items.map(item=>item.unit),['litre','ml','g','kg']);
  const body=f.body();for(const item of body.items)delete item.unitLabel;
  const received=ok(await f.write(`/api/purchase-bills/${draft.id}/receive`,body));assert.equal(received.purchaseOrder.totalPaise,11000);
  const review=ok(await f.request('GET',`/api/purchase-bills/${draft.id}?outletId=${f.outletId}`)).draft;
  assert.deepEqual(review.items.map(item=>item.unit),['litre','ml','g','kg']);assert.ok(review.items.every(item=>canonicalUnit(item.unitLabel??item.unit)===item.unit));
});
