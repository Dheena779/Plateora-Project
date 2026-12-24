const { contextBridge, ipcRenderer } = require("electron");

// Deliberately expose one read-only operation; never expose ipcRenderer,
// filesystem access, arbitrary channels or a generic command runner.
contextBridge.exposeInMainWorld(
  "plateoraDesktop",
  Object.freeze({
    getAppInfo: () => ipcRenderer.invoke("plateora:app-info"),
  }),
);
