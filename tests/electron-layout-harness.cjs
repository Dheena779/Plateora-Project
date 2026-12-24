// Isolated native-window harness; never opens the installed restaurant profile.
const {app,BrowserWindow}=require('electron');
const path=require('node:path');
require('node:fs').mkdirSync(path.resolve(process.env.MALAR_LAYOUT_TEST_PROFILE),{recursive:true});
app.disableHardwareAcceleration();
app.setPath('userData',path.resolve(process.env.MALAR_LAYOUT_TEST_PROFILE));
app.whenReady().then(async()=>{const window=new BrowserWindow({width:1440,height:940,show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});await window.loadURL(process.env.MALAR_LAYOUT_TEST_URL);});
app.on('window-all-closed',()=>app.quit());
