import test from "node:test";
import assert from "node:assert/strict";
import { fixture, ok, denied, day } from "./service-fixture.mjs";

test("licence plans control tenant features and can be edited, reassigned, suspended and renewed", async t => {
  const f=await fixture(t,":memory:",{platformEnv:{
    MALAR_PLATFORM_EMAIL:"licences@qa.test", MALAR_PLATFORM_PASSWORD:"OperatorLicence123!",
  }});
  const admin=await f.login("licences@qa.test","OperatorLicence123!");
  const path="/api/platform/license-plans";
  const {features,plans}=ok(await f.get(path,admin));
  assert.ok(features.length>20);
  assert.ok(plans.find(plan=>plan.name==="Standard").features.inventory);
  await denied(await f.get(path),403);

  async function createPlan(code,name,featureIds,extra={}) {
    return ok(await f.write(path,{code,name,featureIds,pricePaise:120000,billingCycle:"monthly",
      active:true,...extra},admin)).plan;
  }
  const basic=await createPlan("BASIC","Basic",["billing","counter_service","multiple_outlets","staff"],
    {trialDays:7,limits:{outlets:1,staff:1}});
  let standard=await createPlan("STANDARD-PLUS","Standard Plus",["billing","inventory","cooking","reports"]);
  const premium=await createPlan("PREMIUM","Premium",features.map(feature=>feature.id),{expiryPolicy:"locked",billingCycle:"lifetime"});
  assert.equal(Object.values(premium.features).filter(Boolean).length,features.length);
  await denied(await f.write(path,{...basic},admin),409);

  async function onboard(code,plan,status="active") {
    const email=code.toLowerCase()+"@qa.test", initialPassword="InitialLicense123!", password="ChosenLicense123!";
    const {restaurant}=ok(await f.write("/api/platform/restaurants",{
      businessName:code,ownerName:code+" owner",ownerEmail:email,initialPassword,outletName:code+" outlet",
      outletCode:code,license:{plan,status},
    },admin));
    let session=await f.login(email,initialPassword);
    ok(await f.write("/api/me/password",{currentPassword:initialPassword,newPassword:password},session));
    session=await f.login(email,password);
    return {restaurant,session,outletId:restaurant.outlets[0].id};
  }
  const first=await onboard("BASIC-QA",basic.code,"trial"), second=await onboard("PREM-QA",premium.code);
  assert.equal(first.restaurant.license.status,"trial");
  assert.equal(first.restaurant.license.validUntil,day(6));
  assert.equal(second.restaurant.license.validUntil,"9999-12-31");
  const get=(tenant,route)=>f.get(route,tenant.session,{outletId:tenant.outletId});
  const patch=license=>f.write("/api/platform/restaurants/"+first.restaurant.id+"/license",{license},admin,"PATCH");
  const updatePlan=(record,featureIds,extra={})=>f.write(path+"/"+record.code,{...record,featureIds,...extra},admin,"PATCH");
  await denied(await get(first,"/api/inventory"),403);
  await denied(await get(first,"/api/reports"),403);
  await denied(await f.get("/api/bootstrap",first.session,{outletId:second.outletId}),403);
  await denied(await f.write(path,{...basic},first.session),403);
  const boot=ok(await get(first,"/api/bootstrap"));
  assert.equal(boot.user.planAccess.features.billing,true);
  assert.equal(boot.user.planAccess.features.inventory,false);
  assert.equal(boot.user.planAccess.limits.outlets,1);
  await denied(await f.write("/api/outlets",{code:"LIMIT-QA",name:"Extra"},first.session),409);
  for(const [email,status] of [["staff-one@qa.test",200],["staff-two@qa.test",409]]) {
    const response=await f.write("/api/staff",{outletId:first.outletId,name:"Worker",email,password:"StaffQA123!",role:"cashier",
      outletIds:[first.outletId],permissions:{},createEmployee:false},first.session);
    assert.equal(response.status,status,JSON.stringify(response.body));
  }
  ok(await get(second,"/api/inventory"));

  const assigned=ok(await patch({plan:standard.code,status:"active"})).license;
  assert.equal(assigned.validUntil,first.restaurant.license.validUntil);
  ok(await get(first,"/api/inventory"));
  const added=ok(await updatePlan(standard,["reports","billing","purchases"])).plan;
  await denied(await get(first,"/api/inventory"),403);
  await denied(await get(first,"/api/inventory/cooking"),403);
  await denied(await updatePlan(standard,["inventory"]),409);
  standard=added;

  ok(await patch({overrides:{inventory:true}}));
  ok(await get(first,"/api/inventory"));
  await denied(await get(first,"/api/inventory/cooking"),403);
  assert.equal(ok(await get(first,"/api/license")).license.overrides.inventory,true);
  ok(await updatePlan(standard,standard.featureIds,{active:false}));
  assert.equal(ok(await get(first,"/api/license")).license.effectiveStatus,"suspended");
  await denied(await f.write("/api/orders",{outletId:first.outletId},first.session),402);

  const unrestricted=ok(await patch({plan:premium.code,status:"active",overrides:{},validUntil:day(4)})).license;
  assert.equal(unrestricted.planName,"Premium");
  ok(await get(first,"/api/inventory"));
  ok(await patch({status:"cancelled"}));
  await denied(await get(first,"/api/inventory"),403);
  assert.ok(ok(await get(first,"/api/bootstrap")).user.planAccess.features.inventory===false);
  ok(await patch({status:"active",termMonths:1}));
  ok(await get(first,"/api/inventory"));
  assert.ok(!!ok(await get(second,"/api/license")).license.features.inventory);
});

test("renamed codes keep assignments and each selected term saves its configured price", async t => {
  const f=await fixture(t,":memory:",{platformEnv:{
    MALAR_PLATFORM_EMAIL:"terms@qa.test",MALAR_PLATFORM_PASSWORD:"TermsOperator123!",
  }});
  const admin=await f.login("terms@qa.test","TermsOperator123!");
  const path="/api/platform/license-plans";
  const body={code:"BASIC-TERM",name:"Basic",featureIds:["billing"],billingCycle:"monthly",active:true,
    termPrices:{1:49000,3:135000,6:249000,12:470000}};
  const created=ok(await f.write(path,body,admin)).plan;
  assert.equal(created.pricePaise,49000);
  const {restaurant}=ok(await f.write("/api/platform/restaurants",{
    businessName:"Paid term",ownerName:"Test owner",ownerEmail:"paid-term@qa.test",
    initialPassword:"TermOwner123!",outletName:"Main",outletCode:"PAID-TERM",
    license:{plan:created.code,termMonths:3,termPricePaise:1},
  },admin));
  assert.equal(restaurant.license.termMonths,3);
  assert.equal(restaurant.license.termPricePaise,135000);
  const {plan}=ok(await f.write(path+"/"+created.code,{...created,code:"BASIC-PRICED"},admin,"PATCH"));
  const {restaurants}=ok(await f.get("/api/platform/restaurants",admin));
  const assigned=restaurants.find(row=>row.id===restaurant.id).license;
  assert.equal(assigned.plan,plan.code);
  assert.equal(assigned.termPricePaise,135000);
  assert.equal(assigned.validUntil,restaurant.license.validUntil);
  assert.equal(ok(await f.get(path,admin)).plans.find(row=>row.code===plan.code).assignedCustomers,1);
  await denied(await f.write(path+"/"+plan.code,{...plan,code:"Growth"},admin,"PATCH"),409);
  await denied(await f.write(path,{...body,termPrices:{1:1}},admin),409);
  const {license}=ok(await f.write("/api/platform/restaurants/"+restaurant.id+"/license",{
    license:{plan:created.code,termMonths:6},
  },admin,"PATCH"));
  assert.equal(license.plan,plan.code);
  assert.equal(license.termMonths,6);
  assert.equal(license.termPricePaise,249000);
});
