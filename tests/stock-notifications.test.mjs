import test from "node:test";
import assert from "node:assert/strict";
import { day, denied, fixture, ok } from "./service-fixture.mjs";

test("received purchases increase stock, open orders reduce availability, and settlement consumes once", async t => {
  const f = await fixture(t);
  const chicken = ok(await f.write("/api/inventory/materials", {
    name: "Chicken", unit: "kg", minimumMilli: 49800,
  })).material;
  const supplier = ok(await f.write("/api/suppliers", {name:"Chicken supplier"})).supplier;
  const purchase = ok(await f.write("/api/purchase-orders", {
    supplierId: supplier.id,
    reference: "CH-50",
    items: [{materialId:chicken.id,quantityMilli:50000,unitCostPaise:20000}],
  })).purchaseOrder;
  await f.write(`/api/purchase-orders/${purchase.id}/receive`, {paidPaise:0}).then(ok);
  const dish = ok(await f.write("/api/menu", {name:"Butter chicken",category:"Main",pricePaise:25000})).item;
  const recipe = {
    menuItemId: dish.id, ingredients: [{ materialId: chicken.id, quantityMilli: 250 }],
    createOnly: true, commandId: "new-chicken-recipe",
  };
  await f.write("/api/inventory/recipes", recipe).then(ok);
  await f.write("/api/inventory/recipes", recipe).then(ok);
  denied(await f.write("/api/inventory/recipes", { ...recipe, commandId: "duplicate-chicken-recipe" }), 409);
  const place = async () => ok(await f.write("/api/orders", {
    orderType:"takeaway", items:[{menuItemId:dish.id,quantity:1}],
  })).order;
  const stock = async () => ok(await f.get("/api/inventory")).materials.find(row => row.id === chicken.id);
  const feed = async () => ok(await f.get("/api/bootstrap")).notifications;
  assert.equal((await stock()).availableMilli, 50000);
  assert.ok((await feed()).some(item => item.kind === "purchase" && item.amountPaise === 1000000));

  const first = await place();
  assert.equal((await stock()).stockMilli, 50000);
  assert.equal((await stock()).committedMilli, 250);
  assert.equal((await stock()).availableMilli, 49750);
  assert.ok((await feed()).some(item => item.kind === "stock" && item.availableMilli === 49750));
  const second = await place();
  await f.write(`/api/orders/${second.id}/cancel`).then(ok);
  assert.equal((await stock()).availableMilli, 49750);
  await f.write(`/api/orders/${first.id}/pay`, {method:"cash"}).then(ok);
  assert.equal((await stock()).stockMilli, 49750);
  assert.equal((await stock()).committedMilli, 0);
  assert.equal((await stock()).availableMilli, 49750);
});

test("manual stock receives purchases, ignores recipe deductions and records usage once", async t => {
  const f = await fixture(t);
  const salt = ok(await f.write("/api/inventory/materials", {
    name: "Salt", unit: "pack", minimumMilli: 19000,
  })).material;
  assert.equal(salt.trackingMode, "automatic");
  await f.write(`/api/inventory/materials/${salt.id}`, {
    trackingMode: "manual", expectedTrackingMode: "automatic", minimumMilli: 19000, unitCostPaise: 0,
  }, f.owner, "PATCH").then(ok);
  const supplier = ok(await f.write("/api/suppliers", { name: "Grocer" })).supplier;
  const purchase = ok(await f.write("/api/purchase-orders", {
    supplierId: supplier.id, reference: "SALT-20",
    items: [{ materialId: salt.id, quantityMilli: 20000, unitCostPaise: 1500 }],
  })).purchaseOrder;
  await f.write(`/api/purchase-orders/${purchase.id}/receive`, { paidPaise: 0 }).then(ok);
  const inventory = () => f.get("/api/inventory").then(ok);
  const stock = async () => (await inventory()).materials.find(row => row.id === salt.id);
  assert.equal((await stock()).stockMilli, 20000);
  const dish = ok(await f.write("/api/menu", { name: "Mushroom curry", category: "Main", pricePaise: 20000 })).item;
  await f.write("/api/inventory/recipes", {
    menuItemId: dish.id, ingredients: [{ materialId: salt.id, quantityMilli: 10 }],
  }).then(ok);
  const order = ok(await f.write("/api/orders", {
    orderType: "takeaway", items: [{ menuItemId: dish.id, quantity: 3 }],
  })).order;
  assert.equal((await stock()).committedMilli, 0);
  await f.write(`/api/orders/${order.id}/pay`, { method: "cash" }).then(ok);
  assert.equal((await stock()).stockMilli, 20000);

  const usage = { commandId: "one-salt-packet", materialId: salt.id, type: "manual_usage", quantityMilli: 1000, note: "Opened for prep" };
  const cashier = await f.staff();
  denied(await f.write("/api/inventory/movements", usage, cashier.session), 403);
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = ok(await f.write("/api/inventory/movements", usage));
    assert.equal(result.material.stockMilli, 19000);
  }
  const usageMovements = (await inventory()).movements.filter(row => row.type === "manual_usage");
  assert.equal(usageMovements.length, 1);
  assert.equal(usageMovements[0].costPaise, 1500);
  denied(await f.write("/api/inventory/movements", { ...usage, commandId: "too-many-packets", quantityMilli: 20000 }), 409);
  assert.equal((await stock()).stockMilli, 19000);
  const feed = ok(await f.get("/api/bootstrap")).notifications;
  assert.ok(feed.some(item => item.kind === "stock" && item.availableMilli === 19000));
});

test("announcements stay in their outlet and leave updates stay with the employee and reviewers", async t => {
  const f = await fixture(t);
  const employee = await f.employee();
  const cashier = await f.staff();
  const otherWorker = await f.staff();
  await f.link(employee.id,cashier.user.id).then(ok);
  const message = {title:"Shift briefing",message:"Meet at the counter at 5 pm."};
  denied(await f.write("/api/notifications/announcements",message,cashier.session),403);
  await f.write("/api/notifications/announcements",message).then(ok);
  const ownFeed = async () => ok(await f.get("/api/bootstrap",cashier.session)).notifications;
  assert.ok((await ownFeed()).some(item => item.kind === "announcement" && item.title === message.title));
  const announcement = (await ownFeed()).find(item => item.title === message.title);
  const read = () => f.write("/api/notifications/read", {ids: [announcement.id, "announcement:missing"]}, cashier.session).then(ok);
  assert.deepEqual(await read(), {readIds: [announcement.id]});
  assert.deepEqual(await read(), {readIds: [announcement.id]});
  assert.equal((await ownFeed()).find(item => item.id === announcement.id).read, true);
  const serverFeed = ok(await f.get("/api/notifications", cashier.session)).notifications;
  assert.equal(serverFeed.find(item => item.id === announcement.id).read, true);
  assert.equal(ok(await f.get("/api/notifications", otherWorker.session)).notifications.find(item => item.id === announcement.id).read, false);
  denied(await f.write("/api/notifications/read", {ids: []}, cashier.session), 400);
  denied(await f.write("/api/notifications/read", {outletId: f.otherOutletId, ids: [announcement.id]}, cashier.session), 403);
  const otherOutlet = ok(await f.get("/api/bootstrap",f.owner,{outletId:f.otherOutletId}));
  assert.ok(!otherOutlet.notifications.some(item => item.kind === "announcement" && item.title === message.title));

  const leave = ok(await f.write("/api/team/leaves",{employeeId:employee.id,from:day(4),to:day(4),reason:"Private reason"},cashier.session)).leave;
  assert.ok((await ownFeed()).some(item => item.id === `leave:${leave.id}:pending`));
  assert.ok(ok(await f.get("/api/bootstrap")).notifications.some(item => item.id === `leave:${leave.id}:pending`));
  assert.ok(!ok(await f.get("/api/bootstrap",otherWorker.session)).notifications.some(item => item.kind === "leave"));
  await f.write(`/api/team/leaves/${leave.id}`,{status:"approved"},f.owner,"PATCH").then(ok);
  const approved = (await ownFeed()).find(item => item.id === `leave:${leave.id}:approved`);
  assert.equal(approved?.destination, "my-attendance");
  assert.doesNotMatch(JSON.stringify(approved), /Private reason/);
});

test("kitchen alerts remain counted while preparing and clear after completion", async t => {
  const f=await fixture(t);
  const chef=await f.staff({role:"chef"});
  const attendanceOnly=await f.staff({role:"staff",permissions:{}});
  const dish=ok(await f.write("/api/menu",{name:"Cooked alert dish",category:"Main",pricePaise:9500,preparationMode:"kitchen"})).item;
  const table=ok(await f.get("/api/bootstrap")).tables[0];
  const place=async (extra={})=>ok(await f.write("/api/orders",{
    orderType:"dine-in",tableId:table.id,items:[{menuItemId:dish.id,quantity:1}],...extra,
  })).order;
  const first=await place();
  const second=await place({newTableBill:true});
  const ids=new Set([first,second].map(order=>"kitchen:"+order.kitchenTickets[0].id));
  const alerts=async (session=chef.session,params={})=>ok(await f.get("/api/notifications",session,params)).notifications.filter(item=>ids.has(item.id));
  assert.equal((await alerts()).length,2);
  assert.equal((await alerts(attendanceOnly.session)).length,0);
  assert.equal((await alerts(f.owner,{outletId:f.otherOutletId})).length,0);
  const ticket=first.kitchenTickets[0];
  const id="kitchen:"+ticket.id;
  assert.deepEqual(ok(await f.write("/api/notifications/read",{ids:[id]},chef.session)),{readIds:[]});
  await f.write("/api/kitchen/"+ticket.id,{status:"preparing"},chef.session).then(ok);
  assert.equal((await alerts()).length,2);
  const active=(await alerts()).find(item=>item.id===id);
  assert.equal(active.read,false);
  assert.equal(active.title,"Kitchen ticket in progress");
  await f.write("/api/kitchen/"+ticket.id,{status:"ready",complete:true},chef.session).then(ok);
  assert.deepEqual((await alerts()).map(item=>item.id),["kitchen:"+second.kitchenTickets[0].id]);
});
