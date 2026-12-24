import { csvRows } from "../server/csv.mjs";
const MAX_VALUE = 1_000_000_000;
const key = value => String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase('en').replace(/\s+/g, ' ');

function unitKey(value) {
  const unit = key(value).replace(/\.$/, '');
  if (['kg', 'kgs', 'kilogram', 'kilograms'].includes(unit)) return 'kg';
  if (['g', 'gm', 'gms', 'gram', 'grams'].includes(unit)) return 'g';
  if (['l', 'lt', 'ltr', 'ltrs', 'litre', 'litres', 'liter', 'liters'].includes(unit)) return 'litre';
  if (['ml', 'millilitre', 'millilitres', 'milliliter', 'milliliters'].includes(unit)) return 'ml';
  if (['pc', 'pcs', 'piece', 'pieces', 'no', 'nos', 'unit', 'units'].includes(unit)) return 'piece';
  if (['pack', 'packs', 'packet', 'packets', 'pkt', 'pkts'].includes(unit)) return 'pack';
  return unit;
}

export const samePurchaseUnit = (left, right) => Boolean(unitKey(left)) && unitKey(left) === unitKey(right);

export function purchaseCSVTemplate(materials = [], suppliers = []) {
  const material = materials[0];
  return [
    ['material', 'unit', 'quantity', 'unit_cost', 'tax_percent', 'supplier', 'reference', 'due_date', 'bill_date'],
    [material?.name || 'Use an existing material name', material?.unit || 'kg', '1', material ? (Number(material.unitCostPaise || 0) / 100).toFixed(2) : '0.00', '0', suppliers[0]?.name || '', '', '', ''],
  ];
}

function decimal(value, field, row, places, min, max = MAX_VALUE) {
  const text = String(value ?? '').trim();
  const pattern = new RegExp(`^(?:\\d+(?:\\.\\d{1,${places}})?|\\.\\d{1,${places}})$`);
  if (!pattern.test(text)) throw new Error(`Row ${row}: ${field} needs a plain decimal with at most ${places} decimal places.`);
  const scaled = Math.round(Number(text) * (10 ** places));
  if (!Number.isSafeInteger(scaled) || scaled < min || scaled > max) throw new Error(`Row ${row}: ${field} is outside the supported range.`);
  return scaled;
}

function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function matchRecord(records, id, name, field, row, unit = '') {
  let matches = records.filter(record => (!id || String(record.id) === id) && (!name || key(record.name) === key(name)));
  if (unit) matches = matches.filter(record => samePurchaseUnit(record.unit, unit));
  if (!matches.length) throw new Error(`Row ${row}: ${field} was not found${unit ? ' with that unit' : ''}. Select an existing record or correct the CSV.`);
  if (matches.length > 1) throw new Error(`Row ${row}: ${field} is ambiguous. Use its ID in the CSV.`);
  return matches[0];
}

export function buildPurchaseOrderItems(lines, materials) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 100) throw new Error('Include between 1 and 100 purchase lines.');
  const seen = new Set();
  const items = lines.map((line, index) => {
    const row = line.csvRow || index + 1;
    const material = materials.find(record => String(record.id) === String(line.materialId));
    if (!material) throw new Error(`Row ${row}: choose an existing material.`);
    if (seen.has(String(material.id))) throw new Error(`Row ${row}: this material already appears in the order. Combine duplicate purchase lines.`);
    seen.add(String(material.id));
    if (line.csvUnit && !samePurchaseUnit(line.csvUnit, material.unit)) throw new Error(`Row ${row}: the CSV unit does not match the material. Quantities are never converted automatically.`);
    return {
      materialId: material.id,
      quantityMilli: decimal(line.quantity, 'quantity', row, 3, 1),
      unitCostPaise: decimal(line.unitCost, 'unit cost', row, 2, 0),
      taxBps: decimal(line.tax, 'tax percent', row, 2, 0, 10000),
    };
  });
  const total = items.reduce((sum, item) => {
    const subtotal = Math.round(item.quantityMilli * item.unitCostPaise / 1000);
    return sum + subtotal + Math.round(subtotal * item.taxBps / 10000);
  }, 0);
  if (!Number.isSafeInteger(total) || total > MAX_VALUE) throw new Error('The purchase total is outside the supported range.');
  return items;
}

export function parsePurchaseCSV(text, materials, suppliers = []) {
  const rows = csvRows(text);
  if (rows.length < 2) throw new Error('Include a header and at least one purchase line.');
  const headers = rows[0].cells.map(value => key(value).replaceAll(' ', '_'));
  const allowed = new Set(['material', 'material_id', 'unit', 'quantity', 'unit_cost', 'tax_percent', 'supplier', 'supplier_id', 'reference', 'due_date', 'bill_date']);
  if (new Set(headers).size !== headers.length) throw new Error('CSV contains duplicate column headers.');
  if (headers.some(header => !allowed.has(header))) throw new Error('Use the template column names. Supported columns: material, material_id, unit, quantity, unit_cost, tax_percent, supplier, supplier_id, reference, due_date, bill_date.');
  if ((!headers.includes('material') && !headers.includes('material_id')) || !['unit', 'quantity', 'unit_cost'].every(header => headers.includes(header))) throw new Error('CSV needs material (or material_id), unit, quantity and unit_cost columns.');
  if (rows.length > 101) throw new Error('Import a maximum of 100 purchase lines per order.');
  const metadata = {};
  const lines = rows.slice(1).map(({ cells, row }) => {
    if (cells.every(value => !value)) throw new Error(`Row ${row}: blank purchase lines are not allowed.`);
    if (cells.length !== headers.length) throw new Error(`Row ${row}: expected ${headers.length} CSV fields, received ${cells.length}.`);
    const record = Object.fromEntries(headers.map((header, index) => [header, cells[index]]));
    if (!record.material && !record.material_id) throw new Error(`Row ${row}: material is required.`);
    if (!record.unit) throw new Error(`Row ${row}: the purchased unit is required.`);
    const material = matchRecord(materials, record.material_id, record.material, 'Material', row, record.unit);
    if (record.supplier || record.supplier_id) {
      const supplier = matchRecord(suppliers, record.supplier_id, record.supplier, 'Supplier', row);
      if (metadata.supplierId && metadata.supplierId !== supplier.id) throw new Error(`Row ${row}: import one supplier per purchase order.`);
      metadata.supplierId = supplier.id;
    }
    for (const field of ['reference', 'due_date', 'bill_date']) {
      const value = record[field];
      if (!value) continue;
      if (metadata[field] && metadata[field] !== value) throw new Error(`Row ${row}: all lines must use the same ${field.replaceAll('_', ' ')}.`);
      if (field === 'reference' && value.length > 100) throw new Error(`Row ${row}: reference must be 100 characters or fewer.`);
      if (field.endsWith('_date') && !validDate(value)) throw new Error(`Row ${row}: ${field} must be a valid date in YYYY-MM-DD format.`);
      metadata[field] = value;
    }
    return { materialId: material.id, quantity: record.quantity, unitCost: record.unit_cost, tax: record.tax_percent || '0', csvUnit: record.unit, csvRow: row };
  });
  buildPurchaseOrderItems(lines, materials);
  return { lines, form: { ...(metadata.supplierId ? { supplierId: metadata.supplierId } : {}), ...(metadata.reference ? { reference: metadata.reference } : {}), ...(metadata.due_date ? { dueDate: metadata.due_date } : {}), ...(metadata.bill_date ? { billDate: metadata.bill_date } : {}) } };
}
