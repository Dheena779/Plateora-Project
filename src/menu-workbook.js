import ExcelJS from "exceljs";
import { menuCsvHeaders } from "../server/menu-csv.mjs";

const tagColumns = Array.from({ length: 12 }, (_, index) => "tag_" + (index + 1));
const cuisineColumns = Array.from({ length: 12 }, (_, index) => "cuisine_" + (index + 1));
const headers = menuCsvHeaders.flatMap(key => key === "tags" ? tagColumns : key === "cuisines" ? cuisineColumns : [key]);
const maxRows = 500;

export async function createMenuWorkbook({ categories, tags, cuisines }) {
  const workbook = new ExcelJS.Workbook();
  const menu = workbook.addWorksheet("Menu", { views: [{ state: "frozen", ySplit: 1 }] });
  menu.columns = headers.map(key => ({ header: key, key, width: key === "description" ? 36 : key === "preparation_mode" ? 30 : key.length + 6 }));
  menu.getRow(1).height = 24;
  menu.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  menu.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E1B4B" } };
  menu.getColumn("code").numFmt = "@";

  const guide = workbook.addWorksheet("Instructions");
  guide.getColumn(1).width = 105;
  guide.addRows([
    ["Plateora menu template"],
    ["Fill one row per dish on the Menu tab. Use an existing code to update a dish or a new code to add one."],
    ["Preparation mode: kitchen sends the dish to the kitchen, counter marks it ready, both sends dine-in to the kitchen and marks takeaway and delivery ready."],
    ["Use one tag or cuisine per dropdown cell. Create new choices in Point of sale, then download a fresh template."],
    ["Leave tag or cuisine cells blank to clear that list. To preserve an existing list, delete its columns before importing."],
    ["Use rupees for price fields. Set the common tax rates in Settings → Service & GST."],
    ["Optional publishing and archive dates accept ISO date and time."],
  ]);
  guide.getRow(1).font = { bold: true, size: 16 };
  const lists = workbook.addWorksheet("Choices", { state: "veryHidden" });
  function dropdown(name, columns, choices, allowNew = false) {
    if (!choices.length) return;
    const listColumn = lists.columnCount + 1;
    choices.forEach((choice, index) => { lists.getCell(index + 1, listColumn).value = choice; });
    const letter = lists.getColumn(listColumn).letter;
    workbook.definedNames.add(`Choices!$${letter}$1:$${letter}$${choices.length}`, name);
    for (const key of columns) {
      const menuLetter = menu.getColumn(key).letter;
      menu.dataValidations.add(`${menuLetter}2:${menuLetter}${maxRows + 1}`, {
        type: "list", allowBlank: true, formulae: [name],
        showErrorMessage: !allowNew, errorStyle: "stop", errorTitle: "Choose a value",
        error: "Select an option from the dropdown.",
      });
    }
  }

  dropdown("PreparationModes", ["preparation_mode"], ["kitchen", "counter"]);
  dropdown("YesNo", ["vegetarian", "available"], ["true", "false"]);
  dropdown("MenuCategories", ["category"], categories, true);
  dropdown("MenuTags", tagColumns, tags);
  dropdown("MenuCuisines", cuisineColumns, cuisines);
  return workbook.xlsx.writeBuffer();
}

export async function menuWorkbookCsv(file) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const menu = workbook.getWorksheet("Menu");
  const inputHeaders = menu?.getRow(1).values.slice(1);
  if (!inputHeaders?.includes("code") || new Set(inputHeaders).size !== inputHeaders.length ||
      Array.from(inputHeaders).some(key => !headers.includes(key))) {
    throw new Error("Use the Plateora Excel template and include the code column.");
  }
  const outputHeaders = menuCsvHeaders.filter(key => inputHeaders.includes(key) ||
    (key === "tags" && tagColumns.some(column => inputHeaders.includes(column))) ||
    (key === "cuisines" && cuisineColumns.some(column => inputHeaders.includes(column))));
  const csvRows = [outputHeaders];
  menu.eachRow((row, number) => {
    if (number === 1) return;
    if (number > maxRows + 1) throw new Error("Enter menu items in the first 500 rows of the Excel template.");
    const data = Object.fromEntries(inputHeaders.map((key, index) => {
      const value = row.getCell(index + 1).value;
      if (value instanceof Date) return [key, value.toISOString()];
      if (value == null || ["string", "number", "boolean"].includes(typeof value)) return [key, String(value ?? "")];
      throw new Error(`Row ${number}, ${key} must contain a plain value.`);
    }));
    const selections = { tags: tagColumns, cuisines: cuisineColumns };
    csvRows.push(outputHeaders.map(key => selections[key]
      ? selections[key].map(column => data[column]?.trim()).filter(Boolean).join("|")
      : data[key]));
  });
  return csvRows.map(row => row.map(value => '"' + value.replaceAll('"', '""') + '"').join(",")).join("\n");
}
