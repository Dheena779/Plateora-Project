export function csvRows(input) {
  if (typeof input !== 'string' || input.length > 1024 * 1024) throw new Error('Choose a CSV smaller than 1 MB.');
  const text = input.replace(/^\uFEFF/, '');
  const rows = [];
  let cells = [], cell = '', quoted = false, closed = false, physicalLine = 1, startLine = 1;
  const finishCell = () => { cells.push(cell.trim()); cell = ''; closed = false; };
  const finishRow = () => { finishCell(); rows.push({ cells, row: startLine }); cells = []; startLine = physicalLine + 1; };
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { cell += '"'; index++; }
        else { quoted = false; closed = true; }
      } else { cell += char; if (char === '\n') physicalLine++; }
    } else if (char === '"') {
      if (cell.trim() || closed) throw new Error(`Row ${startLine}: quotes must surround the entire CSV field.`);
      cell = ''; quoted = true;
    } else if (char === ',') finishCell();
    else if (char === '\n' || char === '\r') {
      finishRow();
      if (char === '\r' && text[index + 1] === '\n') index++;
      physicalLine++;
    } else {
      if (closed && !/\s/.test(char)) throw new Error(`Row ${startLine}: unexpected text after a quoted CSV field.`);
      cell += char;
    }
  }
  if (quoted) throw new Error(`Row ${startLine}: CSV contains an unclosed quoted field.`);
  if (cell || cells.length) finishRow();
  while (rows.length && rows.at(-1).cells.every(value => !value)) rows.pop();
  return rows;
}

