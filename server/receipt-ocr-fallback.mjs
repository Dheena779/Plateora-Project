// A bounded child process keeps the fallback OCR worker isolated from the POS.
// All code, WebAssembly and English language data are local package files.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createWorker } from 'tesseract.js';
const require = createRequire(import.meta.url);
const [path, width, height] = process.argv.slice(2);
let worker;
try {
  if (!path || !Number.isSafeInteger(Number(width)) || !Number.isSafeInteger(Number(height))) throw Error('Invalid OCR image input.');
  const langPath = join(dirname(require.resolve('@tesseract.js-data/eng')), '4.0.0');
  worker = await createWorker('eng', 1, { langPath, cacheMethod: 'none', gzip: true });
  const { data } = await worker.recognize(path, {}, { text: true, tsv: true });
  const grouped = new Map();
  for (const row of String(data.tsv || '').split(/\r?\n/).slice(1)) {
    const fields = row.split('\t');
    if (fields.length < 12 || fields[0] !== '5') continue;
    const [x,y,w,h,confidence] = fields.slice(6,11).map(Number), text = fields.slice(11).join('\t').trim();
    if (!text || ![x,y,w,h,confidence].every(Number.isFinite) || w<=0 || h<=0) continue;
    const key=fields.slice(1,5).join(':');
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push({text,x,y,width:w,height:h,confidence});
  }
  const lines=[...grouped.values()].map(words=>({text:words.map(word=>word.text).join(' '),words}));
  process.stdout.write(JSON.stringify({text:data.text||'',lines,width:Number(width),height:Number(height),engine:'tesseract-local'}));
} catch(error) { process.stderr.write(String(error.message||error)); process.exitCode=1; }
finally { if(worker)await worker.terminate(); }
