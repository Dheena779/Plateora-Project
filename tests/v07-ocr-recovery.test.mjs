import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReceipt } from '../server/receipt-parser.mjs';
import { findMissingReceiptQuantityRegions, recoverReceiptQuantities } from '../server/receipt-ocr-recovery.mjs';

const word = (text, x, y, extra = {}) => ({ text, x, y, width: Math.max(18, text.length * 7), height: 16, ...extra });
const line = (...words) => ({ words });

function primary(quantities = [null, '2 kg']) {
  const lines = [
    line(word('Synthetic Supplies', 50, 5)),
    line(word('S.No', 10, 40), word('Product', 50, 40), word('Quantity', 300, 40), word('Amount', 500, 40)),
    ...quantities.map((quantity, index) => line(
      word(String(index + 1), 10, 80 + index * 40),
      word(`Ingredient ${String.fromCharCode(65 + index)}`, 50, 80 + index * 40),
      ...(quantity ? [word(quantity, 300, 80 + index * 40)] : []),
      word('100.00', 500, 80 + index * 40),
    )),
    line(word('Total Quantity', 50, 100 + quantities.length * 40), word('999 L', 300, 100 + quantities.length * 40)),
    line(word('Grand Total', 300, 130 + quantities.length * 40), word(`${quantities.length * 100}.00`, 500, 130 + quantities.length * 40)),
  ];
  return { lines, text: 'Original primary OCR text remains unchanged.', width: 650, height: 600, engine: 'Windows.Media.Ocr' };
}

function secondary(words) {
  return { lines: words.map(entry => line(entry)), width: 650, height: 600, engine: 'Secondary test OCR' };
}

const quantities = ocr => parseReceipt(ocr).items.map(item => ({ quantity: item.quantity, unit: item.unit }));

test('missing quantity is recovered only in its row and quantity column, with review and durable audit metadata', () => {
  const original = primary(), before = structuredClone(original);
  const merged = recoverReceiptQuantities(original, secondary([
    word('5', 300, 80, { confidence: 92 }), word('L', 320, 80, { confidence: 91 }),
    word('123.45', 500, 80, { confidence: 99 }),
  ]));
  assert.deepEqual(original, before, 'OCR input must not be mutated');
  const draft = parseReceipt(merged);
  assert.deepEqual(quantities(merged), [{ quantity: 5, unit: 'litre' }, { quantity: 2, unit: 'kg' }]);
  assert.equal(draft.items[0].unitLabel, 'L');
  assert.equal(draft.items[0].lineTotalPaise, 10000, 'secondary price text must not replace primary money');
  assert.equal(draft.items[0].confidence, 'review');
  assert.match(draft.items[0].warnings.join(' '), /secondary OCR/);
  assert.match(draft.warnings.join(' '), /secondary OCR/i);
  assert.ok(draft.rawText.startsWith(original.text));
  assert.match(draft.rawText, /Secondary OCR quantity recovery[\s\S]*5 L/);
  assert.equal(draft.quantityRecovery.recovered[0].confidence, 91);
  assert.deepEqual(JSON.parse(JSON.stringify(draft)).quantityRecovery, draft.quantityRecovery);
});

test('two missing rows recover independently and every pre-existing known field is preserved', () => {
  const original = primary(['10 kg', null, null, '5 kg', '10 kg', '5 kg', '5 kg', '1 kg']);
  const before = parseReceipt(original);
  const merged = recoverReceiptQuantities(original, secondary([
    word('999ml', 300, 80, { confidence: 99 }),
    word('5L', 300, 120, { confidence: 90 }), word('5kg', 300, 160, { confidence: 90 }),
  ]));
  const after = parseReceipt(merged);
  assert.deepEqual(after.items.map(item => item.quantity), [10, 5, 5, 5, 10, 5, 5, 1]);
  assert.deepEqual(after.items.map(item => item.unit), ['kg', 'litre', 'kg', 'kg', 'kg', 'kg', 'kg', 'kg']);
  for (let index = 0; index < before.items.length; index++) {
    assert.equal(after.items[index].description, before.items[index].description);
    assert.equal(after.items[index].lineTotalPaise, before.items[index].lineTotalPaise);
    if (before.items[index].quantity !== null) assert.equal(after.items[index].quantity, before.items[index].quantity);
    if (before.items[index].unit !== null) assert.equal(after.items[index].unit, before.items[index].unit);
  }
  assert.equal(after.totalPaise, before.totalPaise);
  assert.equal(after.taxPaise, before.taxPaise);
  assert.equal(after.quantityRecovery.recovered.length, 2);
});

test('footer totals and numeric tokens outside the quantity column are never quantity evidence', () => {
  const original = primary();
  const merged = recoverReceiptQuantities(original, secondary([
    word('999L', 300, 180, { confidence: 99 }),
    word('5L', 500, 80, { confidence: 99 }),
    word('5L', 150, 80, { confidence: 99 }),
  ]));
  assert.equal(parseReceipt(merged).items[0].quantity, null);
  assert.deepEqual(merged.quantityRecovery.recovered, []);
});

test('separate numbers and units from adjacent rows cannot be mixed', () => {
  const merged = recoverReceiptQuantities(primary([null, null]), secondary([
    word('5', 300, 80, { confidence: 99 }), word('L', 320, 120, { confidence: 99 }),
  ]));
  assert.deepEqual(quantities(merged), [{ quantity: null, unit: null }, { quantity: null, unit: null }]);
});

test('low or invalid explicit word confidence is rejected, while the specified 70 threshold is accepted', () => {
  for (const confidence of [0, 69, NaN, Infinity]) {
    const merged = recoverReceiptQuantities(primary(), secondary([word('5L', 300, 80, { confidence })]));
    assert.equal(parseReceipt(merged).items[0].quantity, null, `confidence ${confidence}`);
  }
  assert.equal(parseReceipt(recoverReceiptQuantities(primary(), secondary([word('5L', 300, 80, { confidence: 70 })]))).items[0].quantity, 5);
  assert.equal(parseReceipt(recoverReceiptQuantities(primary(), secondary([word('5L', 300, 80)]))).items[0].quantity, 5);
});

test('an already known quantity or unit must agree with the secondary candidate', () => {
  assert.deepEqual(quantities(recoverReceiptQuantities(primary(['5', '2 kg']), secondary([word('5L', 300, 80, { confidence: 90 })])))[0], { quantity: 5, unit: 'litre' });
  assert.deepEqual(quantities(recoverReceiptQuantities(primary(['5', '2 kg']), secondary([word('6L', 300, 80, { confidence: 90 })])))[0], { quantity: 5, unit: null });
  assert.deepEqual(quantities(recoverReceiptQuantities(primary(['kg', '2 kg']), secondary([word('5kg', 300, 80, { confidence: 90 })])))[0], { quantity: 5, unit: 'kg' });
  const unitOnly = primary(['kg', '2 kg']);
  assert.deepEqual(quantities(recoverReceiptQuantities(unitOnly, secondary([word('5gm', 300, 80, { confidence: 90 })])))[0], quantities(unitOnly)[0]);
});

test('unknown printed units cannot be silently replaced by a different recognized unit', () => {
  const merged = recoverReceiptQuantities(primary(['5box', '2 kg']), secondary([word('5kg', 300, 80, { confidence: 99 })]));
  assert.deepEqual(quantities(merged)[0], { quantity: 5, unit: null });
  assert.deepEqual(merged.quantityRecovery.recovered, []);
});

test('a mismatched image coordinate space is not used', () => {
  const anotherSize = { ...secondary([word('5L', 300, 80, { confidence: 99 })]), width: 1300 };
  const merged = recoverReceiptQuantities(primary(), anotherSize);
  assert.equal(parseReceipt(merged).items[0].quantity, null);
  assert.match(merged.recoveryWarnings.join(' '), /coordinates did not match/);
});

test('only an exact positive number plus a known unit can be recovered', () => {
  for (const text of ['0L', '-5L', '5e2L', '5box', '5', 'L', '5L 10kg', '1000000001kg']) {
    const merged = recoverReceiptQuantities(primary(), secondary([word(text, 300, 80, { confidence: 99 })]));
    assert.equal(parseReceipt(merged).items[0].quantity, null, text);
  }
  const merged = recoverReceiptQuantities(primary(), secondary([word('0.5ml', 300, 80, { confidence: 99 })]));
  assert.deepEqual(quantities(merged)[0], { quantity: 0.5, unit: 'ml' });
});

test('a complete primary receipt is returned untouched even when secondary OCR disagrees', () => {
  const original = primary(['5L', '2 kg']);
  assert.deepEqual(findMissingReceiptQuantityRegions(original), []);
  assert.strictEqual(recoverReceiptQuantities(original, secondary([word('500ml', 300, 80, { confidence: 99 })])), original);
});

test('unrecognized table structure never creates rows or guesses quantities from free text', () => {
  const original = { text: 'Ingredient A 5L. Total 999L', lines: [line(word('Ingredient A', 50, 80), word('999L', 300, 200))], width: 650, height: 600 };
  assert.strictEqual(recoverReceiptQuantities(original, secondary([word('5L', 300, 80, { confidence: 99 })])), original);
  assert.equal(parseReceipt(original).items.length, 0);
});
