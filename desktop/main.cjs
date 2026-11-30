"use strict";

const { app, BrowserWindow, Menu, dialog, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const tiva = require("./build-src/server/tiva-wlan.cjs");

const appUrl = `http://127.0.0.1:${tiva.port}/`;
const webDir = path.join(__dirname, "build-src", "web");
const bundledArchive = app.isPackaged
  ? path.join(process.resourcesPath, "archive", "TIVA-WLAN-Archiv.json")
  : path.join(__dirname, "..", "..", "TIVA_Gesamtpaket", "output", "TIVA-WLAN-Archiv.json");

let dataDir;
let configFile;
let config = { wlanAdapter: "WLAN" };
let service;
let win;

function readConfig() {
  try {
    config = { ...config, ...JSON.parse(fs.readFileSync(configFile, "utf8")) };
  } catch {
    // Standardwerte verwenden.
  }
}

function writeConfig() {
  fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
}

function prepareData() {
  dataDir = path.join(app.getPath("userData"), "daten");
  configFile = path.join(dataDir, "config.json");
  tiva.ensureToken(dataDir);
  const archive = path.join(dataDir, "TIVA-WLAN-Archiv.json");
  if (!fs.existsSync(archive) && fs.existsSync(bundledArchive)) fs.copyFileSync(bundledArchive, archive);
  readConfig();
}

function updateTitle(address) {
  if (!win || win.isDestroyed()) return;
  win.setTitle(address ? `TIVA · Handy im WLAN: ${address}` : `TIVA · kein WLAN („${config.wlanAdapter}“)`);
}

async function startService() {
  service?.close();
  service = tiva.start({
    webDir,
    dataDir,
    desktop: true,
    wlanAdapter: config.wlanAdapter,
    onWlanChange: updateTitle
  });
  await service.ready;
  updateTitle(service.wlanAddress());
}

async function restartService() {
  await startService();
  win?.reload();
}

function buildMenu() {
  const adapters = tiva.adapters();
  const names = [...new Set([config.wlanAdapter, ...adapters.map(item => item.name)])];
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: "TIVA",
      submenu: [
        { label: "Neu laden", accelerator: "F5", click: () => win?.reload() },
        { type: "separator" },
        {
          label: "WLAN-Adapter",
          submenu: names.map(name => ({
            label: adapters.find(item => item.name === name) ? `${name} (${adapters.find(item => item.name === name).address})` : name,
            type: "radio",
            checked: name === config.wlanAdapter,
            click: async () => {
              config.wlanAdapter = name;
              writeConfig();
              await restartService();
              buildMenu();
            }
          }))
        },
        {
          label: "WLAN-Archivdatei wählen …",
          click: async () => {
            const result = await dialog.showOpenDialog(win, {
              title: "TIVA-WLAN-Archiv wählen",
              filters: [{ name: "TIVA-Archiv", extensions: ["json"] }],
              properties: ["openFile"]
            });
            if (result.canceled || !result.filePaths[0]) return;
            fs.copyFileSync(result.filePaths[0], path.join(dataDir, "TIVA-WLAN-Archiv.json"));
            await restartService();
          }
        },
        { label: "Datenordner öffnen", click: () => shell.openPath(dataDir) },
        { type: "separator" },
        { role: "quit", label: "Beenden" }
      ]
    },
    {
      label: "Ansicht",
      submenu: [
        { role: "zoomIn", label: "Vergrößern" },
        { role: "zoomOut", label: "Verkleinern" },
        { role: "resetZoom", label: "Originalgröße" },
        { role: "togglefullscreen", label: "Vollbild" },
        { type: "separator" },
        { role: "toggleDevTools", label: "Entwicklertools" }
      ]
    }
  ]));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: "TIVA",
    icon: path.join(__dirname, "build", "icon.png"),
    backgroundColor: "#ffffff",
    webPreferences: { contextIsolation: true, sandbox: true }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(appUrl) || url.startsWith("blob:")) return { action: "allow" };
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(appUrl)) {
      event.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });
  // PDFs aus TIVA nicht per Speichern-Fenster, sondern direkt im PDF-Programm öffnen.
  // Eine Kopie bleibt in Dokumente\TIVA.
  win.webContents.session.on("will-download", (_event, item) => {
    const name = item.getFilename() || "Dokument.pdf";
    if (item.getMimeType() !== "application/pdf" && !/\.pdf$/i.test(name)) return;
    const folder = path.join(app.getPath("documents"), "TIVA");
    fs.mkdirSync(folder, { recursive: true });
    const safeName = name.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "_").replace(/\.pdf$/i, "") || "Dokument";
    let target = path.join(folder, safeName + ".pdf");
    for (let number = 2; fs.existsSync(target); number++) target = path.join(folder, `${safeName} (${number}).pdf`);
    item.setSavePath(target);
    item.once("done", async (_doneEvent, state) => {
      if (state !== "completed") return;
      const error = await shell.openPath(target);
      if (error) shell.showItemInFolder(target);
    });
  });
  win.on("page-title-updated", event => event.preventDefault());
  win.loadURL(appUrl);
  updateTitle(service.wlanAddress());
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(async () => {
    prepareData();
    try {
      await startService();
    } catch (error) {
      dialog.showErrorBox("TIVA konnte nicht starten",
        error.code === "EADDRINUSE"
          ? `Port ${tiva.port} ist schon belegt. Läuft TIVA bereits (z. B. per „node tiva-wlan.cjs“)? Bitte beenden und neu starten.`
          : error.message);
      app.quit();
      return;
    }
    buildMenu();
    createWindow();
  });
  app.on("window-all-closed", () => {
    service?.close();
    app.quit();
  });
}
