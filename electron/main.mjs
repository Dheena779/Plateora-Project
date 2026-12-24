import { app, BrowserWindow, dialog, ipcMain, Menu, screen, shell } from "electron";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {zoomAction,zoomFactor} from './zoom.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const smokeTest = process.argv.includes("--smoke-test");
const smokeOutput = process.argv
  .find((arg) => arg.startsWith("--smoke-output="))
  ?.slice(15);
const currentProfile = join(app.getPath("appData"), "Plateora");
const legacyProfile = join(app.getPath("appData"), "MALAR");
const ordinaryDataPath = existsSync(join(currentProfile, "plateora.sqlite")) ||
  !existsSync(join(legacyProfile, "malar.sqlite")) ? currentProfile : legacyProfile;
const smokeProfile = process.argv
  .find((arg) => arg.startsWith("--smoke-profile="))
  ?.slice(16);
// A smoke test must never open or modify the restaurant's real database.
if (
  smokeTest &&
  smokeProfile &&
  [currentProfile, legacyProfile].some(profile =>
    resolve(smokeProfile).toLowerCase() === resolve(profile).toLowerCase())
) {
  throw new Error("Smoke tests cannot use the restaurant data directory.");
}
const dataPath = smokeTest
  ? smokeProfile && isAbsolute(smokeProfile)
    ? smokeProfile
    : join(app.getPath("temp"), `PLATEORA-desktop-smoke-${randomUUID()}`)
  : ordinaryDataPath;
const databasePath = join(dataPath, dataPath === legacyProfile ? "malar.sqlite" : "plateora.sqlite");
app.setName("Plateora");
app.setPath("userData", dataPath);

let mainWindow;
let service;
let serviceOrigin;
let quitting = false;
let cleanupStarted = false;
let fatalReported = false;
let lastServiceOutput = "";
const hasLock = app.requestSingleInstanceLock();

function log(message) {
  try {
    mkdirSync(join(dataPath, "logs"), { recursive: true });
    appendFileSync(
      join(dataPath, "logs", "desktop.log"),
      `${new Date().toISOString()} ${message}\n`,
    );
  } catch {
    // A logging failure must not prevent restaurant operations.
  }
}

function appInfo() {
  return Object.freeze({
    name: "Plateora",
    version: app.getVersion(),
    platform: process.platform,
    packaged: app.isPackaged,
    workspaceOrigin: serviceOrigin || null,
    dataDirectory: dataPath,
    databasePath,
  });
}

function sameOrigin(value) {
  try {
    return new URL(value).origin === serviceOrigin;
  } catch {
    return false;
  }
}

function trustedSender(event) {
  if (
    !mainWindow ||
    event.sender !== mainWindow.webContents ||
    event.senderFrame !== event.sender.mainFrame ||
    !sameOrigin(event.senderFrame.url)
  ) {
    throw new Error("Untrusted desktop request.");
  }
}

async function stopService() {
  const child = service;
  service = undefined;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((done) => {
    let completed = false;
    const finish = () => {
      if (completed) return;
      completed = true;
      clearTimeout(forceTimer);
      clearTimeout(finishTimer);
      done();
    };
    const forceTimer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {}
    }, 2500);
    const finishTimer = setTimeout(finish, 3500);
    child.once("exit", finish);
    try {
      child.kill("SIGTERM");
    } catch {
      finish();
    }
  });
}

function smokeResult(result) {
  const destination =
    smokeOutput && isAbsolute(smokeOutput)
      ? smokeOutput
      : join(dataPath, "desktop-smoke.json");
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, `${JSON.stringify(result, null, 2)}\n`);
  process.stdout.write(
    `MALAR_DESKTOP_SMOKE ${JSON.stringify({ ...result, output: destination })}\n`,
  );
}

function fatal(error) {
  if (fatalReported || quitting) return;
  fatalReported = true;
  const message = error instanceof Error ? error.message : String(error);
  log(`ERROR ${message}`);
  if (smokeTest) {
    try {
      smokeResult({ ok: false, error: message, appInfo: appInfo() });
    } catch {}
    process.exitCode = 1;
  } else {
    dialog.showErrorBox(
      "Plateora could not continue",
      `${message}\n\nYour restaurant data is stored separately from the application at:\n${dataPath}\n\nClose Plateora and try opening it again.`,
    );
  }
  app.quit();
}

function startService() {
  const projectRoot = resolve(here, "..");
  const backendRoot = app.isPackaged
    ? join(process.resourcesPath, "app")
    : projectRoot;
  const runtimePath = app.isPackaged
    ? join(process.resourcesPath, "runtime", "node.exe")
    : join(projectRoot, "desktop-runtime", "node.exe");
  const entry = join(backendRoot, "server", "index.mjs");
  for (const required of [
    runtimePath,
    entry,
    join(backendRoot, "dist", "index.html"),
  ]) {
    if (!existsSync(required))
      throw new Error(`An application file is missing: ${required}`);
  }
  mkdirSync(dataPath, { recursive: true });
  const portFile = join(dataPath, "desktop-port.json");
  let preferredPort = 0;
  if (existsSync(portFile)) {
    const stored = JSON.parse(readFileSync(portFile, "utf8"));
    if (
      !Number.isInteger(stored.port) ||
      stored.port < 1024 ||
      stored.port > 65535
    )
      throw new Error(
        "The saved local service port is invalid. Contact support before changing restaurant data.",
      );
    preferredPort = stored.port;
  }
  // Run the bundled official Node, because Electron's Node version may not
  // support the node:sqlite API used by the application server.
  const env = {
    ...process.env,
    HOST: "127.0.0.1",
    PORT: String(preferredPort),
    DB_PATH: databasePath,
    // New customer installations activate a fresh hub. Existing pilot profiles
    // keep their database and behaviour; never silently replace customer data.
    MALAR_HUB_MODE: !smokeTest && !existsSync(databasePath) ? "1" : process.env.MALAR_HUB_MODE || (existsSync(join(dataPath,"hub-profile")) ? "1" : "0"),
  };
  delete env.NODE_OPTIONS;
  if(env.MALAR_HUB_MODE==='1'){mkdirSync(dataPath,{recursive:true});writeFileSync(join(dataPath,'hub-profile'),'1');}
  delete env.NODE_PATH;
  delete env.ELECTRON_RUN_AS_NODE;
  service = spawn(runtimePath, [entry], {
    cwd: backendRoot,
    env,
    shell: false,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const child = service;
  log(`Starting local service (PID ${child.pid ?? "pending"}).`);
  return new Promise((resolveReady, reject) => {
    let ready = false;
    let lineBuffer = "";
    const timer = setTimeout(
      () =>
        reject(new Error("The local service did not start within 30 seconds.")),
      30000,
    );
    const capture = (chunk) => {
      const output = chunk.toString();
      lastServiceOutput = (lastServiceOutput + output).slice(-6000);
      log(output.trimEnd());
      return output;
    };
    child.stdout.on("data", (chunk) => {
      lineBuffer = (lineBuffer + capture(chunk)).slice(-12000);
      const match = lineBuffer.match(
        /Plateora POS is running at http:\/\/127\.0\.0\.1:(\d+)\r?\n/,
      );
      if (ready || !match) return;
      const port = Number(match[1]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return;
      ready = true;
      clearTimeout(timer);
      serviceOrigin = `http://127.0.0.1:${port}`;
      if (!preferredPort) {
        const pendingPortFile = `${portFile}.tmp`;
        writeFileSync(pendingPortFile, JSON.stringify({ port }));
        renameSync(pendingPortFile, portFile);
      }
      resolveReady(serviceOrigin);
    });
    child.stderr.on("data", capture);
    child.once("error", (error) => {
      clearTimeout(timer);
      if (!ready) reject(error);
      else fatal(error);
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      log(`Local service stopped (code=${code}, signal=${signal}).`);
      if (quitting) return;
      const error = new Error(
        `The local service stopped unexpectedly.\n${lastServiceOutput.trim()}`,
      );
      if (!ready) reject(error);
      else fatal(error);
    });
  });
}

function installMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "File",
        submenu: [
          {
            label: "Print…",
            accelerator: "CmdOrCtrl+P",
            click: () => {
              if (!mainWindow || mainWindow.isDestroyed()) return;
              mainWindow.webContents.print(
                { silent: false, printBackground: true },
                (success, reason) => {
                  if (!success && reason && !/cancel/i.test(reason)) {
                    dialog.showMessageBox(mainWindow, {
                      type: "error",
                      message: "Printing did not complete",
                      detail: reason,
                    });
                  }
                },
              );
            },
          },
          { type: "separator" },
          {
            label: "Open same workspace in browser",
            click: async () => {
              if (!serviceOrigin) return;
              await shell.openExternal(serviceOrigin);
            },
          },
          {
            label: "Open restaurant data folder",
            click: async () => {
              const error = await shell.openPath(dataPath);
              if (error)
                dialog.showErrorBox("Could not open data folder", error);
            },
          },
          { type: "separator" },
          { role: "quit", label: "Exit Plateora" },
        ],
      },
      {
        label: "Edit",
        submenu: [
          { role: "undo" },
          { role: "redo" },
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
        ],
      },
      {
        label: "View",
        submenu: [
          { role: "reload" },
          { role: "resetZoom" },
          { role: "zoomIn",accelerator:"CmdOrCtrl+=" },
          { role: "zoomOut" },
          { type: "separator" },
          { role: "togglefullscreen" },
          ...(!app.isPackaged
            ? [{ type: "separator" }, { role: "toggleDevTools" }]
            : []),
        ],
      },
      {
        label: "Help",
        submenu: [
          {
            label: "About Plateora",
            click: () =>
              dialog.showMessageBox(mainWindow, {
                type: "info",
                title: "About Plateora",
                message: `Plateora ${app.getVersion()}`,
                detail: `Restaurant workspace\n\nBilling runs on this computer, including when the internet is unavailable.\n\nRestaurant data: ${dataPath}\n\nThis pilot does not include production cloud sync, live aggregator connections or payment gateway processing.`,
              }),
          },
        ],
      },
    ]),
  );
}

async function createMainWindow(origin) {
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const width = Math.min(1440, workArea.width);
  const height = Math.min(940, workArea.height);
  mainWindow = new BrowserWindow({
    title: "Plateora",
    x: workArea.x + Math.floor((workArea.width - width) / 2),
    y: workArea.y + Math.floor((workArea.height - height) / 2),
    width,
    height,
    minWidth: Math.min(1024, width),
    minHeight: Math.min(720, height),
    show: false,
    backgroundColor: "#f6f3ed",
    icon: join(here, "assets", "plateora.ico"),
    autoHideMenuBar: false,
    webPreferences: {
      preload: join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: !app.isPackaged,
      partition: "persist:malar-restaurant",
    },
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on('before-input-event',(event,input)=>{
    const action=zoomAction(input);if(!action)return;event.preventDefault();
    mainWindow.webContents.setZoomFactor(zoomFactor(mainWindow.webContents.getZoomFactor(),action));
  });
  for (const eventName of ["will-navigate", "will-redirect"]) {
    mainWindow.webContents.on(eventName, (event, destination) => {
      if (!sameOrigin(destination)) event.preventDefault();
    });
  }
  mainWindow.webContents.on("will-attach-webview", (event) =>
    event.preventDefault(),
  );
  mainWindow.webContents.session.setPermissionRequestHandler(
    (_webContents, _permission, callback) => callback(false),
  );
  mainWindow.webContents.session.setPermissionCheckHandler(() => false);
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    if (!quitting)
      fatal(new Error(`The application screen stopped (${details.reason}).`));
  });
  mainWindow.once("ready-to-show", () => {
    if (!smokeTest) {
      mainWindow.maximize();
      mainWindow.focus();
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = undefined;
  });
  installMenu();
  await mainWindow.loadURL(`${origin}/`);
  if (smokeTest) {
    const response = await fetch(`${origin}/api/health`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok)
      throw new Error(`Health check failed: HTTP ${response.status}`);
    const health = await response.json();
    if (health.ok !== true)
      throw new Error("The local API did not report a healthy state.");
    const desktopInfo = await mainWindow.webContents.executeJavaScript(
      "window.plateoraDesktop.getAppInfo()",
      true,
    );
    const title = mainWindow.webContents.getTitle();
    if (!/Plateora/i.test(title))
      throw new Error("The packaged application page did not load.");
    const zoomChecks=[];
    for(const [key,modifiers,expected]of [['=',['control'],1.1],['+',['control','shift'],1.2],['-',['control'],1.1],['0',['control'],1]]){
      mainWindow.webContents.sendInputEvent({type:'keyDown',keyCode:key,modifiers});
      mainWindow.webContents.sendInputEvent({type:'keyUp',keyCode:key,modifiers});
      await new Promise(resolve=>setTimeout(resolve,100));
      const actual=mainWindow.webContents.getZoomFactor();if(Math.abs(actual-expected)>0.01)throw new Error(`Zoom shortcut ${key} produced ${actual}; expected ${expected}.`);zoomChecks.push({key,factor:actual});
    }
    smokeResult({
      ok: true,
      zoomChecks,
      readiness: true,
      title,
      origin,
      health,
      appInfo: desktopInfo,
      databaseCreated: existsSync(databasePath),
      security: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    });
    app.quit();
  }
}

if (!hasLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    quitting = true;
    if (cleanupStarted) return;
    cleanupStarted = true;
    event.preventDefault();
    void stopService().finally(() => app.quit());
  });
  app
    .whenReady()
    .then(async () => {
      ipcMain.handle("plateora:app-info", (event) => {
        trustedSender(event);
        return appInfo();
      });
      const origin = await startService();
      await createMainWindow(origin);
    })
    .catch(fatal);
}
