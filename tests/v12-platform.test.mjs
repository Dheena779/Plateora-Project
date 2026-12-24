import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,basename} from 'node:path';
import {createApp} from '../server/app.mjs';
import {resolvePublicOrigin} from '../server/platform.mjs';
import {openDatabase} from '../server/database.mjs';
import {migrateV02} from '../server/v02-schema.mjs';
import {migrateRestaurantService} from '../server/restaurant-service.mjs';
import {planName} from '../server/plan-features.mjs';

const OP_EMAIL='operator@platform.test',OP_PASSWORD='PlatformCheck123!',FIRST_PASSWORD='TenantStart123!',NEXT_PASSWORD='TenantChanged456!';
const IMAGE='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a98sAAAAASUVORK5CYII=';
const date=offset=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(Date.now()+offset*86400000));
const ok=r=>{assert.equal(r.status,200,JSON.stringify(r.body));return r.body;};
const no=(r,status)=>{assert.ok((Array.isArray(status)?status:[status]).includes(r.status),JSON.stringify(r.body));assert.equal(typeof r.body.error,'string');};
function ocr(){return {text:'QA Store\nInvoice No: ABC-1\nDate: 03/12/2026\nItem Qty Rate Amount\nRice 1kg 100.00 100.00\nGrand Total 100.00',lines:[],width:100,height:100,language:'en-US'};}
async function fixture(t,options={}){
  const app=createApp({receiptOcr:async()=>ocr(),platformEnv:{MALAR_PLATFORM_EMAIL:OP_EMAIL,MALAR_PLATFORM_PASSWORD:OP_PASSWORD},...options});t.after(()=>app.close());
  const request=(method,url,body,session,headers={})=>new Promise((resolve,reject)=>{
    const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);Object.assign(req,{method,url,headers:{host:'127.0.0.1:4173','content-type':'application/json',...(session?{cookie:session.cookie,'x-csrf-token':session.csrfToken}:{}),...headers},socket:{remoteAddress:'127.0.0.1'}});
    const res={headersSent:false,status:200,headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},writeHead(status,values){this.status=status;this.headersSent=true;for(const[k,v]of Object.entries(values))this.headers[k.toLowerCase()]=v;},end(data){try{const raw=Buffer.isBuffer(data)?data:Buffer.from(data??'');resolve({status:this.status,body:String(this.headers['content-type']??'').startsWith('application/json')?JSON.parse(raw.toString()):raw,headers:this.headers});}catch(error){reject(error);}}};app.server.emit('request',req,res);
  });
  const login=async(identifier,password,headers)=>{const r=await request('POST','/api/login',{[identifier.includes('@')?'email':'username']:identifier,password},null,headers);return {...ok(r),cookie:r.headers['set-cookie'].split(';')[0],headers:r.headers};};
  const operator=options.platformEnv&&(!options.platformEnv.MALAR_PLATFORM_EMAIL||options.platformEnv.MALAR_CADDY_HTTPS==='1')?null:await login(OP_EMAIL,OP_PASSWORD);
  const write=(path,values={},session=operator,method='POST')=>request(method,path,{commandId:randomUUID(),...values},session);
  const get=(path,session=operator)=>request('GET',path,undefined,session);
  const provisionRequest=(label,license={},workspace={})=>write('/api/platform/restaurants',{businessName:`Restaurant ${label}`,ownerName:`Owner ${label}`,ownerEmail:`owner-${label.toLowerCase()}@restaurant.test`,initialPassword:FIRST_PASSWORD,outletName:`Outlet ${label}`,outletAddress:'QA address',outletCode:`QA-${label}-${randomUUID().slice(0,5)}`,license:{plan:'Growth',status:'active',validUntil:date(30),...license},...workspace});
  const provision=async(...args)=>ok(await provisionRequest(...args)).restaurant;
  const tenant=async label=>{const restaurant=await provision(label);let session=await login(restaurant.owners[0].email,FIRST_PASSWORD);ok(await write('/api/me/password',{currentPassword:FIRST_PASSWORD,newPassword:NEXT_PASSWORD},session));session=await login(restaurant.owners[0].email,NEXT_PASSWORD);return {restaurant,session,outletId:restaurant.outlets[0].id,write:(path,values={},method='POST')=>write(path,{outletId:restaurant.outlets[0].id,...values},session,method),get:path=>get(path+(path.includes('?')?'&':'?')+'outletId='+restaurant.outlets[0].id,session)};};
  return {app,request,login,operator,write,get,provisionRequest,provision,tenant};
}

test('Standard covers all features across restaurant service workflows', async t => {
  const f = await fixture(t);
  const template = {businessTemplate:'restaurant'};
  assert.deepEqual(ok(await f.get('/api/platform/restaurants')).businessTemplates,['restaurant']);
  no(await f.provisionRequest('Unsupported',{}, {businessTemplate:'employee'}),400);
  no(await f.provisionRequest('InvalidWorkflow',{plan:'Core'},{...template,serviceWorkflow:'unsupported'}),400);
  assert.equal((await f.provision('BasicKot',{plan:'Core'},{...template,serviceWorkflow:'kitchen'})).outlets[0].serviceWorkflow,'kitchen');
  assert.equal((await f.provision('StandardMixed',{plan:'Growth'},{...template,serviceWorkflow:'both'})).outlets[0].serviceWorkflow,'both');
  const basic = await f.provision('Basic',{plan:'Core'},template);
  assert.equal(basic.businessTemplate,'restaurant');
  assert.equal(basic.outlets[0].serviceWorkflow,'food-court');
  const [outlet] = basic.outlets;
  let user = await f.login(basic.owners[0].email,FIRST_PASSWORD);
  ok(await f.write('/api/me/password',{currentPassword:FIRST_PASSWORD,newPassword:NEXT_PASSWORD},user));
  user = await f.login(basic.owners[0].email,NEXT_PASSWORD);
  const bootstrap = ok(await f.get('/api/bootstrap?outletId='+outlet.id,user));
  assert.equal(planName(bootstrap.user.planAccess.plan),'Standard');
  assert.ok(Object.values(bootstrap.user.planAccess.features).every(Boolean));
  ok(await f.get('/api/tables?outletId='+outlet.id,user));
  const {item} = ok(await f.write('/api/menu',{outletId:outlet.id,name:'Prepared snack',pricePaise:10000,preparationMode:'kitchen',category:'Snacks'},user));
  for (const orderType of ['dine-in','takeaway']) {
    const {order} = ok(await f.write('/api/orders',{outletId:outlet.id,orderType,items:[{menuItemId:item.id,quantity:1}]},user));
    assert.equal(order.collectionToken,order.number);
    assert.equal(order.kitchenTickets.length,0);
    assert.equal(order.items[0].preparationMode,'counter');
    const {order: paid} = ok(await f.write('/api/orders/'+order.id+'/pay',{
      outletId:outlet.id,method:'cash',revision:order.revision,expectedTotalPaise:order.totalPaise,
    },user));
    assert.equal(paid.collectionStatus,'ready_for_collection');
  }
  ok(await f.write('/api/outlet-settings',{outletId:outlet.id,serviceWorkflow:'both'},user,'PATCH'));
  const {table: basicTable} = ok(await f.write('/api/tables',{outletId:outlet.id,name:'Basic table'},user));
  const {order: basicKitchen} = ok(await f.write('/api/orders',{
    outletId:outlet.id,orderType:'dine-in',tableId:basicTable.id,items:[{menuItemId:item.id,quantity:1}],
  },user));
  assert.equal(basicKitchen.kitchenTickets.length,1);
  assert.equal(basicKitchen.paymentStatus,'unpaid');
  assert.equal(basicKitchen.tableId,basicTable.id);
  const {order: servedBasic} = ok(await f.write('/api/kitchen/'+basicKitchen.kitchenTickets[0].id,{
    outletId:outlet.id,status:'ready',complete:true,
  },user));
  const {order: basicPaid} = ok(await f.write('/api/orders/'+basicKitchen.id+'/pay',{
    outletId:outlet.id,method:'cash',revision:servedBasic.revision,expectedTotalPaise:servedBasic.totalPaise,
  },user));
  assert.equal(basicPaid.paymentStatus,'paid');
  assert.equal(basicPaid.collectionToken,null);
  const standard = await f.provision('Standard',{plan:'Growth'},{...template,serviceWorkflow:'kitchen',disabledModules:['inventory'],addedModules:['tasks'],outletLimit:2});
  f.app.db.prepare('UPDATE business_licenses SET plan=? WHERE business_id=?').run('Core',standard.id);
  f.app.db.prepare('UPDATE businesses SET workspace_config=? WHERE id=?').run(
    JSON.stringify({template:'restaurant',disabledModules:['inventory','attendance'],outletLimit:1}), standard.id,
  );
  const standardOutlet = standard.outlets[0].id;
  let standardUser = await f.login(standard.owners[0].email,FIRST_PASSWORD);
  ok(await f.write('/api/me/password',{currentPassword:FIRST_PASSWORD,newPassword:NEXT_PASSWORD},standardUser));
  standardUser = await f.login(standard.owners[0].email,NEXT_PASSWORD);
  const standardBootstrap = ok(await f.get('/api/bootstrap?outletId='+standardOutlet,standardUser));
  assert.equal(standardBootstrap.user.planAccess.features.attendance,true);
  assert.equal(standardBootstrap.user.planAccess.features.tasks,true);
  assert.equal(standardBootstrap.user.planAccess.features.cooking,true);
  ok(await f.get('/api/inventory?outletId='+standardOutlet,standardUser));
  const branch = {name:'Second branch',code:'STANDARD-SECOND',commandId:randomUUID()};
  const {outlet: second} = ok(await f.write('/api/outlets',branch,standardUser));
  assert.equal(ok(await f.write('/api/outlets',branch,standardUser)).outlet.id,second.id);
  ok(await f.write('/api/outlets',{name:'Third branch',code:'STANDARD-THIRD'},standardUser));
  ok(await f.write('/api/staff',{outletId:standardOutlet,name:'Attendance Staff',username:'attendance-staff',
    password:'AttendanceOnly123!',role:'staff',outletIds:[standardOutlet],
    employeeSetup:{mode:'new',department:'Service',jobTitle:'Team member'},
    permissions:{attendance:{read:true,write:true},tasks:{read:false,write:false}}},standardUser));
  const attendanceUser = await f.login('attendance-staff','AttendanceOnly123!');
  const team = ok(await f.get('/api/team?outletId='+standardOutlet+'&self=1',attendanceUser));
  assert.equal(team.self.employee.department,'Service');
  no(await f.get('/api/inventory?outletId='+standardOutlet,attendanceUser),403);
  ok(await f.write('/api/notifications/announcements',{
    outletId:standardOutlet,title:'Team briefing',message:'Meet at the service counter.',
  },standardUser));
  const {notifications} = ok(await f.get('/api/notifications?outletId='+standardOutlet,attendanceUser));
  assert.ok(notifications.some(entry => entry.kind === 'announcement' && entry.title === 'Team briefing'));
  ok(await f.write('/api/team/me/attendance',{outletId:standardOutlet,action:'in'},attendanceUser));
  ok(await f.write('/api/team/me/attendance',{outletId:standardOutlet,action:'out'},attendanceUser));
  const {table} = ok(await f.write('/api/tables',{outletId:standardOutlet,name:'Main table'},standardUser));
  const {item: meal} = ok(await f.write('/api/menu',{outletId:standardOutlet,name:'Made to order',pricePaise:18000,preparationMode:'kitchen',category:'Mains'},standardUser));
  const items = [{menuItemId:meal.id,quantity:1}];
  const {order: dineIn} = ok(await f.write('/api/orders',{outletId:standardOutlet,orderType:'dine-in',tableId:table.id,items},standardUser));
  assert.equal(dineIn.kitchenTickets.length,1);
  assert.equal(dineIn.paymentStatus,'unpaid');
  assert.equal(dineIn.collectionToken,null);
  const {order: takeaway} = ok(await f.write('/api/orders',{
    outletId:standardOutlet,orderType:'takeaway',payBeforePreparation:true,items,
  },standardUser));
  const {order: packedOrder} = ok(await f.write('/api/orders/'+takeaway.id+'/pay',{
    outletId:standardOutlet,method:'cash',revision:takeaway.revision,expectedTotalPaise:takeaway.totalPaise,
  },standardUser));
  assert.equal(packedOrder.collectionToken,packedOrder.number);
  assert.equal(packedOrder.kitchenTickets.length,1);


});

test('owner-only onboarding uses calendar subscription terms and renews after the current end date', async t => {
  let clock = Date.parse('2028-01-10T12:00:00+05:30');
  const f = await fixture(t,{platformNow:() => clock});
  const workspace = {businessTemplate:'restaurant'};
  for (const [months,expiry] of [[1,'2028-02-09'],[3,'2028-04-09'],[6,'2028-07-09'],[12,'2029-01-09']]) {
    const account = await f.provision('Term'+months,{termMonths:months},workspace);
    assert.equal(account.license.validUntil,expiry);
    assert.equal(f.app.db.prepare('SELECT COUNT(*) AS total FROM users WHERE business_id=?').get(account.id).total,1);
  }
  no(await f.provisionRequest('InvalidTerm',{termMonths:2},workspace),400);
  no(await f.provisionRequest('StarterStaff',{termMonths:1},{...workspace,initialStaff:[{role:'cashier'}]}),400);
  const account = await f.provision('Renewal',{termMonths:1},workspace);
  const path = '/api/platform/restaurants/'+account.id+'/license';
  const renewed = ok(await f.write(path,{license:{termMonths:3}},f.operator,'PATCH'));
  assert.equal(renewed.license.validUntil,'2028-05-09');
  const changed = ok(await f.write(path,{license:{plan:'Scale'}},f.operator,'PATCH'));
  assert.equal(changed.license.validUntil,'2028-05-09');
  clock = Date.parse('2028-06-01T12:00:00+05:30');
  const restarted = ok(await f.write(path,{license:{termMonths:1}},f.operator,'PATCH'));
  assert.equal(restarted.license.validUntil,'2028-06-30');
  assert.equal(restarted.license.effectiveStatus,'active');
});

test('platform operator bootstrap is explicit and cannot promote an existing restaurant owner or expose tenant POS',async t=>{
  const f=await fixture(t,{platformEnv:{}});assert.equal(f.app.db.prepare("SELECT COUNT(*) n FROM users WHERE role='platform_admin'").get().n,0);
  assert.throws(()=>createApp({platformEnv:{MALAR_PLATFORM_EMAIL:'owner@plateora.local',MALAR_PLATFORM_PASSWORD:OP_PASSWORD}}),/automatic promotion is forbidden/);
  assert.throws(()=>createApp({platformEnv:{MALAR_PLATFORM_EMAIL:OP_EMAIL}}),/both MALAR_PLATFORM_EMAIL/);
  assert.throws(()=>createApp({platformEnv:{MALAR_PLATFORM_EMAIL:OP_EMAIL,MALAR_PLATFORM_PASSWORD:'short'}}),/12/);
  const g=await fixture(t),session=ok(await g.get('/api/session'));assert.equal(session.user.role,'platform_admin');assert.deepEqual(session.outlets,[]);assert.equal(session.license,null);assert.ok(Object.values(session.user.permissions).every(right=>!right.read&&!right.write));
  for(const path of ['/api/bootstrap?outletId=outlet-riverside','/api/reports?outletId=outlet-riverside','/api/inventory?outletId=outlet-riverside','/api/license'])no(await g.get(path),403);
  no(await g.write('/api/orders',{outletId:'outlet-riverside',orderType:'takeaway',items:[]}),403);
});

test('operator provisions an isolated empty restaurant with an owner profile, hashed initial password and real license',async t=>{
  const f=await fixture(t),restaurant=await f.provision('A');assert.equal(restaurant.legacyLocal,false);assert.equal(restaurant.license.kind,'licensed-tenant');assert.equal(restaurant.license.writeAllowed,true);assert.equal(restaurant.owners.length,1);assert.equal(restaurant.owners[0].mustChangePassword,true);
  const user=f.app.db.prepare('SELECT * FROM users WHERE id=?').get(restaurant.owners[0].id);assert.notEqual(user.password_hash,FIRST_PASSWORD);assert.match(user.password_hash,/^[a-f0-9]+:[a-f0-9]{128}$/);assert.equal(user.business_id,restaurant.id);
  const outletId=restaurant.outlets[0].id;for(const table of ['menu_items','orders','materials','purchase_orders','tasks','expenses'])assert.equal(f.app.db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE outlet_id=?`).get(outletId).n,0);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM employee_logins WHERE user_id=? AND outlet_id=?').get(user.id,outletId).n,1);
  const session=await f.login(user.email,FIRST_PASSWORD);assert.equal(session.user.mustChangePassword,true);assert.equal(session.outlets.length,1);assert.equal(session.outlets[0].id,outletId);assert.equal(session.license.businessId,restaurant.id);
  no(await f.write('/api/menu',{outletId,name:'Before password',category:'Food',description:'',pricePaise:10000,vegetarian:true},session),403);
  const bootstrap=ok(await f.get('/api/bootstrap?outletId='+outletId,session));assert.deepEqual(bootstrap.menu,[]);assert.equal(bootstrap.license.kind,'licensed-tenant');
});

test('password rotation validates current secret, invalidates every session and removes initial-password write restriction',async t=>{
  const f=await fixture(t),restaurant=await f.provision('P'),email=restaurant.owners[0].email,a=await f.login(email,FIRST_PASSWORD),b=await f.login(email,FIRST_PASSWORD);
  no(await f.write('/api/me/password',{currentPassword:'WrongPassword123!',newPassword:NEXT_PASSWORD},a),403);
  no(await f.write('/api/me/password',{currentPassword:FIRST_PASSWORD,newPassword:FIRST_PASSWORD},a),400);
  no(await f.write('/api/me/password',{currentPassword:FIRST_PASSWORD,newPassword:'short'},a),400);
  const rotated=ok(await f.write('/api/me/password',{currentPassword:FIRST_PASSWORD,newPassword:NEXT_PASSWORD},a));assert.equal(rotated.requiresLogin,true);
  no(await f.get('/api/session',a),401);no(await f.get('/api/session',b),401);no(await f.request('POST','/api/login',{email,password:FIRST_PASSWORD}),401);
  const fresh=await f.login(email,NEXT_PASSWORD);assert.equal(fresh.user.mustChangePassword,false);ok(await f.write('/api/menu',{outletId:restaurant.outlets[0].id,name:'After password',category:'Food',description:'',pricePaise:10000,vegetarian:true},fresh));
});

test('duplicate provision and invalid license fail atomically without business, outlet or user fragments',async t=>{
  const f=await fixture(t),restaurant=await f.provision('Dup'),before={business:f.app.db.prepare('SELECT COUNT(*) n FROM businesses').get().n,users:f.app.db.prepare('SELECT COUNT(*) n FROM users').get().n,outlets:f.app.db.prepare('SELECT COUNT(*) n FROM outlets').get().n};
  const body={businessName:'Invalid',ownerName:'Invalid',ownerEmail:restaurant.owners[0].email,initialPassword:FIRST_PASSWORD,outletName:'Invalid',outletCode:'INVALID',license:{plan:'Growth',status:'active',validUntil:date(10)}};
  no(await f.write('/api/platform/restaurants',body),409);no(await f.write('/api/platform/restaurants',{...body,ownerEmail:'new-invalid@restaurant.test',license:{plan:'Unknown',validUntil:date(10)}}),400);no(await f.write('/api/platform/restaurants',{...body,ownerEmail:'new-invalid@restaurant.test',license:{plan:'Core',validUntil:'2026-02-30'}}),400);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM businesses').get().n,before.business);assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM users').get().n,before.users);assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM outlets').get().n,before.outlets);
});

test('two restaurant owners and their employees are isolated across catalogs, images, purchases, tasks and reports',async t=>{
  const f=await fixture(t),a=await f.tenant('Alpha'),b=await f.tenant('Beta');
  ok(await f.write('/api/platform/restaurants/'+a.restaurant.id+'/license',{plan:'Scale'},f.operator,'PATCH'));
  const staffA=ok(await a.write('/api/staff',{name:'Cashier Alpha',email:'cashier-alpha@restaurant.test',password:'CashierTest123!',role:'cashier',outletIds:[a.outletId],employeeSetup:{mode:'new',department:'Service',jobTitle:'Cashier'}})).user;
  const staffB=ok(await b.write('/api/staff',{name:'Cashier Beta',email:'cashier-beta@restaurant.test',password:'CashierTest123!',role:'cashier',outletIds:[b.outletId],employeeSetup:{mode:'new',department:'Service',jobTitle:'Cashier'}})).user;
  assert.equal(f.app.db.prepare('SELECT business_id FROM users WHERE id=?').get(staffA.id).business_id,a.restaurant.id);assert.equal(f.app.db.prepare('SELECT business_id FROM users WHERE id=?').get(staffB.id).business_id,b.restaurant.id);assert.notEqual(a.restaurant.id,b.restaurant.id);assert.deepEqual(ok(await a.get('/api/staff')).users.map(u=>u.id).sort(),[a.session.user.id,staffA.id].sort());
  const foodB=ok(await b.write('/api/menu',{name:'Private Beta dish',description:'Private',category:'Food',pricePaise:10000,vegetarian:true})).item,orderB=ok(await b.write('/api/orders',{orderType:'takeaway',items:[{menuItemId:foodB.id,quantity:1}]})).order;
  const taskB=ok(await b.write('/api/tasks',{title:'Private Beta task',kind:'task',department:'Service'})).task;
  const materialB=ok(await b.write('/api/inventory/materials',{name:'Private Beta material',unit:'kg',openingMilli:10000,minimumMilli:0,unitCostPaise:1000})).material;
  const billB=ok(await b.write('/api/purchase-bills/scan',{imageBase64:IMAGE,mimeType:'image/png',fileName:'private-beta.png'})).draft;
  for(const path of ['/api/bootstrap','/api/inventory','/api/purchases','/api/tasks','/api/team','/api/purchase-bills','/api/reports','/api/analytics','/api/tax-report','/api/staff-activity'])no(await f.get(`${path}?outletId=${b.outletId}`,a.session),403);
  no(await a.write(`/api/orders/${orderB.id}/pay`,{method:'cash'}),404);no(await a.write(`/api/tasks/${taskB.id}`,{status:'in_progress'},'PATCH'),404);no(await a.write('/api/inventory/movements',{materialId:materialB.id,type:'wastage',quantityMilli:1,costPaise:0,note:'Foreign'}),404);
  no(await a.get(`/api/purchase-bills/${billB.id}`),404);no(await a.get(`/api/purchase-bills/${billB.id}/image`),404);no(await a.get(`/api/menu/${foodB.id}`),404);
  const own=ok(await a.get('/api/analytics?from='+date(0)+'&to='+date(0)));assert.equal(own.summary.orders,0);const all=ok(await f.get('/api/analytics?outletId=all&from='+date(0)+'&to='+date(0),a.session));assert.deepEqual(all.outlets.map(o=>o.id),[a.outletId]);
  no(await a.write('/api/head-office/publish',{itemIds:[foodB.id],targetOutletIds:[b.outletId],channels:['dine-in']}),403);
  no(await a.write('/api/staff',{name:'Escalated',email:'no-admin@restaurant.test',password:FIRST_PASSWORD,role:'platform_admin',outletIds:[a.outletId]}),400);
  no(await a.write('/api/staff',{name:'Foreign assignment',email:'foreign-staff@restaurant.test',password:FIRST_PASSWORD,role:'cashier',outletIds:[b.outletId]}),403);
  no(await f.get('/api/platform/restaurants',a.session),403);no(await f.write('/api/platform/restaurants/'+a.restaurant.id+'/license',{status:'active',validUntil:date(100)},a.session,'PATCH'),403);no(await a.write('/api/subscription',{plan:'Scale',status:'active'}),403);
});

test('suspended and expired tenant licenses block real mutations while sign-in, reports, own password and shift completion remain usable',async t=>{
  const f=await fixture(t),a=await f.tenant('License');
  const food=ok(await a.write('/api/menu',{name:'Active dish',description:'',category:'Food',pricePaise:10000,vegetarian:true})).item;
  const punch=ok(await a.write('/api/team/me/attendance',{action:'in'})).attendance;
  ok(await a.write('/api/team/me/attendance',{action:'break-start'}));
  ok(await f.write('/api/platform/restaurants/'+a.restaurant.id+'/license',{status:'suspended'},f.operator,'PATCH'));
  assert.equal(ok(await a.get('/api/license')).license.effectiveStatus,'suspended');assert.equal((await f.login(a.session.user.email,NEXT_PASSWORD)).license.writeAllowed,false);
  for(const [path,body,method] of [['/api/orders',{orderType:'takeaway',items:[{menuItemId:food.id,quantity:1}]}],['/api/inventory/materials',{name:'Blocked stock',unit:'kg',openingMilli:10}],['/api/outlet-settings',{takeawayFulfillment:'counter'},'PATCH'],['/api/staff',{name:'Blocked staff',email:'blocked@restaurant.test',password:FIRST_PASSWORD,role:'cashier',outletIds:[a.outletId]}],['/api/team/me/attendance',{action:'in'}]])no(await a.write(path,body,method),402);
  ok(await a.get('/api/reports'));ok(await a.get('/api/tax-report'));ok(await a.get('/api/bootstrap'));
  ok(await a.write('/api/team/me/attendance',{action:'break-end'}));const closed=ok(await a.write('/api/team/me/attendance',{action:'out'})).attendance;assert.equal(closed.id,punch.id);assert.ok(closed.clockOut);
  ok(await f.write('/api/platform/restaurants/'+a.restaurant.id+'/license',{status:'active',validUntil:date(-1)},f.operator,'PATCH'));assert.equal(ok(await a.get('/api/license')).license.effectiveStatus,'expired');no(await a.write('/api/orders',{orderType:'takeaway',items:[{menuItemId:food.id,quantity:1}]}),402);
  ok(await f.write('/api/me/password',{currentPassword:NEXT_PASSWORD,newPassword:'LicenseChanged789!'},a.session));const fresh=await f.login(a.session.user.email,'LicenseChanged789!');assert.equal(fresh.license.effectiveStatus,'expired');ok(await f.get('/api/reports?outletId='+a.outletId,fresh));
  ok(await f.write('/api/platform/restaurants/'+a.restaurant.id+'/license',{status:'active',validUntil:date(1)},f.operator,'PATCH'));ok(await f.write('/api/orders',{outletId:a.outletId,orderType:'takeaway',items:[{menuItemId:food.id,quantity:1}]},fresh));
});

test('legacy local business is explicitly identified without a paid tenant license and retains its pilot controls',async t=>{
  const f=await fixture(t),owner=await f.login('owner@plateora.local','Plateora123!'),license=ok(await f.get('/api/license',owner)).license;assert.equal(license.kind,'legacy-local-pilot');assert.equal(license.status,'legacy');assert.equal(license.writeAllowed,true);
  ok(await f.write('/api/subscription',{outletId:owner.outlets[0].id,plan:'Core',status:'active'},owner));
  no(await f.write('/api/platform/restaurants/'+owner.user.businessId+'/license',{status:'active',validUntil:date(30)},f.operator,'PATCH'),409);
});

test('expired licences permit only existing-intent reconciliation paths while initial-password enforcement stays authoritative',async t=>{
  const f=await fixture(t),a=await f.tenant('Reconcile');
  ok(await f.write('/api/platform/restaurants/'+a.restaurant.id+'/license',{status:'suspended'},f.operator,'PATCH'));
  // No Cashfree routes are installed in this platform-only fixture, so 404
  // proves the exact reconciliation path passed the licence gate, not payment.
  for(const action of ['verify','cancel'])no(await a.write(`/api/orders/missing-order/cashfree/${action}`,{}),404);
  for(const [path,method]of [
    ['/api/orders/missing-order/cashfree','POST'],
    ['/api/orders/missing-order/pay','POST'],
    ['/api/orders/missing-order/cashfree/verify/extra','POST'],
    ['/api/payments/cashfree/verify','POST'],
    ['/api/orders/missing-order/cashfree/cancel-other','POST'],
    ['/api/orders/missing-order/cashfree/verify','PATCH'],
  ])no(await a.write(path,{},method),402);
  const freshRestaurant=await f.provision('InitialReconcile',{status:'suspended'}),fresh=await f.login(freshRestaurant.owners[0].email,FIRST_PASSWORD);
  for(const action of ['verify','cancel'])no(await f.write(`/api/orders/missing-order/cashfree/${action}`,{outletId:freshRestaurant.outlets[0].id},fresh),403);
});

test('public-origin support is explicit, exact, HTTPS-aware and does not permit unrelated Host, Origin or cross-site requests',async t=>{
  assert.equal(resolvePublicOrigin(undefined),null);assert.equal(resolvePublicOrigin('https://plateora.example.test'),'https://plateora.example.test');for(const value of ['https://evil.test/path','http://public.example.test','https://user:pass@public.example.test','*','https://0.0.0.0'])assert.throws(()=>resolvePublicOrigin(value));
  const f=await fixture(t,{platformEnv:{MALAR_PLATFORM_EMAIL:OP_EMAIL,MALAR_PLATFORM_PASSWORD:OP_PASSWORD,MALAR_PUBLIC_ORIGIN:'https://plateora.example.test'}});
  const session=await f.login(OP_EMAIL,OP_PASSWORD,{host:'plateora.example.test',origin:'https://plateora.example.test'});assert.match(session.headers['set-cookie'],/; Secure/);
  no(await f.request('GET','/api/health',undefined,null,{host:'other.example.test'}),403);
  no(await f.request('POST','/api/platform/restaurants',{},session,{host:'plateora.example.test',origin:'https://other.example.test'}),403);
  no(await f.request('POST','/api/platform/restaurants',{},session,{host:'plateora.example.test',origin:'http://plateora.example.test'}),403);
  no(await f.request('POST','/api/platform/restaurants',{},session,{host:'plateora.example.test',origin:'https://plateora.example.test','sec-fetch-site':'cross-site'}),403);
  no(await f.request('POST','/api/platform/restaurants',{},session,{host:'plateora.example.test',origin:'https://plateora.example.test','x-csrf-token':'bad'}),403);
});

test('hosted requests require the HTTPS proxy and retain secure session cookies and CSRF checks',async t=>{
  const host='plateora.example.test';
  const origin=`https://${host}`;
  const f=await fixture(t,{platformEnv:{
    MALAR_PLATFORM_EMAIL:OP_EMAIL,MALAR_PLATFORM_PASSWORD:OP_PASSWORD,
    MALAR_PUBLIC_ORIGIN:origin,MALAR_CADDY_HTTPS:'1',
  }});
  const proxyHeaders={host,origin,'x-forwarded-proto':'https','x-real-ip':'192.0.2.1'};
  const credentials={email:OP_EMAIL,password:OP_PASSWORD};
  ok(await f.request('GET','/api/health'));
  no(await f.request('POST','/api/login',credentials),403);
  no(await f.request('POST','/api/login',credentials,null,{host,origin}),403);
  no(await f.request('POST','/api/login',credentials,null,{...proxyHeaders,'x-forwarded-proto':'http'}),403);
  no(await f.request('POST','/api/login',credentials,null,{...proxyHeaders,origin:'http://localhost:5173'}),403);
  const session=await f.login(OP_EMAIL,OP_PASSWORD,proxyHeaders);
  assert.match(session.headers['set-cookie'],/; HttpOnly; SameSite=Strict; Path=\/; Max-Age=43200; Secure$/);
  assert.equal(session.headers['cache-control'],'no-store');
  no(await f.request('POST','/api/logout',{},session,{...proxyHeaders,'x-csrf-token':''}),403);
  ok(await f.request('POST','/api/logout',{},session,proxyHeaders));
  no(await f.request('GET','/api/me',undefined,session,proxyHeaders),401);
});

test('failed sign-ins are limited per identifier and address across identifiers',async t=>{
  const f=await fixture(t);
  const signIn=(email,password='Incorrect test password')=>f.request('POST','/api/login',{email,password});
  for (let i=0;i<10;i++) no(await signIn('staff@plateora.test'),401);
  no(await signIn('staff@plateora.test'),429);
  for (let i=0;i<40;i++) no(await signIn(`staff-${i}@plateora.test`),401);
  no(await signIn(OP_EMAIL,OP_PASSWORD),429);
});

test('the browser receives approved build files and SPA routes only',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'plateora-public-build-'));
  t.after(async()=>{
    const target=await realpath(directory);
    assert.equal(dirname(target),await realpath(tmpdir()));
    assert.ok(basename(target).startsWith('plateora-public-build-'));
    await rm(target,{recursive:true,force:true});
  });
  await mkdir(join(directory,'assets'));
  await Promise.all([
    writeFile(join(directory,'index.html'),'<main>Plateora</main>'),
    writeFile(join(directory,'plateora-mark.svg'),'<svg/>'),
    writeFile(join(directory,'assets','index-App_01.js'),'export {};'),
    writeFile(join(directory,'assets','font.woff'),'test font'),
    writeFile(join(directory,'assets','index-App_01.js.map'),'test map'),
    writeFile(join(directory,'internal.sqlite'),'test database'),
  ]);
  const f=await fixture(t,{assetsDir:directory});
  const page=await f.request('GET','/orders');
  assert.equal(ok(page).toString(),'<main>Plateora</main>');
  assert.match(page.headers['content-security-policy'],/object-src 'none'/);
  assert.equal(page.headers['referrer-policy'],'no-referrer');
  assert.equal((await f.request('GET','/assets/index-App_01.js')).headers['content-type'],'text/javascript; charset=utf-8');
  assert.equal((await f.request('GET','/assets/font.woff')).headers['content-type'],'font/woff');
  ok(await f.request('GET','/plateora-mark.svg'));
  for (const path of ['/assets/index-App_01.js.map','/internal.sqlite','/server/app.mjs','/assets/missing'])
    no(await f.request('GET',path),404);
});

test('platform migration preserves existing service columns, custom rights, identity links, sessions and foreign keys across reopen',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'plateora-platform-reopen-'));let f,g;
  t.after(async()=>{await f?.app.close();await g?.app.close();const target=await realpath(directory),parent=await realpath(tmpdir());assert.equal(dirname(target),parent);assert.ok(basename(target).startsWith('plateora-platform-reopen-'));await rm(target,{recursive:true,force:true});});
  const path=join(directory,'db.sqlite');f=await fixture(t,{dbPath:path});const a=await f.tenant('Persist');
  ok(await a.write('/api/outlet-settings',{taxConfig:{priceMode:'inclusive',rateSource:'outlet',cgstBps:250,sgstBps:250,gstin:'33AAACB2894G1Z9'},takeawayFulfillment:'counter'},'PATCH'));
  f.app.db.exec("ALTER TABLE users ADD COLUMN custom_security_note TEXT NOT NULL DEFAULT 'keep'; CREATE INDEX users_custom_note ON users(custom_security_note)");
  const sessions=f.app.db.prepare('SELECT id FROM sessions ORDER BY id').all().map(row=>row.id),links=f.app.db.prepare('SELECT * FROM employee_logins ORDER BY user_id').all(),users=f.app.db.prepare('SELECT id,password_hash,permissions_json,custom_security_note FROM users ORDER BY id').all();
  await f.app.close();g=await fixture(t,{dbPath:path});
  assert.deepEqual(g.app.db.prepare('SELECT id,password_hash,permissions_json,custom_security_note FROM users ORDER BY id').all(),users);assert.deepEqual(g.app.db.prepare('SELECT * FROM employee_logins ORDER BY user_id').all(),links);for(const id of sessions)assert.ok(g.app.db.prepare('SELECT id FROM sessions WHERE id=?').get(id));
  const fresh=await g.login(a.session.user.email,NEXT_PASSWORD),boot=ok(await g.get('/api/bootstrap?outletId='+a.outletId,fresh));assert.equal(boot.outlet.taxConfig.priceMode,'inclusive');assert.equal(boot.outlet.takeawayFulfillment,'counter');assert.equal(boot.license.kind,'licensed-tenant');assert.equal(g.app.db.prepare('PRAGMA foreign_key_check').all().length,0);assert.ok(g.app.db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='users_custom_note'").get());
});

test('first platform role migration preserves arbitrary user columns, indexes, triggers and identity foreign keys',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'plateora-platform-first-migration-'));
  let baseline,app;
  t.after(async()=>{baseline?.close();await app?.close();const target=await realpath(directory),parent=await realpath(tmpdir());assert.equal(dirname(target),parent);assert.ok(basename(target).startsWith('plateora-platform-first-migration-'));await rm(target,{recursive:true,force:true});});
  const path=join(directory,'db.sqlite');baseline=openDatabase(path);migrateV02(baseline);migrateRestaurantService(baseline);
  assert.ok(!baseline.prepare("SELECT sql FROM sqlite_master WHERE name='users'").get().sql.includes('platform_admin'));
  baseline.exec("ALTER TABLE users ADD COLUMN custom_security_note TEXT NOT NULL DEFAULT 'preserved'; CREATE INDEX users_custom_note_first ON users(custom_security_note) WHERE active=1; CREATE TABLE users_name_history(user_id TEXT REFERENCES users(id),name TEXT); CREATE TRIGGER users_name_audit_first AFTER UPDATE OF name ON users BEGIN INSERT INTO users_name_history(user_id,name) VALUES (new.id,new.name); END");
  const timestamp=new Date().toISOString(),employeeId=randomUUID();
  baseline.prepare("INSERT INTO employees(id,outlet_id,name,department,job_title,monthly_salary_paise,active) VALUES (?,'outlet-riverside','Linked existing owner','Management','Owner',0,1)").run(employeeId);
  baseline.prepare("INSERT INTO employee_logins(outlet_id,user_id,employee_id,created_at) VALUES ('outlet-riverside','user-owner',?,?)").run(employeeId,timestamp);
  baseline.prepare("INSERT INTO employee_login_history(outlet_id,user_id,employee_id,created_at) VALUES ('outlet-riverside','user-owner',?,?)").run(employeeId,timestamp);
  baseline.prepare("INSERT INTO sessions(id,user_id,csrf_token,expires_at) VALUES ('old-session','user-owner','old-csrf',?)").run(Date.now()+3600000);
  const owner=baseline.prepare("SELECT * FROM users WHERE id='user-owner'").get(),links=baseline.prepare('SELECT * FROM employee_logins').all();
  baseline.close();baseline=null;
  app=createApp({dbPath:path,platformEnv:{MALAR_PLATFORM_EMAIL:OP_EMAIL,MALAR_PLATFORM_PASSWORD:OP_PASSWORD}});
  assert.deepEqual({...app.db.prepare("SELECT * FROM users WHERE id='user-owner'").get()},{...owner,must_change_password:0,username:'owner'});
  assert.deepEqual(app.db.prepare('SELECT * FROM employee_logins').all(),links);
  assert.ok(app.db.prepare("SELECT 1 FROM sessions WHERE id='old-session'").get());
  assert.ok(app.db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='users_custom_note_first'").get());
  assert.ok(app.db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='users_name_audit_first'").get());
  app.db.prepare("UPDATE users SET name='Updated after platform migration' WHERE id='user-owner'").run();
  assert.equal(app.db.prepare("SELECT name FROM users_name_history WHERE user_id='user-owner'").get().name,'Updated after platform migration');
  assert.equal(app.db.prepare('PRAGMA foreign_key_check').all().length,0);
});


test('restaurant-only provisioning retires other workspace accounts without deleting records',async t=>{
  const f=await fixture(t);
  no(await f.provisionRequest('UnsupportedShop',{}, {businessTemplate:'retail'}),400);
  const existing=await f.provision('Archived');
  const active=await f.tenant('Restaurant');
  const ownerSession=await f.login(existing.owners[0].email,FIRST_PASSWORD);
  f.app.db.prepare('UPDATE businesses SET workspace_config=? WHERE id=?').run(JSON.stringify({template:'retail'}),existing.id);
  const list=ok(await f.get('/api/platform/restaurants'));
  assert.ok(!list.restaurants.some(restaurant=>restaurant.id===existing.id));
  assert.ok(list.restaurants.some(restaurant=>restaurant.id===active.restaurant.id));
  const summary=ok(await f.get('/api/platform/dashboard'));
  assert.ok(!summary.restaurants.some(restaurant=>restaurant.id===existing.id));
  no(await f.get('/api/session',ownerSession),401);
  no(await f.request('POST','/api/login',{email:existing.owners[0].email,password:FIRST_PASSWORD}),403);
  no(await f.get('/api/platform/restaurants/'+existing.id+'/overview'),404);
  ok(await f.get('/api/session',active.session));
  assert.ok(f.app.db.prepare('SELECT 1 FROM businesses WHERE id=?').get(existing.id));
});
