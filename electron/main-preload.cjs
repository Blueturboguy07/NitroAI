// main-preload.cjs — the one bridge of the app's window: "Export PDF" saves a
// file through a Save box (exportPdf.mjs, main process). Nothing else is
// exposed to the page; contextIsolation stays on and the page has no Node.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("nitroDesktop", {
  savePdf: (html, fileName) => ipcRenderer.invoke("nitroai:save-pdf", { html: String(html), fileName: String(fileName) }),
});
