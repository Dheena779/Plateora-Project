import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePurchaseCSV, buildPurchaseOrderItems, samePurchaseUnit, purchaseCSVTemplate } from '../src/purchase-csv.mjs';

const materials = [
  { id: 'rice', name: 'Rice', unit: 'kg', unitCostPaise: 6500 },
  { id: 'oil', name: 'Sunflower Oil', unit: 'litre', unitCostPaise: 13000 },
  { id: 'spice', name: 'Spice, ground', unit: 'g', unitCostPaise: 200 },
  { id: 'juice', name: 'Juice', unit: 'ml', unitCostPaise: 1 },
];
const suppliers = [{ id: 'sup-a', name: 'Example Suppliers' }, { id: 'sup-b', name: 'Other Supplies' }];
const basic = 'material,unit,quantity,unit_cost\nRice,kg,2.5,65.00';
const parse = text => parsePurchaseCSV(text, materials, suppliers);

test('CSV loads existing purchase lines and metadata into an editable review shape, then builds the existing PO API body', () => {
  const loaded = parse('\uFEFFmaterial,unit,quantity,unit_cost,tax_percent,supplier,reference,due_date\r\nRice,kg,2.5,65.00,5,Example Suppliers,INV-100,2026-12-04\r\nSunflower Oil,L,5,130.00,0,Example Suppliers,INV-100,2026-12-04\r\n');
  assert.deepEqual(loaded.form, { supplierId: 'sup-a', reference: 'INV-100', dueDate: '2026-12-04' });
  assert.equal(loaded.lines.length, 2);
  assert.equal(loaded.lines[1].csvUnit, 'L');
  loaded.lines[0].quantity = '3.25';
  loaded.lines[1].unitCost = '125.00';
  assert.deepEqual(buildPurchaseOrderItems(loaded.lines, materials), [
    { materialId: 'rice', quantityMilli: 3250, unitCostPaise: 6500, taxBps: 500 },
    { materialId: 'oil', quantityMilli: 5000, unitCostPaise: 12500, taxBps: 0 },
  ]);
  assert.ok(!('openingMilli' in loaded.lines[0]));
  assert.ok(!('receivedAt' in loaded.form));
});

test('quoted CSV fields, escaped quotes and direct IDs map exactly to existing records', () => {
  const named = [...materials, { id: 'special', name: 'Chef "Special" Rice', unit: 'kg' }];
  const result = parsePurchaseCSV('material,unit,quantity,unit_cost\n"Spice, ground",gm,250,2.00\n"Chef ""Special"" Rice",kg,1,75', named);
  assert.deepEqual(result.lines.map(line => line.materialId), ['spice', 'special']);
  const byId = parse('material_id,unit,quantity,unit_cost,supplier_id\noil,L,1,100,sup-a');
  assert.equal(byId.lines[0].materialId, 'oil');
  assert.equal(byId.form.supplierId, 'sup-a');
});

test('unit aliases are accepted but quantities are never converted between scales', () => {
  assert.ok(samePurchaseUnit('L', 'litre'));
  assert.ok(samePurchaseUnit('gm', 'g'));
  assert.ok(!samePurchaseUnit('kg', 'g'));
  assert.ok(!samePurchaseUnit('L', 'ml'));
  assert.ok(!samePurchaseUnit('', ''));
  const result = parse('material,unit,quantity,unit_cost\nSunflower Oil,L,5,100\n"Spice, ground",gm,250,2');
  assert.deepEqual(buildPurchaseOrderItems(result.lines, materials).map(line => line.quantityMilli), [5000, 250000]);
  assert.throws(() => parse('material,unit,quantity,unit_cost\nSpice, ground,gm,250,2'), /expected 4 CSV fields/);
});

test('wrong unit scales, missing materials and mismatched name/ID fail explicitly', () => {
  assert.throws(() => parse('material,unit,quantity,unit_cost\nRice,gm,5,65'), /Row 2: Material was not found with that unit/);
  assert.throws(() => parse('material,unit,quantity,unit_cost\nSunflower Oil,ml,5,100'), /with that unit/);
  assert.throws(() => parse('material,unit,quantity,unit_cost\nUnknown,kg,1,65'), /not found/);
  assert.throws(() => parse('material,material_id,unit,quantity,unit_cost\nRice,oil,kg,1,65'), /not found/);
  assert.throws(() => parsePurchaseCSV(basic, [...materials, { ...materials[0], id: 'rice-2' }]), /ambiguous/);
});

test('blank, negative, overprecise and nonnumeric quantities and costs never default to one or zero', () => {
  for (const quantity of ['', '0', '-1', 'NaN', '1e3', '1.2345']) {
    assert.throws(() => parse(`material,unit,quantity,unit_cost\nRice,kg,${quantity},65`), /Row 2: quantity/);
  }
  for (const cost of ['', '-1', 'Infinity', '1.234', '₹65']) {
    assert.throws(() => parse(`material,unit,quantity,unit_cost\nRice,kg,1,${cost}`), /Row 2: unit cost/);
  }
  const free = parse('material,unit,quantity,unit_cost\nRice,kg,.001,0');
  assert.equal(buildPurchaseOrderItems(free.lines, materials)[0].unitCostPaise, 0);
});

test('malformed fields, missing columns, blank interior rows and opening-stock CSV have clear errors', () => {
  for (const csv of [
    'material,unit,quantity\nRice,kg,1',
    'name,unit,opening,minimum,unit_cost\nRice,kg,20,5,65',
    'material,unit,quantity,unit_cost\nRice,kg,1,65\n\nSunflower Oil,L,1,100',
    'material,unit,quantity,unit_cost\nRice,kg,1,65,extra',
    'material,unit,quantity,unit_cost\n"Rice,kg,1,65',
    'material,unit,quantity,unit_cost\nRice,kg,,65',
    'material,unit,quantity,quantity,unit_cost\nRice,kg,1,1,65',
  ]) assert.throws(() => parse(csv));
  assert.throws(() => parse('material,unit,quantity,unit_cost\nRice,,1,65'), /purchased unit is required/);
  assert.throws(() => parse('material,unit,quantity,unit_cost\n,kg,1,65'), /material is required/);
  assert.throws(() => parse('material,unit,quantity,unit_cost\n"Rice"oops,kg,1,65'), /unexpected text/);
});

test('one file represents one order and conflicting supplier/reference/due dates are rejected', () => {
  const header = 'material,unit,quantity,unit_cost,supplier,reference,due_date\n';
  const first = 'Rice,kg,1,65,Example Suppliers,PO-1,2026-12-04\n';
  assert.throws(() => parse(header + first + 'Sunflower Oil,L,1,100,Other Supplies,PO-1,2026-12-04'), /one supplier/);
  assert.throws(() => parse(header + first + 'Sunflower Oil,L,1,100,Example Suppliers,PO-2,2026-12-04'), /same reference/);
  assert.throws(() => parse(header + first + 'Sunflower Oil,L,1,100,Example Suppliers,PO-1,2026-12-05'), /same due date/);
  assert.throws(() => parse(header + 'Rice,kg,1,65,Example Suppliers,PO-1,2026-02-30'), /valid date/);
  assert.throws(() => parse(header + 'Rice,kg,1,65,Missing Supplier,PO-1,2026-12-04'), /Supplier was not found/);
  assert.deepEqual(parse(basic).form, {}, 'optional metadata must remain for the user to enter');
});

test('duplicate materials and excessive totals are caught before attempting to create a purchase order', () => {
  assert.throws(() => parse('material,unit,quantity,unit_cost\nRice,kg,1,65\nRice,kg,2,70'), /already appears/);
  assert.throws(() => parse('material,unit,quantity,unit_cost\nRice,kg,1000000,10000000'), /purchase total/);
  assert.throws(() => parse('material,unit,quantity,unit_cost,tax_percent\nRice,kg,1,65,100.01'), /tax percent/);
  assert.throws(() => parse('material,unit,quantity,unit_cost\n' + Array.from({ length: 101 }, () => 'Rice,kg,1,65').join('\n')), /maximum of 100/);
});

test('review edits are validated again so material changes cannot silently reinterpret a CSV quantity', () => {
  const loaded = parse('material,unit,quantity,unit_cost\nRice,kg,2,65');
  loaded.lines[0].materialId = 'spice';
  assert.throws(() => buildPurchaseOrderItems(loaded.lines, materials), /never converted/);
  loaded.lines[0].csvUnit = 'g';
  loaded.lines[0].quantity = '250';
  assert.equal(buildPurchaseOrderItems(loaded.lines, materials)[0].quantityMilli, 250000);
});

test('downloadable template describes purchase lines without opening balances or automatic receipt fields', () => {
  const rows = purchaseCSVTemplate(materials, suppliers);
  assert.ok(rows[0].includes('quantity'));
  assert.ok(!rows[0].includes('opening'));
  assert.equal(rows[1][0], 'Rice');
  assert.equal(rows[1][1], 'kg');
  assert.equal(rows[1][3], '65.00');
  assert.equal(rows[1][5], 'Example Suppliers');
});
