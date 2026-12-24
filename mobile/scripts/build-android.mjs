import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname,resolve,join} from 'node:path';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const java=process.env.JAVA_HOME||(process.platform==='win32'?join(process.env.USERPROFILE,'.jdks','jbr-21.0.11'):null);
const sdk=process.env.ANDROID_HOME||process.env.ANDROID_SDK_ROOT||(process.platform==='win32'?join(process.env.USERPROFILE,'AppData','Local','Android','Sdk'):null);
if(!java||!existsSync(join(java,'bin',process.platform==='win32'?'java.exe':'java')))throw Error('Set JAVA_HOME to a Java 21 JDK.');
if(!sdk||!existsSync(sdk))throw Error('Set ANDROID_HOME to the Android SDK (platform 36).');
const env={...process.env,JAVA_HOME:java,ANDROID_HOME:sdk,ANDROID_SDK_ROOT:sdk};
function run(command,args,cwd=root){const result=spawnSync(command,args,{cwd,env,stdio:'inherit',windowsHide:true});if(result.error)throw result.error;if(result.status!==0)throw Error(command+' failed with status '+result.status);}
run(process.execPath,['scripts/build-web.mjs']);
run(process.execPath,['node_modules/@capacitor/cli/bin/capacitor','sync','android']);
await writeFile(join(root,'android/local.properties'),'sdk.dir='+sdk.replaceAll('\\','/').replaceAll(':','\\:')+'\n');
// A local, well-known debug certificate is for pilot installation only. Creating
// it explicitly avoids AGP's directory-canWrite probe on managed Windows hosts.
const signingFolder=join(root,'signing'),debugKey=join(signingFolder,'pilot-debug.keystore');
await mkdir(signingFolder,{recursive:true});
if(!existsSync(debugKey))run(join(java,'bin',process.platform==='win32'?'keytool.exe':'keytool'),['-genkeypair','-noprompt','-keystore',debugKey,'-storepass','android','-alias','androiddebugkey','-keypass','android','-keyalg','RSA','-keysize','2048','-validity','10000','-dname','CN=Plateora Mobile Pilot,O=Plateora,C=IN']);
if(process.platform==='win32')run('cmd.exe',['/d','/s','/c','gradlew.bat --no-daemon --max-workers=2 '+(process.env.MALAR_GRADLE_OFFLINE==='1'?'--offline ':'')+':app:testDebugUnitTest :app:lintDebug :app:assembleDebug'],join(root,'android'));
else run('./gradlew',['--no-daemon','--max-workers=2',...(process.env.MALAR_GRADLE_OFFLINE==='1'?['--offline']:[]),':app:testDebugUnitTest',':app:lintDebug',':app:assembleDebug'],join(root,'android'));
const version=JSON.parse(await readFile(join(root,'package.json'),'utf8')).version,output=join(root,'build');await mkdir(output,{recursive:true});
const apk=join(output,`Plateora-Android-${version}-pilot.apk`);await copyFile(join(root,'android/app/build/outputs/apk/debug/app-debug.apk'),apk);
console.log(JSON.stringify({apk,channel:'pilot',signing:'Android debug test certificate',independentOfflineBilling:false}));
