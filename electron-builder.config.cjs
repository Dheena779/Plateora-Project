const path = require('node:path');
const fs = require('node:fs');
const electronZip = path.join(__dirname,'.build-cache','electron','electron-v45.5.0-win32-x64.zip');
module.exports = {
  ...(fs.existsSync(electronZip) ? {electronDist: electronZip} : {}),
  appId: "com.malar.pos",
  productName: "Plateora",
  copyright: "Copyright © 2026 Plateora",
  asar: true,
  toolsets: { nsis: '1.2.1' },
  directories: { output: "release" },
  files: ["electron/**/*", "package.json", "!node_modules/**/*"],
  // The official Node executable cannot import application files from ASAR.
  // Keep the backend, offline OCR modules and frontend together outside it.
  extraResources: [
    {from:'electron/assets/licenses',to:'licenses',filter:['**/*']},
    { from: "desktop-runtime/backend-package.json", to: "app/package.json" },
    {
      from: "server",
      to: "app/server",
      filter: ["**/*", "!**/*.sqlite*", "!**/*.log"],
    },
    { from: "dist", to: "app/dist", filter: ["**/*", "!**/*.map"] },
    { from: "desktop-runtime/ocr", to: "app", filter: ["ocr-manifest.json"] },
    { from: "desktop-runtime/ocr/node_modules", to: "app/node_modules", filter: ["**/*"] },
    {
      from: "desktop-runtime",
      to: "runtime",
      filter: ["node.exe", "LICENSE", "version.json"],
    },
  ],
  npmRebuild: false,
  buildDependenciesFromSource: false,
  win: {
    executableName: "Plateora",
    target: [{ target: "nsis", arch: ["x64"] }],
    icon: "electron/assets/plateora.ico",
    artifactName: "Plateora-Setup-${version}-${arch}.${ext}",
    signAndEditExecutable: false,
  },
  nsis: {
    installerIcon: "electron/assets/plateora.ico",
    uninstallerIcon: "electron/assets/plateora.ico",
    oneClick: false,
    perMachine: false,
    allowElevation: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: "always",
    createStartMenuShortcut: true,
    shortcutName: "Plateora",
    uninstallDisplayName: "Plateora",
    deleteAppDataOnUninstall: false,
    runAfterFinish: true,
  },
};
