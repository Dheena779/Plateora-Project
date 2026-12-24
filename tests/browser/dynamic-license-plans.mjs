import assert from "node:assert/strict";
import {resolve} from "node:path";
import {chromium,expect} from "@playwright/test";
import {fixture} from "../service-fixture.mjs";
const cleanup=[];
const f=await fixture({after:callback=>cleanup.push(callback)},":memory:",{
  assetsDir:resolve("dist"),platformEnv:{MALAR_PLATFORM_EMAIL:"licence-ui@qa.test",MALAR_PLATFORM_PASSWORD:"LicenceOwner123!"},
});
const browser=await chromium.launch({executablePath:"C:/Program Files/Google/Chrome/Application/chrome.exe"});
try {
  await new Promise(done=>f.app.server.listen(0,"127.0.0.1",done));
  const base="http://127.0.0.1:"+f.app.server.address().port;
  const page=await browser.newPage({viewport:{width:1359,height:722}});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  async function login(p, username,password) {
    await p.goto(base);
    await p.getByLabel("Username",{exact:true}).fill(username);
    await p.getByLabel("Password",{exact:true}).fill(password);
    await p.getByRole("button",{name:"Sign in",exact:true}).click();
  }
  await login(page,"licence-ui","LicenceOwner123!");
  const nav=page.getByRole("navigation",{name:"Master navigation"});
  await nav.getByRole("button",{name:"Licence management",exact:true}).click();
  await page.getByRole("button",{name:"Create licence plan",exact:true}).click();
  for(const [field,value] of [["Licence name","Basic UI"],["Licence code","BASIC-UI"],["1 month price (₹)","490"],["3 months price (₹)","1350"],["Trial period (days)","7"]])
    await page.getByLabel(field,{exact:true}).fill(value);
  await page.getByRole("searchbox",{name:"Search modules and features"}).fill("counter");
  await page.getByRole("checkbox",{name:/Counter service/}).check();
  await page.getByRole("button",{name:"Save licence plan",exact:true}).click();
  await expect(page.getByRole("cell",{name:"Basic UI BASIC-UI",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Edit Basic UI",exact:true}).click();
  await page.getByLabel("Licence code",{exact:true}).fill("BASIC-NEW");
  await page.getByRole("button",{name:"Preview changes",exact:true}).click();
  await expect(page.getByText("0 assigned restaurants", {exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Save licence plan",exact:true}).click();

  await nav.getByRole("button",{name:"Restaurants",exact:true}).click();
  await page.getByRole("button",{name:"Create account",exact:true}).click();
  const modal=page.getByRole("dialog",{name:"Create restaurant account"});
  await modal.getByLabel("Licence plan",{exact:true}).selectOption("BASIC-NEW");
  await expect(modal.getByText(/2 enabled/)).toBeVisible();
  await modal.getByLabel("Subscription term",{exact:true}).selectOption("3");
  await expect(modal.getByText(/Subscription price.*1,350/)).toBeVisible();
  for(const [field,value] of [["Restaurant business name","Basic UI restaurant"],["Owner full name","Test owner"],
    ["Owner username","ui-basic-owner"],["Initial owner password","InitialUiBasic123!"],["First outlet name","Main"],["Unique outlet code","BASIC-UI"]])
    await modal.getByLabel(field,{exact:true}).fill(value);
  await modal.getByRole("button",{name:"Save restaurant account",exact:true}).click();
  await expect(page.getByRole("button",{name:"Basic UI restaurant",exact:true})).toBeVisible();

  const owner=await browser.newPage({viewport:{width:1359,height:722}});
  owner.on("pageerror",error=>errors.push(error.message));
  await login(owner,"ui-basic-owner","InitialUiBasic123!");
  await owner.getByLabel("Current password",{exact:true}).fill("InitialUiBasic123!");
  await owner.getByLabel("New password",{exact:true}).fill("ChosenUiBasic123!");
  await owner.getByLabel("Confirm new password",{exact:true}).fill("ChosenUiBasic123!");
  await owner.getByRole("button",{name:"Save password",exact:true}).click();
  const ownerNav=owner.getByRole("navigation",{name:"Main navigation"});
  await ownerNav.getByRole("button",{name:"Inventory",exact:true}).click();
  await expect(owner.getByText("Your current restaurant licence does not include access to this feature.",{exact:true})).toBeVisible();

  await nav.getByRole("button",{name:"Licence management",exact:true}).click();
  await page.getByRole("button",{name:"Customer assignments",exact:true}).click();
  const row=page.getByRole("row").filter({hasText:"Basic UI restaurant"});
  await row.getByRole("button",{name:"Manage licence",exact:true}).click();
  const manage=page.getByRole("dialog",{name:"Manage licence · Basic UI restaurant"});
  await manage.getByLabel("Licence plan",{exact:true}).selectOption("Growth");
  await manage.getByRole("button",{name:"Save licence",exact:true}).click();
  await expect(row.getByText("Standard",{exact:true})).toBeVisible();
  await expect(owner.getByRole("heading",{name:"Inventory",exact:true})).toBeVisible();
  await expect(owner.getByRole("button",{name:"Refresh Inventory",exact:true})).toBeVisible();
  assert.deepEqual(errors,[]);
  console.log("Passed plan creation, impact preview, account assignment, locked view and live upgrade");
} finally {
  await browser.close();
  for(const callback of cleanup.reverse()) await callback();
}

