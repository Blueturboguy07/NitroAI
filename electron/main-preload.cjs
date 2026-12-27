// main-preload.cjs — the one bridge of the app's window: "Export PDF" saves a
// file through a Save box (exportPdf.mjs, main process), and the bridge of
// "Report a Bug" below. Nothing else is exposed to the page; contextIsolation stays on and the page has no Node.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("nitroDesktop", {
  savePdf: (html, fileName) => ipcRenderer.invoke("nitroai:save-pdf", { html: String(html), fileName: String(fileName) }),
});

// "Report a Bug" (electron/electron-report.cjs).
contextBridge.exposeInMainWorld("publikReportBridge", {
  info: ipcRenderer.sendSync("publik-report:info"),
  send: (report) => ipcRenderer.invoke("publik-report:send", report),
  keep: (draft) => ipcRenderer.send("publik-report:draft", draft),
  onOpen: (open) => { ipcRenderer.on("publik-report:open", () => open()); ipcRenderer.send("publik-report:ready"); },
});
