import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdtemp,realpath,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join,dirname,basename} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';

// Run after npm run build; requires locally installed Chrome or MALAR_CHROME.
// Only a guarded temporary database is mutated. No normal app profile is used.
const project=resolve(process.env.MALAR_ROOT||resolve(dirname(fileURLToPath(import.meta.url)),'../..')),output=join(project,'.test-results','stock-purchase');
const {createApp}=await import(pathToFileURL(join(project,'server/app.mjs')));
const {MODULES}=await import(pathToFileURL(join(project,'server/v02-schema.mjs')));
const {chromium,expect}=await import(pathToFileURL(join(project,'node_modules/@playwright/test/index.mjs')));
await mkdir(output,{recursive:true});
const directory=await mkdtemp(join(tmpdir(),'plateora-split-browser-'));
const app=createApp({dbPath:join(directory,'acceptance.sqlite'),assetsDir:join(project,'dist')});
let browser,page,base,owner,outletId;const checks=[],errors=[],responses=[];
const done=message=>{checks.push(message);console.log('PASS '+message);};
const success=response=>{assert.equal(response.status,200,JSON.stringify(response.body));return response.body;};
async function api(path,{client=owner,body,method=body===undefined?'GET':'POST'}={}){
  const headers={};if(client){headers.Cookie=client.cookie;headers['X-CSRF-Token']=client.csrfToken;}if(body!==undefined)headers['Content-Type']='application/json';
  const response=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
  return {status:response.status,body:await response.json(),headers:response.headers};
}
async function login(email='owner@plateora.local',password='Plateora123!'){
  const response=await api('/api/login',{client:null,body:{email,password}}),session=success(response);return {...session,cookie:response.headers.get('set-cookie').split(';')[0]};
}
const get=(path,client=owner)=>api(`${path}?outletId=${encodeURIComponent(outletId)}`,{client});
const write=(path,body={},client=owner)=>api(path,{client,body:{outletId,commandId:randomUUID(),...body}});
const nav=(p,name)=>p.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name,exact:true});
async function navigate(p,name){const opener=p.getByRole('button',{name:'Open navigation',exact:true});if(await opener.isVisible())await opener.click();await nav(p,name).click();}
const section=(p,name)=>p.getByRole('group',{name:'Workspace sections'}).getByRole('button',{name:new RegExp(`^${name}(?:\\s+\\d+)?$`)});
async function overflow(p,label){const value=await p.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth}));assert.ok(value.document<=value.viewport+1,`${label}: ${JSON.stringify(value)}`);}
async function loginUi(p,email,password){await p.goto(base);await p.getByLabel('Email address',{exact:true}).fill(email);await p.getByLabel('Password',{exact:true}).fill(password);await p.getByRole('button',{name:'Sign in',exact:true}).click();await expect(p.getByRole('navigation',{name:'Main navigation'})).toBeAttached();}
function observe(p){p.on('pageerror',error=>errors.push(error.message));p.on('response',response=>{if(response.url().startsWith(base+'/api/')){responses.push({path:response.url().slice(base.length),status:response.status()});if(responses.length>30)responses.shift();}});}
async function workspace(p,name){await navigate(p,name);await expect(p.getByRole('heading',{name:name==='Inventory'?'Inventory':'Purchases & suppliers',exact:true})).toBeVisible();await expect(p.getByRole('group',{name:'Workspace sections'})).toBeVisible();}
async function checkSplit(p,width,theme){
  await p.setViewportSize({width,height:width===390?844:1000});await p.getByLabel('Application theme',{exact:true}).selectOption(theme);
  const inventories=['Stock overview','Low stock','Recipes','Stock ledger','Closing stock'];
  const purchases=['Purchase orders','Purchase history','Suppliers','Bill images','Payments & balances'];
  await workspace(p,'Inventory');
  for(const label of inventories)await expect(section(p,label)).toHaveCount(1);
  assert.equal(await p.getByRole('group',{name:'Workspace sections'}).getByRole('button').count(),inventories.length);
  for(const label of purchases)await expect(section(p,label)).toHaveCount(0);
  for(const label of ['Add material','Import materials CSV'])await expect(p.locator('.op-page-actions').getByRole('button',{name:label,exact:true})).toBeVisible();
  await expect(p.getByRole('button',{name:'Record movement',exact:true})).toBeVisible();
  for(const label of ['Import bill image','Create purchase order','Import purchase CSV'])await expect(p.locator('.op-page-actions').getByRole('button',{name:label,exact:true})).toHaveCount(0);
  for(const label of inventories){await section(p,label).click();await overflow(p,`${theme}/${width}/Inventory/${label}`);}
  await section(p,'Stock overview').click();await p.getByRole('button',{name:'Record movement',exact:true}).click();const movement=p.getByRole('dialog');await expect(movement).toBeVisible();assert.deepEqual(await movement.getByLabel('Movement',{exact:true}).locator('option').evaluateAll(options=>options.map(option=>option.value)),['wastage','adjustment']);await overflow(p,`${theme}/${width}/movement dialog`);await movement.getByRole('button',{name:'Cancel',exact:true}).click();
  await workspace(p,'Purchases');
  for(const label of purchases)await expect(section(p,label)).toHaveCount(1);
  assert.equal(await p.getByRole('group',{name:'Workspace sections'}).getByRole('button').count(),purchases.length);
  for(const label of inventories)await expect(section(p,label)).toHaveCount(0);
  for(const label of ['Import bill image','Create purchase order','Import purchase CSV'])await expect(p.locator('.op-page-actions').getByRole('button',{name:label,exact:true})).toBeVisible();
  for(const label of ['Add material','Import materials CSV','Record movement'])await expect(p.locator('.op-page-actions').getByRole('button',{name:label,exact:true})).toHaveCount(0);
  for(const label of purchases){await section(p,label).click();await overflow(p,`${theme}/${width}/Purchases/${label}`);}
  await p.getByRole('button',{name:'Import bill image',exact:true}).click();await expect(p.getByRole('dialog')).toBeVisible();await overflow(p,`${theme}/${width}/bill image dialog`);await p.getByRole('button',{name:'Close bill import',exact:true}).click();
  await p.getByRole('button',{name:'Import purchase CSV',exact:true}).click();const csv=p.getByRole('dialog');await expect(csv.getByLabel('Purchase CSV file',{exact:true})).toBeVisible();await overflow(p,`${theme}/${width}/purchase CSV dialog`);await csv.getByRole('button',{name:'Cancel',exact:true}).click();
  done(`${theme} at ${width}px: separate sections/actions and scrollable views`);
}
try{
  const listening=once(app.server,'listening');app.server.listen(0,'127.0.0.1');await listening;base=`http://127.0.0.1:${app.server.address().port}`;
  owner=await login();outletId=owner.outlets[0].id;
  const supplier=success(await write('/api/suppliers',{name:'QA Split Supplier',phone:'',gstin:''})).supplier;
  const food=success(await write('/api/menu',{name:'QA Rice Meal',description:'Stock acceptance item',category:'QA',pricePaise:50000,taxBps:500,vegetarian:true,available:true})).item;
  assert.ok(food?.id);
  const password='SplitAcceptance123!',staff=[];
  for(const module of ['inventory','purchases']){
    const permissions=Object.fromEntries(MODULES.map(name=>[name,{read:name===module,write:name===module}])),email=`qa-${module}@plateora.local`;
    success(await write('/api/staff',{name:`QA ${module} only`,email,password,role:'manager',outletIds:[outletId],permissions}));staff.push({module,email,client:await login(email,password)});
  }
  browser=await chromium.launch({executablePath:process.env.MALAR_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(15000);observe(page);await page.goto(base);await page.getByRole('button',{name:/Owner workspace/}).click();await expect(page.getByRole('heading',{name:'Point of sale',exact:true})).toBeVisible();
  for(const width of [1440,390])for(const theme of ['white','current','blue-white','dark'])await checkSplit(page,width,theme);

  await page.setViewportSize({width:1440,height:1000});await page.getByLabel('Application theme',{exact:true}).selectOption('white');await workspace(page,'Inventory');
  await page.getByRole('button',{name:'Add material',exact:true}).click();let dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();await dialog.getByLabel('Material name',{exact:true}).fill('QA Rice');await dialog.getByLabel('Unit',{exact:true}).selectOption('kg');await dialog.getByLabel('Opening quantity',{exact:true}).fill('0');await dialog.getByLabel('Minimum quantity',{exact:true}).fill('1');await dialog.getByLabel('Cost per unit (₹)',{exact:true}).fill('120');await dialog.getByRole('button',{name:'Save material',exact:true}).click();await expect(dialog).toHaveCount(0);
  let inventory=success(await get('/api/inventory'));const rice=inventory.materials.find(row=>row.name==='QA Rice');assert.ok(rice);assert.equal(rice.stockMilli,0);
  await workspace(page,'Purchases');await page.getByRole('button',{name:'Create purchase order',exact:true}).click();dialog=page.getByRole('dialog');await dialog.getByLabel('Supplier',{exact:true}).selectOption(supplier.id);await dialog.getByLabel('Bill / reference number',{exact:true}).fill('SPLIT-PO-001');await dialog.getByLabel('Material',{exact:true}).selectOption(rice.id);await dialog.getByLabel(/^Quantity(?:\s|$)/).fill('10');await dialog.getByLabel('Unit cost (₹)',{exact:true}).fill('120');await dialog.getByLabel('Tax %',{exact:true}).fill('0');await dialog.getByRole('button',{name:'Create order',exact:true}).click();await expect(dialog).toHaveCount(0);
  let purchases=success(await get('/api/purchases'));const po=purchases.purchaseOrders.find(row=>row.reference==='SPLIT-PO-001');assert.ok(po);assert.equal(po.totalPaise,120000);assert.equal(po.paidPaise,0);
  const purchaseRow=page.getByRole('row').filter({hasText:'SPLIT-PO-001'});await purchaseRow.getByRole('button',{name:'Receive stock',exact:true}).click();dialog=page.getByRole('dialog');await dialog.getByLabel('Amount paid now (₹)',{exact:true}).fill('300');const receiving=page.waitForResponse(response=>response.url().endsWith(`/api/purchase-orders/${po.id}/receive`)&&response.request().method()==='POST');await dialog.getByRole('button',{name:'Save record',exact:true}).click();const receivedResponse=await receiving;assert.equal(receivedResponse.status(),200);const receivedBody=receivedResponse.request().postDataJSON();await expect(dialog).toHaveCount(0);
  inventory=success(await get('/api/inventory'));assert.equal(inventory.materials.find(row=>row.id===rice.id).stockMilli,10000);assert.equal(inventory.movements.filter(row=>row.materialId===rice.id&&row.type==='purchase').length,1);
  success(await api(`/api/purchase-orders/${po.id}/receive`,{body:receivedBody}));assert.equal((await write(`/api/purchase-orders/${po.id}/receive`,{paidPaise:30000})).status,409);inventory=success(await get('/api/inventory'));assert.equal(inventory.materials.find(row=>row.id===rice.id).stockMilli,10000);
  await section(page,'Payments & balances').click();await expect(page.getByRole('row').filter({hasText:'SPLIT-PO-001'})).toContainText(/300/);await expect(page.getByRole('row').filter({hasText:'SPLIT-PO-001'})).toContainText(/900/);
  const before=success(await get('/api/analytics')).summary;assert.equal(before.purchasesPaise,120000);assert.equal(before.payablesPaise,90000);done('UI purchase receives 10 kg at ₹120/kg once and records ₹300 paid / ₹900 balance');
  await workspace(page,'Inventory');await section(page,'Recipes').click();await page.getByRole('button',{name:'Map recipe',exact:true}).click();dialog=page.getByRole('dialog');await dialog.getByLabel('Menu item',{exact:true}).selectOption(food.id);await dialog.getByLabel('Ingredient',{exact:true}).selectOption(rice.id);await dialog.getByLabel(/^Quantity(?:\s|$)/).fill('3');await dialog.getByRole('button',{name:'Save recipe',exact:true}).click();await expect(dialog).toHaveCount(0);
  await navigate(page,'Point of sale');await page.getByRole('button',{name:'Takeaway',exact:true}).click();await page.getByLabel('Search menu',{exact:true}).fill('QA Rice Meal');await page.getByRole('button',{name:/^Add QA Rice Meal,/}).click();await page.getByLabel(/Customer name/).fill('QA split stock guest');await page.getByRole('button',{name:'Send to kitchen',exact:true}).click();await expect(page.getByRole('button',{name:'Settle bill',exact:true})).toBeVisible();
  const bootstrap=success(await get('/api/bootstrap')),order=bootstrap.orders.find(row=>row.customerName==='QA split stock guest');assert.ok(order);assert.equal(order.totalPaise,52500);inventory=success(await get('/api/inventory'));assert.equal(inventory.materials.find(row=>row.id===rice.id).stockMilli,10000);
  await navigate(page,'Kitchen display');const ticket=page.locator('.kitchen-ticket').filter({hasText:order.number});await ticket.getByRole('button',{name:'Start preparing',exact:true}).click();await ticket.getByRole('button',{name:'Ready to serve',exact:true}).click();
  await navigate(page,'Orders');await page.getByRole('button',{name:`View order ${order.number}`,exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Settle bill',exact:true}).click();dialog=page.getByRole('dialog').filter({has:page.getByRole('heading',{name:'Settle the bill',exact:true})});await expect(dialog).toBeVisible();await dialog.getByRole('button',{name:'Record payment & print',exact:true}).click();await expect(dialog).toHaveCount(0);
  inventory=success(await get('/api/inventory'));const finalRice=inventory.materials.find(row=>row.id===rice.id);assert.equal(finalRice.stockMilli,7000);assert.equal(finalRice.stockValuePaise,84000);const consumption=inventory.movements.filter(row=>row.orderId===order.id&&row.type==='consumption');assert.equal(consumption.length,1);assert.equal(consumption[0].quantityMilli,-3000);assert.equal(consumption[0].costPaise,36000);
  purchases=success(await get('/api/purchases'));const finalPo=purchases.purchaseOrders.find(row=>row.id===po.id);assert.equal(finalPo.totalPaise,120000);assert.equal(finalPo.paidPaise,30000);const after=success(await get('/api/analytics')).summary;assert.equal(after.purchasesPaise,before.purchasesPaise);assert.equal(after.payablesPaise,before.payablesPaise);assert.equal(after.cogsPaise,36000);assert.equal(after.totalCollectedPaise,52500);
  await workspace(page,'Inventory');await section(page,'Stock overview').click();await expect(page.getByRole('row').filter({hasText:'QA Rice'})).toContainText(/7/);await section(page,'Stock ledger').click();await expect(page.getByRole('row').filter({hasText:'QA Rice'}).filter({hasText:'Consumption'})).toHaveCount(1);await section(page,'Closing stock').click();await expect(page.getByRole('row').filter({hasText:'QA Rice'})).toContainText(/7/);await workspace(page,'Purchases');await section(page,'Payments & balances').click();await expect(page.getByRole('row').filter({hasText:'SPLIT-PO-001'})).toContainText(/900/);done('Recipe and kitchen-to-payment UI consume 3 kg once, leaving 7 kg; supplier balance and purchase reports stay unchanged');

  await page.getByRole('button',{name:'Import purchase CSV',exact:true}).click();dialog=page.getByRole('dialog');
  const csvHeader='material,unit,quantity,unit_cost,tax_percent,supplier,reference\n';
  await dialog.getByLabel('Purchase CSV file',{exact:true}).setInputFiles({name:'wrong-unit.csv',mimeType:'text/csv',buffer:Buffer.from(csvHeader+'QA Rice,g,1,120,0,QA Split Supplier,SPLIT-CSV-001\n')});await expect(dialog.getByRole('alert')).toBeVisible();await expect(dialog.getByRole('button',{name:'Create order',exact:true})).toBeDisabled();
  await dialog.getByLabel('Purchase CSV file',{exact:true}).setInputFiles({name:'reviewed-purchase.csv',mimeType:'text/csv',buffer:Buffer.from(csvHeader+'QA Rice,kg,1,120,0,QA Split Supplier,SPLIT-CSV-001\n')});await expect(dialog.getByLabel(/^Quantity(?:\s|$)/)).toHaveValue('1');await expect(dialog.getByLabel('Unit cost (₹)',{exact:true})).toHaveValue('120');await dialog.getByRole('button',{name:'Create order',exact:true}).click();await expect(dialog).toHaveCount(0);
  const csvPo=success(await get('/api/purchases')).purchaseOrders.find(row=>row.reference==='SPLIT-CSV-001');assert.ok(csvPo);assert.equal(csvPo.status,'ordered');assert.equal(csvPo.totalPaise,12000);assert.equal(success(await get('/api/inventory')).materials.find(row=>row.id===rice.id).stockMilli,7000);assert.equal(success(await get('/api/analytics')).summary.payablesPaise,90000);done('Purchase CSV rejects kg/g scale mismatch, previews valid supplier lines and creates an unreceived order without changing stock');

  for(const user of staff){
    const context=await browser.newContext({viewport:{width:1440,height:1000}}),restricted=await context.newPage();restricted.setDefaultTimeout(15000);observe(restricted);await loginUi(restricted,user.email,password);const own=user.module==='inventory'?'Inventory':'Purchases',other=own==='Inventory'?'Purchases':'Inventory';await expect(nav(restricted,own)).toHaveCount(1);await expect(nav(restricted,other)).toHaveCount(0);
    const permitted=success(await get(`/api/${user.module}`,user.client));assert.equal((await get(user.module==='inventory'?'/api/purchases':'/api/inventory',user.client)).status,403);
    if(user.module==='inventory'){assert.deepEqual(permitted.suppliers||[],[]);assert.deepEqual(permitted.purchaseOrders||[],[]);await workspace(restricted,'Inventory');await section(restricted,'Recipes').click();await restricted.getByRole('button',{name:'Map recipe',exact:true}).click();await expect(restricted.getByRole('dialog').getByLabel('Menu item',{exact:true}).locator(`option[value="${food.id}"]`)).toHaveCount(1);await restricted.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();}
    else{await workspace(restricted,'Purchases');await expect(restricted.getByRole('button',{name:'Create purchase order',exact:true})).toBeVisible();await expect(restricted.getByRole('button',{name:'Add material',exact:true})).toHaveCount(0);}
    await restricted.setViewportSize({width:390,height:844});await workspace(restricted,own);await overflow(restricted,`${user.module}-only/390`);await context.close();done(`${user.module}-only staff see their workspace and retain module/API isolation`);
  }
  assert.deepEqual(errors,[]);await writeFile(join(output,'verification.json'),JSON.stringify({ok:true,transport:'real HTTP + Chrome',checks,errors,financials:{purchaseTotalPaise:finalPo.totalPaise,paidPaise:finalPo.paidPaise,balancePaise:finalPo.totalPaise-finalPo.paidPaise,stockMilli:finalRice.stockMilli,stockValuePaise:finalRice.stockValuePaise,cogsPaise:after.cogsPaise}},null,2));console.log('PASS separate Purchases and Inventory acceptance');
}catch(error){await page?.screenshot({path:join(output,'failure.png'),fullPage:true}).catch(()=>{});await writeFile(join(output,'failure.json'),JSON.stringify({checks,error:error.message,errors,responses},null,2));throw error;}
finally{await browser?.close();await app.close();const target=await realpath(directory),parent=await realpath(tmpdir());assert.equal(dirname(target),parent);assert.ok(basename(target).startsWith('plateora-split-browser-'));await rm(target,{recursive:true,force:true});}
