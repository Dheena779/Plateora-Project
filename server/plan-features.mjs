export const STANDARD_PLAN = "Growth";
export const RESTAURANT_LICENCE_OPTIONS_VERSION = 19;

// Keep earlier stored plan codes readable without applying their old feature limits.
export const standardPlanCode = plan => ["Core","Growth","Scale","Standard"].includes(plan) ? STANDARD_PLAN : null;
export const planName = plan => (standardPlanCode(plan) || plan === "Local pilot") ? "Standard" : plan;
const historicalDocumentPlans = {Core:"Essentials", Growth:"Professional", Scale:"Enterprise"};
export const clientDocumentPlanName = plan => Object.hasOwn(historicalDocumentPlans,plan) ? historicalDocumentPlans[plan] : plan;
export const STANDARD_PLAN_DESCRIPTION = "Includes all restaurant features. Staff roles and permissions control who can use them.";
export const BUSINESS_ONLY_MODULES = ["reports","expenses","head_office"];
export const isBusinessSupervisor = user => ["owner","manager"].includes(user?.role);

const definitions = [
  ["billing", "Sales", "POS billing", "Create orders, settle payments and manage bills"],
  ["order_delete", "Sales", "Delete orders", "Review and delete eligible orders", ["billing"]],
  ["discounts", "Sales", "Discounts", "Apply discounts and bill adjustments", ["billing"]],
  ["tables", "Sales", "Floor & tables", "Manage seating and reservations"],
  ["counter_service", "Sales", "Counter service", "Issue pickup tokens and complete counter orders", ["billing"]],
  ["kitchen", "Sales", "Kitchen display", "View and advance kitchen tickets"],
  ["loyalty", "Sales", "Customers & loyalty", "Manage customer balances and loyalty points", ["billing"]],
  ["menu", "Stock & menu", "Menu management", "Manage dishes, prices, categories and extras"],
  ["inventory", "Stock & menu", "Inventory & recipes", "Track ingredients, stock movements and recipes"],
  ["purchases", "Stock & menu", "Purchases & suppliers", "Receive stock and manage purchase bills"],
  ["cooking", "Stock & menu", "Cooking batches", "Prepare and track portion stock", ["inventory"]],
  ["expenses", "Finance & reporting", "Finance", "Record expenses, invoices and daily closeouts"],
  ["reports", "Finance & reporting", "Reports & tax", "View sales and tax reports"],
  ["analytics", "Finance & reporting", "Advanced analytics", "View detailed dashboard and business insights", ["reports"]],
  ["staff_activity", "Finance & reporting", "Staff activity reports", "Review staff performance and attendance reports", ["reports"]],
  ["consolidated_reports", "Finance & reporting", "Consolidated reports", "Combine reports across outlets", ["reports", "multiple_outlets"]],
  ["staff", "People", "Staff users", "Create logins and assign role permissions"],
  ["attendance", "People", "Team & attendance", "Manage shifts, attendance and leave"],
  ["tasks", "People", "Tasks & issues", "Assign work, manage routines and review proof"],
  ["settings", "Administration", "Restaurant settings", "Manage active outlets, service settings and payments"],
  ["multiple_outlets", "Administration", "Multiple outlets", "Create and operate additional outlets"],
  ["head_office", "Administration", "Head office", "Publish menu and prices across outlets"],
  ["integrations", "Administration", "Online orders & integrations", "Manage provider orders and integrations"],
];

export const FEATURE_REGISTRY = definitions.map(([id,module,name,description,dependencies=[]]) => ({
  id, key:id, module, name, description, dependencies, defaultAvailable:true, status:"active",
}));
export const featureIds = FEATURE_REGISTRY.map(feature => feature.id);

export function resolveFeatures(selected, overrides = {}) {
  const included = new Set(selected);
  const requested = Object.fromEntries(featureIds.map(id => [id, overrides[id] ?? included.has(id)]));
  const features = Object.create(null);
  const catalog = new Map(FEATURE_REGISTRY.map(feature=>[feature.id,feature]));
  function enabled(id) {
    if (Object.hasOwn(features,id)) return features[id];
    const feature = catalog.get(id);
    features[id] = false;
    if (feature?.status === "active" && requested[id] && feature.dependencies.every(enabled))
      features[id] = true;
    return features[id];
  }
  for (const id of featureIds) enabled(id);
  return features;
}

export function planAccess(license, support = false) {
  const plan = standardPlanCode(license?.plan) ?? license?.plan ?? null;
  const features = license?.features || resolveFeatures(
    license?.kind === "legacy-local-pilot" || standardPlanCode(plan) ? featureIds : [],
  );
  return {
    plan,
    planName:license?.planName || planName(plan),
    supportOverride:Boolean(support),
    features:support ? resolveFeatures(featureIds) : features,
    limits:license?.limits ?? {},
    ...(license?.workspace && {workspace:license.workspace}),
  };
}

export function hasPlanFeature(user, feature) {
  return user?.planAccess ? user.planAccess.features?.[feature] === true : true;
}

export function routePlanFeature(path, method = "GET") {
  if (path === '/api/reports' || path === '/api/tax-report') return 'reports';
  if (/^[/]api[/]operations(?:[/]|$)/.test(path)) return 'billing';
  if (path === '/api/customers' || /^[/]api[/]orders[/][^/]+[/]loyalty$/.test(path)) return 'loyalty';
  if (/^[/]api[/]staff(?:[/]|$)/.test(path) || path === '/api/notifications/announcements') return 'staff';
  if (/^[/]api[/](outlet-settings|restaurant-profile|payment-settings|bill-history)(?:[/]|$)/.test(path)) return 'settings';
  if (/^[/]api[/]orders[/][^/]+[/]kitchen$/.test(path)) return 'kitchen';
  if (/^[/]api[/]orders[/][^/]+[/]collect$/.test(path)) return 'counter_service';
  if (/^[/]api[/]orders[/][^/]+[/](delete|void)$/.test(path)) return 'order_delete';
  if (/^[/]api[/]orders[/][^/]+[/](discount|roundoff)$/.test(path)) return 'discounts';
  if (/^[/]api[/]orders(?:[/]|$)/.test(path)) return 'billing';
  if (/^[/]api[/]menu(?:[/]|$)/.test(path) && !(method === "GET" && /^[/]api[/]menu[/][^/]+[/]photo$/.test(path))) return 'menu';
  if (path === '/api/outlets') return 'multiple_outlets';
  if (/^\/api\/head-office(\/|$)/.test(path)) return 'head_office';
  if (path === '/api/analytics' || path === '/api/business-insights') return 'analytics';
  if (path === '/api/staff-activity') return 'staff_activity';
  if (/^\/api\/inventory\/cooking(\/|$)/.test(path)) return 'cooking';
  if (/^\/api\/kitchen(\/|$)/.test(path)) return 'kitchen';
  if (/^\/api\/(tables|table-areas|reservations)(\/|$)/.test(path)) return 'tables';
  if (/^\/api\/inventory(\/|$)/.test(path)) return 'inventory';
  if (/^\/api\/(purchases|purchase-orders|purchase-bills|suppliers)(\/|$)/.test(path)) return 'purchases';
  if (/^\/api\/(expenses|invoices)(\/|$)/.test(path)) return 'expenses';
  if (/^\/api\/team(\/|$)/.test(path)) return 'attendance';
  if (/^\/api\/tasks(\/|$)/.test(path)) return 'tasks';
  if (/^\/api\/(delivery|integrations)(\/|$)/.test(path)) return 'integrations';
  return null;
}
