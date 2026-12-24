import {planAccess, routePlanFeature} from './plan-features.mjs';

export function createPlanAccess({db, platform, fail}) {
  const accessFor = user => planAccess(platform.licenseFor(user), user.role === 'platform_admin');
  const decorate = user => ({...user, planAccess: accessFor(user)});
  function requireFeature(user, feature) {
    if (!accessFor(user).features[feature]) fail(403, 'This feature is not included in your current restaurant licence.');
  }
  const primaryOutletId = user => db.prepare('SELECT id FROM outlets WHERE business_id=? ORDER BY rowid LIMIT 1').get(user.business_id)?.id;
  function outletAllowed(user, id) {
    return accessFor(user).features.multiple_outlets || id === primaryOutletId(user);
  }
  function assertRoute(user, url, method) {
    const feature = routePlanFeature(url.pathname, method);
    if (feature) requireFeature(user, feature);
    if (['/api/analytics','/api/business-insights','/api/tax-report','/api/staff-activity'].includes(url.pathname) && url.searchParams.get('outletId') === 'all') requireFeature(user, 'consolidated_reports');
  }
  return {accessFor, decorate, requireFeature, outletAllowed, assertRoute};
}
