export const menuFilterKey = label => label.trim().replace(/\s+/g, " ").toLowerCase();

export function menuFilterCatalog(db, outlet) {
  const configured = JSON.parse(outlet.menu_filters_json || "{}");
  const tags = new Map();
  const cuisines = new Map();
  function add(target, values) {
    for (const label of values) {
      const key = menuFilterKey(label);
      if (!target.has(key)) target.set(key, label);
    }
  }
  add(tags, configured.tags || []);
  add(cuisines, configured.cuisines || []);
  const items = db.prepare("SELECT tags_json,cuisines_json FROM menu_items WHERE outlet_id=?").all(outlet.id);
  for (const item of items) {
    add(tags, JSON.parse(item.tags_json));
    add(cuisines, JSON.parse(item.cuisines_json));
  }
  const defaults = ["Breakfast", "Lunch", "Evening snacks", "Dinner"].map(label => ({
    id: label.toLowerCase().replace(" ", "-"), label, tags: [],
  }));
  const groups = configured.groups || [];
  return { tags: [...tags.values()], cuisines: [...cuisines.values()], categoryHierarchy: true,
    groups: configured.categoryHierarchy ? groups : [...defaults.filter(defaultGroup =>
      !groups.some(group => menuFilterKey(group.label) === menuFilterKey(defaultGroup.label))), ...groups] };
}
