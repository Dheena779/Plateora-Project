import { SUBSCRIPTION_TERMS } from './subscription-term.mjs';
import {FEATURE_REGISTRY, featureIds, resolveFeatures, STANDARD_PLAN, standardPlanCode} from "./plan-features.mjs";

const cycles = {monthly:1, quarterly:3, yearly:12, lifetime:null};
export const LIFETIME_END = "9999-12-31";
const limitsFrom = row => ({outlets:row.outlet_limit, staff:row.staff_limit});

export function migrateLicensePlans(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS license_plans (
    code TEXT PRIMARY KEY COLLATE NOCASE, name TEXT NOT NULL, description TEXT NOT NULL,
    price_paise INTEGER NOT NULL, billing_cycle TEXT NOT NULL, validity_months INTEGER,
    trial_days INTEGER, active INTEGER NOT NULL, feature_json TEXT NOT NULL,
    expiry_policy TEXT NOT NULL DEFAULT 'read_only', outlet_limit INTEGER, staff_limit INTEGER,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  db.exec("CREATE TABLE IF NOT EXISTS license_plan_aliases (code TEXT PRIMARY KEY COLLATE NOCASE, target_code TEXT NOT NULL)");
  if (!db.prepare("PRAGMA table_info(license_plans)").all().some(column=>column.name==="term_prices"))
    db.exec("ALTER TABLE license_plans ADD COLUMN term_prices TEXT NOT NULL DEFAULT '{}'");
  const columns = db.prepare("PRAGMA table_info(business_licenses)").all();
  for (const [key, type] of [["starts_on","TEXT"],["feature_overrides","TEXT NOT NULL DEFAULT '{}'"],["replica_plan","TEXT"],["term_months","INTEGER"],["term_price_paise","INTEGER"]]) {
    if (!columns.some(row => row.name === key)) db.exec("ALTER TABLE business_licenses ADD COLUMN "+key+" "+type);
  }
  const stamp = new Date().toISOString();
  if (!db.prepare("SELECT 1 FROM license_plan_aliases WHERE code=?").get(STANDARD_PLAN)) db.prepare(`INSERT OR IGNORE INTO license_plans
    (code,name,description,price_paise,billing_cycle,validity_months,trial_days,active,feature_json,created_at,updated_at)
    VALUES (?,?,?,?,?,?,NULL,1,?,?,?)`).run(STANDARD_PLAN,"Standard","Includes all restaurant features.",0,"monthly",1,
      JSON.stringify(featureIds),stamp,stamp);
}

export function createLicensePlans({db, fail, text, stamp}) {
  const codeFor = value => {
    const code=standardPlanCode(value) || value;
    return db.prepare("SELECT target_code FROM license_plan_aliases WHERE code=?").get(code)?.target_code ?? code;
  };
  function shape(row, assignedCustomers = 0) {
    if (!row) return null;
    const featureIds = JSON.parse(row.feature_json);
    return {
      code:row.code, name:row.name, description:row.description, pricePaise:row.price_paise,
      billingCycle:row.billing_cycle, validityMonths:row.validity_months, trialDays:row.trial_days, termPrices:JSON.parse(row.term_prices??"{}"),
      active:!!row.active, featureIds, features:resolveFeatures(featureIds), expiryPolicy:row.expiry_policy,
      limits:limitsFrom(row), createdAt:row.created_at, updatedAt:row.updated_at, assignedCustomers,
    };
  }
  const builtin = () => ({
    code:STANDARD_PLAN,name:"Standard",description:"Includes all restaurant features.",
    price_paise:0,billing_cycle:"monthly",validity_months:1,trial_days:null,active:1,
    feature_json:JSON.stringify(featureIds),expiry_policy:"read_only",outlet_limit:null,staff_limit:null,
    created_at:db.prepare("SELECT created_at FROM businesses ORDER BY created_at LIMIT 1").get()?.created_at??stamp(),
    updated_at:null,
  });
  function get(code) {
    if (typeof code !== "string") return null;
    const key=codeFor(code);
    return shape(db.prepare("SELECT * FROM license_plans WHERE code=?").get(key) ??
      (key===STANDARD_PLAN?builtin():null));
  }
  const assignments = () => db.prepare("SELECT business_id,plan FROM business_licenses").all();
  function catalog() {
    const rows = assignments();
    const stored=db.prepare("SELECT * FROM license_plans ORDER BY created_at, name").all();
    if (codeFor(STANDARD_PLAN)===STANDARD_PLAN && !stored.some(plan=>plan.code===STANDARD_PLAN)) stored.unshift(builtin());
    return {features:FEATURE_REGISTRY, plans:stored.map(row =>
      shape(row, rows.filter(x => String(codeFor(x.plan)).toLowerCase() === row.code.toLowerCase()).length))};
  }
  function optionalInt(value, min, max, label) {
    if (value == null) return null;
    if (!Number.isSafeInteger(value) || value < min || value > max) fail(400,"Enter a valid "+label+".");
    return value;
  }
  function validate(body, existing) {
    const requested = text(body.code??existing?.code,"plan code",48);
    const code = requested.toLowerCase() === existing?.code.toLowerCase() ? existing.code : requested.toUpperCase();
    if (!/^[A-Za-z][A-Za-z0-9_-]{1,47}$/.test(code)) fail(400,"Use 2 to 48 letters, digits, hyphens or underscores for the plan code.");
    if (code !== existing?.code && (["core","growth","scale","standard"].includes(code.toLowerCase()) || get(code)))
      fail(409,"That licence plan code is already in use or reserved by a previous plan code.");
    const name = text(body.name,"license name",100), description = text(body.description ?? "","description",800,true);
    const defaultPrice = optionalInt(body.pricePaise,0,1000000000,"licence price");
    if (!Object.hasOwn(cycles,body.billingCycle) || typeof body.active !== "boolean")
      fail(400,"Choose a billing cycle and plan status.");
    if (!Array.isArray(body.featureIds) || body.featureIds.some(id => !featureIds.includes(id)))
      fail(400,"Select features from the application registry.");
    const selected = new Set(body.featureIds);
    for (const feature of FEATURE_REGISTRY) if (selected.has(feature.id))
      for (const dependency of feature.dependencies) selected.add(dependency);
    const billingCycle = body.billingCycle;
    const validityMonths = billingCycle === "lifetime" ? null :
      optionalInt(body.validityMonths,1,120,"validity in months") ?? cycles[billingCycle];
    const inputPrices=body.termPrices??existing?.termPrices??{};
    if (!inputPrices || typeof inputPrices!=="object" || Array.isArray(inputPrices) ||
      Object.keys(inputPrices).some(key=>!SUBSCRIPTION_TERMS.some(([months])=>String(months)===key)))
      fail(400,"Choose prices for supported subscription terms.");
    const termPrices={};
    if (billingCycle!=="lifetime") for (const [key,value] of Object.entries(inputPrices)) {
      const price=optionalInt(value,0,1000000000,"subscription price");
      if (price!==null) termPrices[key]=price;
    }
    if (Object.keys(termPrices).length && SUBSCRIPTION_TERMS.some(([months])=>months===validityMonths) &&
        !Object.hasOwn(termPrices,validityMonths)) fail(400,"Enter a price for the default subscription term.");
    const pricePaise=termPrices[validityMonths]??defaultPrice;
    if (pricePaise===null) fail(400,"Enter the default licence price.");
    const trialDays = optionalInt(body.trialDays,1,365,"trial period");
    const expiryPolicy = body.expiryPolicy ?? "read_only";
    if (!["read_only","locked"].includes(expiryPolicy)) fail(400,"Choose a supported expiry policy.");
    const outletLimit = optionalInt(body.limits?.outlets,1,100,"outlet limit");
    const staffLimit = optionalInt(body.limits?.staff,1,10000,"staff login limit");
    return {code,name,description,pricePaise,termPrices,billingCycle,validityMonths,trialDays,active:body.active,
      featureIds:[...selected],expiryPolicy,limits:{outlets:outletLimit,staff:staffLimit}};
  }
  function save(body, code) {
    const old = code ? get(code) : null;
    if (code && !old) fail(404,"Licence plan not found.");
    if (old && (body.updatedAt ?? null) !== old.updatedAt) fail(409,"This plan changed. Reload it and review the changes again.");
    const next = validate(body,old);
    const previousAssignments=old ? assignments().filter(row=>String(codeFor(row.plan)).toLowerCase()===old.code.toLowerCase()) : [];
    const renamed=old && old.code!==next.code;
    const now = stamp();
    const at = old?.updatedAt >= now ? new Date(Date.parse(old.updatedAt) + 1).toISOString() : now;
    db.prepare(`INSERT INTO license_plans
      (code,name,description,price_paise,billing_cycle,validity_months,trial_days,active,feature_json,expiry_policy,outlet_limit,staff_limit,created_at,updated_at,term_prices)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET
      name=excluded.name,description=excluded.description,price_paise=excluded.price_paise,billing_cycle=excluded.billing_cycle,
      validity_months=excluded.validity_months,trial_days=excluded.trial_days,active=excluded.active,feature_json=excluded.feature_json,
      expiry_policy=excluded.expiry_policy,outlet_limit=excluded.outlet_limit,staff_limit=excluded.staff_limit,updated_at=excluded.updated_at,term_prices=excluded.term_prices`).run(
      next.code,next.name,next.description,next.pricePaise,next.billingCycle,next.validityMonths,next.trialDays,Number(next.active),
      JSON.stringify(next.featureIds),next.expiryPolicy,next.limits.outlets,next.limits.staff,old?.createdAt ?? at,at,JSON.stringify(next.termPrices));
    if (renamed) {
      db.prepare("UPDATE license_plan_aliases SET target_code=? WHERE target_code=? COLLATE NOCASE").run(next.code,old.code);
      db.prepare("INSERT INTO license_plan_aliases(code,target_code) VALUES (?,?)").run(old.code,next.code);
      for (const {business_id} of previousAssignments) {
        db.prepare("UPDATE business_licenses SET plan=?,updated_at=? WHERE business_id=?").run(next.code,at,business_id);
        db.prepare("UPDATE subscriptions SET plan=? WHERE outlet_id IN (SELECT id FROM outlets WHERE business_id=?)").run(next.code,business_id);
      }
      db.prepare("DELETE FROM license_plans WHERE code=?").run(old.code);
    }
    return {plan:get(next.code), affected:previousAssignments.map(row=>row.business_id)};
  }
  function validateOverrides(value) {
    if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.entries(value).some(([key, flag]) => !featureIds.includes(key) || typeof flag !== "boolean"))
      fail(400,"Choose valid feature overrides.");
    return value;
  }
  return {get,catalog,save,validateOverrides};
}
