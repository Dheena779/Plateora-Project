import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,ok,denied,day} from './service-fixture.mjs';
import {exportTenant,applyTenantSnapshot} from '../server/tenant-snapshot.mjs';

async function worker(f){const e=await f.employee(),staff=await f.staff({role:'chef'});ok(await f.link(e.id,staff.user.id));return {e,...staff};}
test('instant tickets require receipt, record answers and chat, close and reopen without losing history',async t=>{
 const f=await fixture(t,':memory:',{taskOptions:{autoStart:false}}),a=await worker(f),b=await worker(f);
 let task=ok(await f.write('/api/tasks/workspace/tasks',{title:'Opening checks',ticketType:'instant',completionPolicy:'auto',assigneeIds:[a.e.id],checklist:[{id:'cash',label:'Opening cash',answerType:'money',required:true}]})).task;
 const base='/api/tasks/workspace/tasks/'+task.id;
 async function change(op,body,session=a.session){const response=await f.write(base+'/'+op,{revision:task.revision,...body},session);if(response.status===200)task=response.body.task;return response;}
 denied(await f.get(base,b.session),403);
 denied(await change('status',{status:'in_progress'}),409);
 denied(await change('checklist',{stepId:'cash',done:true,value:'100'}),409);
 ok(await change('acknowledge',{}));assert.equal(task.status,'acknowledged');
 denied(await change('acknowledge',{}),409);
 ok(await change('status',{status:'in_progress'}));
 denied(await change('status',{status:'done'}),409);
 denied(await change('checklist',{stepId:'cash',done:true,value:-1}),400);
 ok(await change('checklist',{stepId:'cash',done:true,value:'1200.50'}));
 ok(await change('comment',{message:'Cash counted and counter ready'}));
 ok(await change('status',{status:'done'}));assert.equal(task.status,'closed');assert.ok(task.closedAt);
 denied(await change('checklist',{stepId:'cash',done:false}),409);
 denied(await change('status',{status:'assigned',reason:'Recount'}),403);
 ok(await change('status',{status:'assigned',reason:'Manager requests recount'},f.owner));assert.equal(task.status,'assigned');assert.equal(task.closedAt,null);assert.equal(task.checklist[0].value,'');
 const detail=ok(await f.get(base,a.session));assert.ok(detail.events.some(e=>e.kind==='closed'));assert.ok(detail.events.some(e=>e.kind==='comment'));
 assert.equal(ok(await f.get('/api/tasks/workspace',b.session)).tasks.length,0);
});
test('manager review closes a completed ticket; assignments need linked active logins',async t=>{
 const f=await fixture(t),a=await worker(f),unlinked=await f.employee();
 denied(await f.write('/api/tasks/workspace/tasks',{title:'Unlinked',ticketType:'instant',assigneeIds:[unlinked.id]}),409);
 denied(await f.write('/api/tasks/workspace/tasks',{title:'No recipient',ticketType:'instant'}),400);
 let task=ok(await f.write('/api/tasks/workspace/tasks',{title:'Repair check',ticketType:'instant',completionPolicy:'review',assigneeIds:[a.e.id]})).task;
 const path='/api/tasks/workspace/tasks/'+task.id;
 for(const [op,body] of [['acknowledge',{}],['status',{status:'in_progress'}],['status',{status:'done'}]])task=ok(await f.write(path+'/'+op,{revision:task.revision,...body},a.session)).task;
 assert.equal(task.status,'done');denied(await f.write(path+'/status',{revision:task.revision,status:'verified'},a.session),403);
 task=ok(await f.write(path+'/status',{revision:task.revision,status:'verified'})).task;assert.equal(task.status,'closed');
});
test('routine clock creates once at India time, catches up, pauses, resumes and survives snapshots',async t=>{
 const date=day(0);let now=Date.parse(date+'T07:59:00+05:30');
 const f=await fixture(t,':memory:',{taskOptions:{autoStart:false,now:()=>now}}),a=await worker(f);
 const rule=ok(await f.write('/api/tasks/workspace/schedules',{title:'Daily cleaning',ticketType:'routine',automatic:true,completionPolicy:'auto',assigneeIds:[a.e.id],frequency:'daily',from:date,createTime:'08:00',startTime:'08:30',dueTime:'09:00',checklist:[{label:'Wash vessels'}]}));
 assert.equal(f.app.runTaskAutomation().generated,0);
 now=Date.parse(date+'T08:00:00+05:30');assert.equal(f.app.runTaskAutomation().generated,1);assert.equal(f.app.runTaskAutomation().generated,0);
 let list=ok(await f.get('/api/tasks/workspace',a.session)).tasks;assert.equal(list.length,1);assert.equal(list[0].occurrenceDate,date);assert.equal(list[0].startAt,new Date(date+'T08:30:00+05:30').toISOString());
 now+=2*86400000;assert.equal(f.app.runTaskAutomation().generated,2);
 ok(await f.write('/api/tasks/workspace/schedules/'+rule.id,{active:false}));now+=2*86400000;assert.equal(f.app.runTaskAutomation().generated,0);
 ok(await f.write('/api/tasks/workspace/schedules/'+rule.id,{active:true}));assert.equal(f.app.runTaskAutomation().generated,1);assert.equal(f.app.runTaskAutomation().generated,0);
 const user=f.app.db.prepare('SELECT * FROM users WHERE id=?').get(f.owner.user.id);const snapshot=exportTenant(f.app.db,user.business_id);applyTenantSnapshot(f.app.db,snapshot,{businessId:user.business_id});assert.equal(f.app.runTaskAutomation().generated,0);
 assert.equal(snapshot.tables.task_schedules[0].automatic,1);
 denied(await f.write('/api/tasks/workspace/schedules/'+rule.id,{active:false},a.session),403);
});
test('automatic routines honour current employee state and creator permissions instead of bypassing access',async t=>{
 const date=day(0),f=await fixture(t,':memory:',{taskOptions:{autoStart:false,now:()=>Date.parse(date+'T10:00:00+05:30')}}),a=await worker(f);
 const rule=ok(await f.write('/api/tasks/workspace/schedules',{title:'Access check',ticketType:'routine',automatic:true,assigneeIds:[a.e.id],frequency:'daily',from:date,createTime:'08:00'}));
 f.app.db.prepare('UPDATE employees SET active=0 WHERE id=?').run(a.e.id);
 assert.equal(f.app.runTaskAutomation().generated,0);
 let row=f.app.db.prepare('SELECT * FROM task_schedules WHERE id=?').get(rule.id);assert.match(row.last_error,/active/i);assert.equal(row.last_generated_date,null);
 f.app.db.prepare('UPDATE employees SET active=1 WHERE id=?').run(a.e.id);assert.equal(f.app.runTaskAutomation().generated,1);
});
test('dashboard range uses selected bills and rejects invalid/reversed periods',async t=>{
 const f=await fixture(t),date=day(0);
 const result=ok(await f.get('/api/reports',f.owner,{from:date,to:date}));assert.equal(result.daily.length,1);assert.equal(result.period.from,date);assert.ok(result.periodSummary);
 denied(await f.get('/api/reports',f.owner,{from:'2026-02-30',to:date}),400);
 denied(await f.get('/api/reports',f.owner,{from:date,to:day(-1)}),400);
});
