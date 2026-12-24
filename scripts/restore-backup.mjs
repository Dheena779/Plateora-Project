import {createDecipheriv} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
// Creates a NEW file only. Stop the service and inspect the restored database
// before an operator explicitly replaces a production database.
const [input,keyFile,output]=process.argv.slice(2);if(!input||!keyFile||!output)throw new Error('Usage: node scripts/restore-backup.mjs backup.malarbackup key-file NEW-output.sqlite');
const bytes=await readFile(resolve(input)),key=Buffer.from((await readFile(resolve(keyFile),'utf8')).trim(),'base64');if(bytes.subarray(0,8).toString()!=='MALARBK1'||key.length!==32)throw new Error('Invalid backup format or encryption key.');
const decipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(8,20));decipher.setAuthTag(bytes.subarray(-16));const plain=Buffer.concat([decipher.update(bytes.subarray(20,-16)),decipher.final()]);await writeFile(resolve(output),plain,{flag:'wx',mode:0o600});console.log('Backup authenticated and restored to a new file. Verify it before changing any production database.');
