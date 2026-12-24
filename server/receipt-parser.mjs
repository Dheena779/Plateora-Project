const monthNumbers = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
const normalized = value => String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const median = values => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 12; };
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

export function canonicalUnit(value) {
  const key = normalized(value);
  if (['kg', 'kgs', 'kilogram', 'kilograms'].includes(key)) return 'kg';
  if (['g', 'gm', 'gms', 'gram', 'grams'].includes(key)) return 'g';
  if (['l', 'lt', 'ltr', 'ltrs', 'liter', 'liters', 'litre', 'litres'].includes(key)) return 'litre';
  if (['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'].includes(key)) return 'ml';
  if (['pack', 'packs', 'packet', 'packets', 'pkt', 'pkts'].includes(key)) return 'pack';
  if (['piece', 'pieces', 'pc', 'pcs', 'unit', 'units', 'nos', 'no'].includes(key)) return 'piece';
  return '';
}

function flattenWords(ocr) {
  const words = [];
  for (const line of Array.isArray(ocr?.lines) ? ocr.lines : []) {
    for (const raw of Array.isArray(line?.words) ? line.words : []) {
      const box = raw.bbox ?? raw;
      const x = Number(box.x ?? box.x0), y = Number(box.y ?? box.y0);
      const width = Number(box.width ?? (box.x1 - box.x0)), height = Number(box.height ?? (box.y1 - box.y0));
      if (typeof raw.text !== 'string' || !raw.text.trim() || ![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) continue;
      const word = { text: raw.text.trim(), x, y, width, height, centerX: x + width / 2, centerY: y + height / 2 };
      if (!words.some(other => normalized(other.text) === normalized(word.text) && Math.abs(other.x - x) < 2 && Math.abs(other.y - y) < 2)) words.push(word);
      if (words.length >= 15000) return words;
    }
  }
  return words;
}

function groupRows(words) {
  const rows = [];
  for (const word of [...words].sort((a, b) => a.centerY - b.centerY || a.x - b.x)) {
    const near = rows.filter(row => Math.abs(row.centerY - word.centerY) <= Math.max(4, Math.min(word.height, median(row.words.map(item => item.height))) * 0.58))
      .sort((a, b) => Math.abs(a.centerY - word.centerY) - Math.abs(b.centerY - word.centerY))[0];
    if (near) { near.words.push(word); near.centerY = median(near.words.map(item => item.centerY)); }
    else rows.push({ centerY: word.centerY, words: [word] });
  }
  return rows.sort((a, b) => a.centerY - b.centerY).map(row => ({
    ...row, words: row.words.sort((a, b) => a.x - b.x),
    text: row.words.sort((a, b) => a.x - b.x).map(word => word.text).join(' '),
    top: Math.min(...row.words.map(word => word.y)), bottom: Math.max(...row.words.map(word => word.y + word.height)),
  }));
}

function cleanCurrency(value) {
  return String(value ?? '').replace(/(?:\bINR\b|\bRs\.?|₹)/gi, '').trim().replace(/\s+/g, '');
}

// Preserve three decimal rupees for tax components; round only after summing.
function milliRupees(value) {
  const cleaned = cleanCurrency(value);
  if (!/^[+-]?(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d{1,3})?$/.test(cleaned)) return null;
  const compact = cleaned.replaceAll(',', ''), negative = compact.startsWith('-');
  const [integer, fraction = ''] = compact.replace(/^[+-]/, '').split('.');
  const result = Number(integer) * 1000 + Number(fraction.padEnd(3, '0'));
  return Number.isSafeInteger(result) ? result * (negative ? -1 : 1) : null;
}
const paise = value => { const milli = milliRupees(value); return milli === null || milli < 0 ? null : Math.round(milli / 10); };
const rowText = words => words.map(word => word.text).join(' ');

function quantityCell(words, allowBarePieces = false) {
  const raw = rowText(words).trim(), warnings = [];
  if (!raw) return { quantity: null, unit: null, unitLabel:null, warnings };
  const compact = raw.replace(/[()]/g, '').trim();
  const numericPattern = /^[\dIOl]+(?:[.,][\dIOl]+)?$/;
  const aliases = ['kilograms','kilogram','millilitres','millilitre','milliliters','milliliter','litres','litre','liters','liter','pieces','piece','packets','packet','grams','gram','units','unit','packs','pack','ltrs','ltr','kgs','kg','gms','gm','nos','no','pkts','pkt','pcs','pc','ml','lt','g','l'].sort((a,b) => b.length-a.length);
  let unit = null, unitLabel=null, digits = compact, recognizedSuffix = null;
  // Units take precedence over ambiguous OCR digits: the 'l' in '3litre'
  // belongs to the unit and must never become an extra digit.
  for (const alias of aliases) {
    const match = compact.match(new RegExp(`^(.+?)\\s*${alias}\\.?$`, 'i'));
    if (!match) continue;
    const separated = compact.match(new RegExp(`^(.+?)\\s+${alias}\\.?$`, 'i'));
    if (separated) recognizedSuffix ||= { digits: separated[1].trim(), unit: canonicalUnit(alias), unitLabel:compact.slice(separated[1].length).trim().replace(/\.$/,'') };
    if (numericPattern.test(match[1].trim())) {
      digits = match[1].trim(); unit = canonicalUnit(alias); unitLabel=compact.slice(match[1].length).trim().replace(/\.$/,''); break;
    }
  }
  if (!unit && recognizedSuffix) {
    digits = recognizedSuffix.digits; unit = recognizedSuffix.unit; unitLabel=recognizedSuffix.unitLabel;
  } else if (!unit && numericPattern.test(compact)) {
    if (allowBarePieces) unit = 'piece';
    else warnings.push('Quantity unit was not detected; select the actual purchased unit.');
  } else if (!unit) {
    const unknown = compact.match(/^(\d+(?:[.,]\d+)?)\s*([A-Za-z.]+)$/);
    if (unknown) {
      const quantity = Number(unknown[1].replace(',', '.'));
      return { quantity: quantity > 0 && Number.isFinite(quantity) ? quantity : null, unit: null, unitLabel:null, warnings: [`Unit “${unknown[2]}” was not recognized; select the actual purchased unit.`] };
    }
    return { quantity: null, unit: null, unitLabel:null, warnings: [`Quantity could not be read from “${raw}”.`] };
  }
  if (!numericPattern.test(digits)) return { quantity: null, unit, unitLabel, warnings: [`Quantity could not be read from “${raw}”.`] };
  if (/[IOl]/.test(digits)) {
    const originalDigits = digits;
    digits = digits.replaceAll('I', '1').replaceAll('l', '1').replaceAll('O', '0');
    warnings.push(`Quantity characters normalized from “${originalDigits}”; verify against the image.`);
  }
  const quantity = Number(digits.replace(',', '.'));
  return { quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : null, unit, unitLabel, warnings };
}

function headerInfo(rows) {
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index], qty = row.words.find(word => /^(qty|quantity)$/i.test(word.text.replace(/[:.]/g, '')));
    const amount = row.words.find(word => /^(amount|total)$/i.test(word.text.replace(/[:.]/g, '')));
    const item = row.words.find(word => /^(item|product|description|name)$/i.test(word.text.replace(/[:.]/g, '')));
    if (!qty || !amount || !item) continue;
    const price = row.words.find(word => /^(price|rate)$/i.test(word.text.replace(/[:.]/g, '')));
    const serial = row.words.find(word => /^(s\.?no\.?|sno|sr\.?no\.?)$/i.test(word.text));
    const margin = Math.max(5, median(row.words.map(word => word.height)) * 0.3);
    const firstNumeric = Math.min(qty.x, amount.x, price?.x ?? Infinity);
    const numeric = [qty, amount, ...(price ? [price] : [])].sort((a, b) => a.centerX - b.centerX);
    const bounds = word => {
      const position = numeric.indexOf(word);
      return [position === 0 ? firstNumeric - margin : (numeric[position - 1].centerX + word.centerX) / 2,
        position === numeric.length - 1 ? Infinity : (word.centerX + numeric[position + 1].centerX) / 2];
    };
    return { index, row, qty, amount, price, descStart: serial ? serial.x + serial.width + margin : 0, descEnd: firstNumeric - margin, qtyBounds: bounds(qty), amountBounds: bounds(amount), priceBounds: price ? bounds(price) : null };
  }
  return null;
}

const footerRow = row => /\b(?:sub\s*-?\s*total|c\.?gst|s\.?gst|i\.?gst|grand\s+total|total\s+(?:products|quantity|qty)|mode\s*:|round\s*-?\s*off)\b/i.test(row.text)
  || /^\s*(?:grand\s+)?total\s*:?\s*(?:₹|rs\.?|[\d,.-]|$)/i.test(row.text);

function valuesAfterLabel(rows, index, labelWord, amountBounds) {
  const row = rows[index];
  const right = row.words.filter(word => word.x >= labelWord.x + labelWord.width - 1 && !word.text.includes('%'));
  if (right.length) return right;
  const next = rows[index + 1];
  if (!next || next.top - row.bottom > Math.max(12, labelWord.height * 3)) return [];
  const candidates = next.words.filter(word => word.centerX >= Math.max(labelWord.x, amountBounds?.[0] ?? 0));
  return candidates.length && milliRupees(rowText(candidates)) !== null ? candidates : [];
}

function metadata(rows, header, width, warnings) {
  const before = rows.slice(0, header?.index ?? rows.length);
  let reference = '', date = '';
  for (const row of before) {
    const ref = row.text.match(/(?:invoice|bill)\s*(?:no\.?|number|#)\s*:?\s*([A-Za-z0-9][A-Za-z0-9/_-]*)/i);
    if (ref) reference ||= ref[1];
    if (/\bdate\b/i.test(row.text)) {
      const named = row.text.match(/\b(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{4})\b/i);
      const numeric = row.text.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/) || row.text.match(/\b(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b/);
      let candidate = '';
      if (named) candidate = `${named[3]}-${monthNumbers[named[2].slice(0, 3).toLowerCase()]}-${named[1].padStart(2, '0')}`;
      else if (numeric) candidate = numeric[1].length === 4 ? `${numeric[1]}-${numeric[2].padStart(2, '0')}-${numeric[3].padStart(2, '0')}` : `${numeric[3]}-${numeric[2].padStart(2, '0')}-${numeric[1].padStart(2, '0')}`;
      if (validDate(candidate)) date ||= candidate;
    }
  }
  const leftRows = before.map(row => ({ ...row, text: rowText(row.words.filter(word => word.centerX < width * 0.68)) })).filter(row => /[A-Za-z]/.test(row.text));
  let supplierName = leftRows.find(row => !/^(?:grocery\s+bill|receipt|tax\s+invoice|invoice|bill)$/i.test(row.text.trim()) && !/\b(?:invoice\s+no|bill\s+(?:no|date)|name\s*:|date\s*:|customer\s*:|table\s*:|gst\s*no)\b/i.test(row.text))?.text ?? '';
  const supplierIndex = leftRows.findIndex(row => row.text === supplierName);
  const descriptor = leftRows[supplierIndex + 1];
  if (supplierName && descriptor && descriptor.text.split(/\s+/).length <= 4 && /\b(?:grocery|store|supermarket|restaurant|cafe|kitchen|hotel|traders)\b/i.test(descriptor.text) && !/\b(?:shop|no|road|rd|behind|opposite|street|salai|grama|plot)\b/i.test(descriptor.text)) supplierName += ` ${descriptor.text}`;
  if (!supplierName) warnings.push('Supplier name was not clearly detected; enter or verify it.');
  else warnings.push('Supplier name is OCR text and must be verified; incomplete brand lettering has not been corrected automatically.');
  if (!reference) warnings.push('Bill or invoice reference was not detected.');
  if (!date) warnings.push('Bill date was not detected; enter the actual purchase date from the receipt.');
  return { supplierName, reference, date };
}

export function parseReceipt(ocr, materials = []) {
  const warnings = ['Review all extracted values against the original receipt before receiving stock or recording an expense.'];
  for (const warning of Array.isArray(ocr?.recoveryWarnings) ? ocr.recoveryWarnings : []) {
    if (typeof warning === 'string' && warning.trim()) warnings.push(warning.slice(0, 500));
  }
  const words = flattenWords(ocr), rows = groupRows(words), header = headerInfo(rows);
  const width = Number(ocr?.width) || Math.max(1, ...words.map(word => word.x + word.width));
  const meta = metadata(rows, header, width, warnings);
  const items = [];
  if (!header) warnings.push('A supported item/quantity/amount table header was not detected; enter the bill lines manually.');
  else {
    const bodyRows = rows.slice(header.index + 1);
    const footerIndex = bodyRows.findIndex(footerRow);
    for (const row of bodyRows.slice(0, footerIndex < 0 ? undefined : footerIndex)) {
      const descWords = row.words.filter(word => word.centerX >= header.descStart && word.x < header.descEnd);
      const description = rowText(descWords).replace(/^\s*\d+[.)]?\s+(?=[A-Za-z])/, '').trim();
      if (!/[A-Za-z]/.test(description)) continue;
      const inBounds = bounds => bounds ? row.words.filter(word => word.centerX >= bounds[0] && word.centerX < bounds[1]) : [];
      const restaurantQuantity = Boolean(header.price) || (!/product/i.test(header.row.text) && /\bitem\b/i.test(header.row.text));
      const quantity = quantityCell(inBounds(header.qtyBounds), restaurantQuantity);
      let lineTotalPaise = paise(rowText(inBounds(header.amountBounds)));
      let unitPricePaise = header.priceBounds ? paise(rowText(inBounds(header.priceBounds))) : null;
      const itemWarnings = [...quantity.warnings];
      if (quantity.quantity === null) itemWarnings.push('Quantity was not detected; enter it from the image. It has not been inferred from footer totals.');
      if (lineTotalPaise === null && unitPricePaise !== null && quantity.quantity !== null) {
        lineTotalPaise = Math.round(unitPricePaise * quantity.quantity);
        itemWarnings.push('Line amount was calculated from the detected unit price and quantity.');
      }
      if (lineTotalPaise === null) itemWarnings.push('Line amount was not detected; verify it.');
      if (unitPricePaise === null && lineTotalPaise !== null && quantity.quantity !== null) unitPricePaise = Math.round(lineTotalPaise / quantity.quantity);
      if (lineTotalPaise !== null && unitPricePaise !== null && quantity.quantity !== null && Math.abs(Math.round(unitPricePaise * quantity.quantity) - lineTotalPaise) > Math.max(1, Math.ceil(quantity.quantity / 2))) itemWarnings.push('Unit price multiplied by quantity does not match the line amount.');
      items.push({ description, quantity: quantity.quantity, unit: quantity.unit, unitLabel:quantity.unitLabel, unitPricePaise, lineTotalPaise, confidence: itemWarnings.length ? 'review' : 'high', warnings: itemWarnings });
    }
  }
  let taxMilli = 0, detectedTotal = null;
  for (let index = header ? header.index + 1 : 0; index < rows.length; index++) {
    const row = rows[index];
    const taxLabel = row.words.find(word => /^(?:c\.?gst|s\.?gst|i\.?gst|tax)(?::|\.)?$/i.test(word.text));
    if (taxLabel) {
      const values = valuesAfterLabel(rows, index, taxLabel, header?.amountBounds);
      const value = milliRupees(rowText(values));
      if (value !== null && value >= 0) taxMilli += value;
    }
    if (/sub\s*-?\s*total|total\s+(?:products|quantity|qty)/i.test(row.text)) continue;
    const label = [...row.words].reverse().find(word => /^total(?::|\.)?$/i.test(word.text));
    if (label && (header ? index > header.index : true)) {
      const value = paise(rowText(valuesAfterLabel(rows, index, label, header?.amountBounds)));
      if (value !== null) detectedTotal = value;
    }
  }
  const taxPaise = Math.round(taxMilli / 10);
  const allAmountsKnown = items.length > 0 && items.every(item => Number.isSafeInteger(item.lineTotalPaise));
  const calculated = allAmountsKnown ? items.reduce((sum, item) => sum + item.lineTotalPaise, 0) + taxPaise : null;
  const totalSource = detectedTotal === null ? 'calculated' : 'detected';
  const totalPaise = detectedTotal ?? calculated;
  if (detectedTotal === null) warnings.push('Printed grand total was not reliably recognized; total is calculated from known line amounts and recognized tax only. Verify it against the receipt.');
  else if (calculated !== null && detectedTotal !== calculated) warnings.push(`Printed total differs from the calculated line and tax total by ${((detectedTotal - calculated) / 100).toFixed(2)} INR; reconcile before saving.`);
  if (!items.length) warnings.push('No reliable receipt items were extracted.');
  if (items.some(item => item.quantity === null)) warnings.push('One or more quantities are missing and require manual entry.');
  const mode = items.some(item => ['kg', 'g', 'litre', 'ml', 'pack'].includes(item.unit)) || (header && !header.price && /product/i.test(header.row.text)) ? 'inventory' : 'expense';
  for (const item of items) {
    const match = Array.isArray(materials) ? materials.filter(material => normalized(material.name) === normalized(item.description) && canonicalUnit(material.unit) === item.unit) : [];
    if (match.length === 1) item.materialId = match[0].id;
    else if (match.length > 1) { item.confidence = 'review'; item.warnings.push('Multiple materials match this name and unit; select the correct one.'); }
  }
  const recovered = (Array.isArray(ocr?.quantityRecovery?.recovered) ? ocr.quantityRecovery.recovered : []).filter(entry => {
    const item = items[entry?.itemIndex];
    return item && normalized(item.description) === normalized(entry.description) && item.quantity === entry.quantity && item.unit === entry.unit;
  }).map(entry => ({ itemIndex: entry.itemIndex, description: items[entry.itemIndex].description, quantity: entry.quantity, unit: entry.unit, unitLabel: entry.unitLabel || items[entry.itemIndex].unitLabel, confidence: entry.confidence }));
  for (const entry of recovered) {
    const item = items[entry.itemIndex];
    item.confidence = 'review';
    item.warnings.push('Quantity and unit were recovered by a secondary OCR pass; verify them against the original image.');
  }
  const quantityRecovery = ocr?.quantityRecovery?.attempted ? { attempted: true, engine: String(ocr.quantityRecovery.engine || 'secondary OCR'), recovered } : null;
  const originalText = typeof ocr?.text === 'string' ? ocr.text : rows.map(row => row.text).join('\n');
  const recoveryAudit = recovered.length ? '\n\n[Secondary OCR quantity recovery — verify against the original image]\n' + recovered.map(entry => `Item ${entry.itemIndex + 1}: ${entry.description} | ${entry.quantity} ${entry.unitLabel || entry.unit} | ${quantityRecovery.engine} | confidence ${entry.confidence ?? 'not supplied'}`).join('\n') : '';
  return { ...meta, mode, items, totalPaise, totalSource, taxPaise, roundOffPaise: 0, rawText: originalText + recoveryAudit, warnings, engine: ocr?.engine || 'Windows.Media.Ocr', language: ocr?.language || '', ...(quantityRecovery ? { quantityRecovery } : {}) };
}
