import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseReceipt } from './receipt-parser.mjs';
import { recoverReceiptQuantities } from './receipt-ocr-recovery.mjs';

const run=promisify(execFile);
let active=0;
export async function recognizeReceipt(bytes,{mimeType='image/png'}={}) {
  if(process.platform!=='win32')throw Object.assign(new Error('Receipt image recognition requires the Windows desktop service.'),{status:501});
  if(active>=1)throw Object.assign(new Error('Another bill is being read. Please try again when it finishes.'),{status:429});
  active++;
  let folder;
  try {
    folder=await mkdtemp(join(tmpdir(),'plateora-ocr-'));
    const extension={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[mimeType];
    if(!extension)throw new Error('Use a PNG, JPG or WEBP bill image.');
    const path=join(folder,`receipt.${extension}`);
    await writeFile(path,bytes);
    const {stdout}=await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./receipt-ocr.ps1',import.meta.url)),'-InputPath',path],{windowsHide:true,timeout:45000,maxBuffer:5*1024*1024,encoding:'utf8'});
    const result=JSON.parse(stdout.replace(/^\uFEFF/,''));
    if(!Array.isArray(result.lines)||typeof result.text!=='string')throw new Error('The image reader did not return a valid result.');
    const parsed = parseReceipt(result);
    if (parsed.items.length && parsed.items.some(item => item.quantity === null || !item.unit)) {
      try {
        const secondary = await run(process.execPath,[fileURLToPath(new URL('./receipt-ocr-fallback.mjs',import.meta.url)),path,String(result.width),String(result.height)],{windowsHide:true,timeout:25000,maxBuffer:5*1024*1024,encoding:'utf8'});
        return recoverReceiptQuantities(result,JSON.parse(secondary.stdout));
      } catch {
        // A fallback failure must not discard the successful primary read or
        // invent quantities. The review draft retains its unresolved fields.
        return result;
      }
    }
    return result;
  }catch(error){
    if(error.status)throw error;
    const details=String(error.stderr||error.message||'').replace(/\s+/g,' ').slice(0,260);
    throw Object.assign(new Error(error.killed?'Reading the bill took too long. Try a clearer, smaller image.':`The bill could not be read. ${details}`),{status:422});
  }finally{
    active--;
    // This path is created by mkdtemp under the OS temporary directory.
    if(folder)await rm(folder,{recursive:true,force:true}).catch(()=>{});
  }
}
