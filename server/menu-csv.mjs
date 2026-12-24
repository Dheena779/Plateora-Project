import { csvRows } from "./csv.mjs";

const fields = {
  code: "code", name: "name", description: "description", category: "category",
  price: "pricePaise", production_cost: "productionCostPaise", vegetarian: "vegetarian",
  available: "available", preparation_mode: "preparationMode",
  takeaway_packaging_fee: "takeawayPackagingFeePaise", publish_at: "publishAt", archive_at: "archiveAt", tags: "tags", cuisines: "cuisines",
};
const channelFields = {
  dine_in_price: "dine-in", takeaway_price: "takeaway", delivery_price: "delivery",
  swiggy_price: "swiggy", zomato_price: "zomato", website_price: "website",
};
const decimals = new Set(["price", "production_cost", "takeaway_packaging_fee"]);
export const menuCsvHeaders = [...Object.keys(fields), ...Object.keys(channelFields)];

function decimal(value, field) {
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(value)) throw new Error(field + " must be a number with up to two decimals.");
  return Math.round(Number(value) * 100);
}

function boolean(value, field) {
  if (["true", "yes", "1"].includes(value.toLowerCase())) return true;
  if (["false", "no", "0"].includes(value.toLowerCase())) return false;
  throw new Error(field + " must be true or false.");
}

export function parseMenuCsv(text) {
  if (typeof text !== "string" || text.length > 256 * 1024) throw new Error("Choose a menu CSV smaller than 256 KB.");
  const [header, ...rows] = csvRows(text);
  const headers = header?.cells.map(cell => cell.toLowerCase());
  if (!headers?.includes("code") || new Set(headers).size !== headers.length ||
      headers.some(key => key !== "tax_percent" && !menuCsvHeaders.includes(key))) {
    throw new Error("Use the menu CSV template and include the code column.");
  }
  const populated = rows.filter(({ cells }) => cells.some(Boolean));
  if (!populated.length || populated.length > 500) throw new Error("Include between 1 and 500 menu rows.");
  const codes = new Set();
  return populated.map(({ cells, row }) => {
    try {
      if (cells.length !== headers.length) throw new Error("Column count differs from the header.");
      const values = Object.fromEntries(headers.map((key, index) => [key, cells[index]]));
      const code = values.code;
      if (!code || code.length > 100) throw new Error("Enter an item code of up to 100 characters.");
      if (codes.has(code.toLowerCase())) throw new Error("This item code is duplicated in the CSV.");
      codes.add(code.toLowerCase());
      const item = {};
      const channelPrices = {};
      for (const [key, value] of Object.entries(values)) {
        if (key === "tax_percent") continue;
        if (Object.hasOwn(channelFields, key)) {
          channelPrices[channelFields[key]] = value ? decimal(value, key) : null;
        } else if (["vegetarian", "available"].includes(key)) {
          if (value) item[fields[key]] = boolean(value, key);
        } else if (key === "tags" || key === "cuisines") {
          item[key] = value.split("|").map(tag => tag.trim()).filter(Boolean);
        } else if (decimals.has(key)) {
          if (value || ["production_cost", "takeaway_packaging_fee"].includes(key))
            item[fields[key]] = value ? decimal(value, key) : null;
        } else if (key !== "code" && (value || ["description", "publish_at", "archive_at"].includes(key))) {
          item[fields[key]] = value || (key === "description" ? "" : null);
        }
      }
      return { code, item, row, channelPrices };
    } catch (error) {
      throw new Error("Row " + row + ": " + error.message);
    }
  });
}

export function menuCsvRow(item) {
  return [
    item.code, item.name, item.description, item.category, item.pricePaise / 100,
    item.productionCostPaise == null ? "" : item.productionCostPaise / 100,
    item.vegetarian, item.availableForSale ?? item.available, item.preparationMode,
    item.takeawayPackagingFeePaise == null ? "" : item.takeawayPackagingFeePaise / 100,
    item.publishAt, item.archiveAt, item.tags?.join("|"), item.cuisines?.join("|"),
    ...Object.values(channelFields).map(channel => item.channelPrices?.[channel] == null ? "" : item.channelPrices[channel] / 100),
  ];
}
